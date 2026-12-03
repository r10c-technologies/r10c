import type { MongoClientTag } from '@entifix/mongo';
import {
  CustomerImportLimitTag,
  InviteValidityHoursTag,
  ReceivablesDialsTag,
  StorefrontOriginTag,
  VendorNamesTag,
} from '@r10c/business-ts-sales-management';
import { smtpStatementMailerLayer } from '@r10c/implementation-sales-management-smtp';
import {
  MongoBuyerLinksLayer,
  MongoCustomerImportCommandsLayer,
  MongoCustomerLedgerLayer,
} from '@r10c/implementation-sales-mongo';
import {
  crossingTokenLayer,
  type FleetConfiguration,
  fleetIdempotencyLayer,
  fleetSecurityLayer,
  fleetTenantMongoLayer,
  httpFlowStarterLayer,
  httpPublishedPriceReaderLayer,
  makeFleetServiceLayer,
} from '@r10c/shells-effect-service';
import { SEEDED_VENDORS, type SeededVendor } from '@r10c/utils-ts-fleet';
import { Effect, Layer } from 'effect';

import { startReceivablesSweep } from './receivables-sweep.js';

const SERVICE_NAME = 'sales-service';

/**
 * The name each vendor sells under, read from the published vendor projection
 * marketplace-service serves to anyone (ADR 0061) — the name a customer knows
 * them by, for the statement a vendor mails (ADR 0088 §9). Anything but a
 * readable answer is no name: a statement is worth sending without it.
 */
export const httpVendorNamesLayer = (catalogUrl: string) =>
  Layer.succeed(VendorNamesTag, {
    nameOf: vendorId =>
      Effect.promise(() =>
        fetch(
          `${catalogUrl}/published-vendor?rsql=${encodeURIComponent(
            `vendorId==${vendorId}`,
          )}&pageSize=1`,
        )
          .then(async response => {
            if (!response.ok) return undefined;
            const body = (await response.json()) as {
              readonly data?: {
                readonly items?: ReadonlyArray<{
                  readonly displayName?: unknown;
                }>;
              };
            };
            const name = body.data?.items?.[0]?.displayName;
            return typeof name === 'string' && name.trim() !== ''
              ? name
              : undefined;
          })
          .catch(() => undefined),
      ),
  });
/** The database the saves' idempotency records live in (ADR 0068). */
export const SALES_IDEMPOTENCY_DB = 'sales-idempotency';

/**
 * The `sales` slice's composition, mounted by its service alone (ADR 0064) — the `sales` store's only writer.
 *
 * **`MongoClientLayer`, not `MongoDatabaseLayer`.** Every handle here is
 * `sales_<organizationId>`, resolved inside the request from the verified
 * session. Naming a database at boot would create one nothing ever writes — the
 * phantom store ADR 0020 struck `marketplace_admin` for — and the readiness
 * probe does not need one, since it pings `admin`.
 *
 * ⚠️ **The prefix is `sales_`, and it is the only thing separating this store
 * from two others in the same plane with the same partitioning.** A copied
 * `tenant_` or `stock_` row here would merge two stores silently: every read
 * would work, every write would land, and two domains would own one database.
 *
 * No Redis and no AMQP. One crossing token **inbound**, its own: the
 * checkout charges a sale on account to a vendor's customer here, and
 * reverses the charge when it compensates (ADR 0088 §4). Every other route takes the
 * session of a member of the organization that owns the record.
 */
/**
 * What the service brings to its slice's composition: the demo seed is the
 * app's data, so it is handed in rather than owned here (ADR 0064).
 */
export interface SalesShellOptions {
  /** Writes one seeded vendor's selling channels into its tenant database. */
  readonly seed: (
    tenantDbName: string,
    vendor: SeededVendor,
  ) => Effect.Effect<void, unknown, MongoClientTag>;
}

export const salesComposition =
  (options: SalesShellOptions) => (configuration: FleetConfiguration) =>
    Effect.gen(function* () {
      const { store } = configuration;

      // Tenant storage: one Mongo database per organization, named from the
      // organization id; the prefix is read by `fleetTenantMongoLayer` below, and again
      // here for the seed's own database name.
      const tenantPrefix = yield* store.in('tenant').getString('dbPrefix');

      // Where the checkout coordinator answers, and what this service presents to
      // start a flow. The token is an `is_secret` row — the security boundary
      // rather than a label, since an unflagged row is served in full from the
      // *unauthenticated* `GET /api/config` this service also mounts.
      const coordinatorUrl = yield* store.in('transaction').getString('url');
      const coordinatorToken = yield* store
        .in('transaction')
        .getString('crossingToken');

      // The published projection a counter sale is priced from — the same records
      // the storefront charges a buyer against, which is what keeps one price for
      // one offering however it sells (ADR 0056).
      const catalogUrl = yield* store.in('marketplace').getString('url');

      // Where a statement is mailed from (ADR 0088 §9): the same rows
      // order-service reads for a buyer's receipt, on this service's own
      // configuration, so a provider is a change of rows and a secret.
      const smtp = store.in('smtp');
      const smtpOptions = {
        host: yield* smtp.getString('host'),
        port: yield* smtp.getNumber('port'),
        from: yield* smtp.getString('from'),
        user: yield* smtp.getString('user'),
        password: yield* smtp.getString('password'),
        tls: (yield* smtp.getString('tls')) === 'true',
      };

      // The rows one customer import takes (ADR 0088 §8), read at boot like
      // every other dial: a seed without it stops here, not at a vendor's
      // first sheet.
      const importLimit = Layer.succeed(CustomerImportLimitTag, {
        maxRows: yield* store.in('customer').getNumber('importMaxRows'),
      });

      // A storefront invitation (ADR 0093 §3): how long it can be redeemed,
      // and the origin its link points at.
      const buyerInvites = Layer.mergeAll(
        Layer.succeed(
          InviteValidityHoursTag,
          yield* store.in('customer').getNumber('inviteValidHours'),
        ),
        Layer.succeed(
          StorefrontOriginTag,
          (yield* store.in('customer').getString('storefrontUrl')).replace(
            /\/+$/,
            '',
          ),
        ),
      );

      // Receivables (ADR 0091): the vendor-wide terms and reminder interval a
      // customer without their own takes, and how often one pass runs.
      const receivablesDials = Layer.succeed(ReceivablesDialsTag, {
        defaultTermDays: yield* store
          .in('customer')
          .getNumber('defaultTermDays'),
        dunningIntervalDays: yield* store
          .in('customer')
          .getNumber('dunningIntervalDays'),
      });
      const receivablesSweepMs = yield* store
        .in('sales')
        .getNumber('receivablesSweepMs');

      const connections = Layer.mergeAll(
        yield* fleetTenantMongoLayer(configuration, ['sales']),
        yield* fleetSecurityLayer(configuration),
        // ⚠️ **This service's own crossing secret** — the coordinator's
        // `participant.salesToken`, never `CONFIG_SERVICE_TOKEN` — for the
        // charge and its reversal (ADR 0023, ADR 0088 §4).
        yield* crossingTokenLayer(configuration),
        httpFlowStarterLayer({
          url: coordinatorUrl,
          crossingToken: coordinatorToken,
        }),
        httpPublishedPriceReaderLayer(catalogUrl),
        httpVendorNamesLayer(catalogUrl),
        smtpStatementMailerLayer(smtpOptions),
        receivablesDials,
      );

      // The demo vendor's channels, written on first boot into `sales_<id>`.
      //
      // ⚠️ **`Layer.provideMerge` over the connections, never a sibling in a
      // `Layer.mergeAll`.** `mergeAll` builds its members concurrently and Mongo
      // creates a tenant database on first write, so a sibling touching
      // `sales_<id>` would race the seed on a fresh `dev:reset` and see a store
      // that is empty, half-seeded or seeded depending on scheduling.
      // A key names no organization, so the records of a channel save's
      // `Idempotency-Key` live in one database of their own, a name the tenant
      // directory's `sales_` prefix never matches.
      const idempotency = yield* fleetIdempotencyLayer(
        configuration,
        SALES_IDEMPOTENCY_DB,
      );

      const stored = Layer.provideMerge(
        // Every seeded vendor: `SEEDED_VENDORS` is the list auth-service
        // provisions and the catalog and stock services seed under.
        Layer.effectDiscard(
          Effect.all(
            SEEDED_VENDORS.map(vendor =>
              options.seed(`${tenantPrefix}${vendor.organizationId}`, vendor),
            ),
            { discard: true },
          ),
        ),
        Layer.provideMerge(
          Layer.mergeAll(
            MongoCustomerLedgerLayer,
            MongoCustomerImportCommandsLayer,
            // Which customer a storefront buyer is, per vendor, and the
            // control-plane index of their vendors (ADR 0093 §3).
            MongoBuyerLinksLayer,
            buyerInvites,
            importLimit,
            idempotency,
          ),
          connections,
        ),
      );

      // Interest and reminders, once at boot and on the interval (ADR 0091 §6).
      return Layer.provideMerge(
        Layer.effectDiscard(startReceivablesSweep(receivablesSweepMs)),
        stored,
      );
    });

/** The composition, booted against the configuration config-service serves. */
export const makeAppLayer = (options: SalesShellOptions) =>
  makeFleetServiceLayer(SERVICE_NAME, salesComposition(options));
