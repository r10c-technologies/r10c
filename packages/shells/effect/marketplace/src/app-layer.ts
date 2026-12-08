import { MongoDatabaseTag } from '@entifix/mongo';
import { ensureInboxIndexes } from '@entifix/mongo/transactions';
import { EventSourceTag } from '@entifix/transactions';
import {
  AffinityMinOrdersTag,
  RatingsMinCountTag,
} from '@r10c/business-ts-marketplace-catalog';
import {
  MongoOfferingRatingsLayer,
  MongoPurchaseAffinityLayer,
} from '@r10c/implementation-order-signals-mongo';
import {
  MongoOfferingHoldsLayer,
  MongoPublishedCatalogLayer,
} from '@r10c/implementation-published-catalog-mongo';
import { MongoPublishedVendorsLayer } from '@r10c/implementation-published-vendor-mongo';
import {
  fleetBusLayer,
  type FleetConfiguration,
  fleetIdempotencyLayer,
  fleetSecurityLayer,
  fleetSingleMongoLayer,
  makeFleetServiceLayer,
} from '@r10c/shells-effect-service';
import { Effect, Layer } from 'effect';

import { startFoldingRatings } from './offering-rating-subscriptions.js';
import { startProjecting } from './publish-catalog.js';
import { startProjectingVendors } from './publish-vendor.js';
import { startLearningAffinity } from './purchase-affinity-subscriptions.js';

const SERVICE_NAME = 'marketplace-service';

/**
 * The **slice**, not the deployment. Stamped onto anything this process
 * publishes; it consumes today and publishes nothing, but `AmqpEventBusLayer`
 * is one port with both halves, and a source resolved at the composition root
 * is what keeps a future publish from being signed by nobody (ADR 0029).
 */
const SLICE_NAME = 'marketplace';

/**
 * The `marketplace` slice's composition, mounted by its service alone (ADR 0064) — the storefront's read host and the
 * owner of four platform-plane stores: `catalog-reference` (the operator-authored
 * brand, category and dictionary vocabulary), `published-catalog` (the
 * projection of every vendor's approved offerings), `published-vendor` (each
 * seller's display name, projected from the `auth` store's announcements —
 * ADR 0061) and `order-signals` (what buyers' orders say about offerings,
 * projected from the `order` store's announcements: which of a vendor's
 * offerings were bought together, ADR 0087, and how buyers rated them,
 * ADR 0094).
 *
 * **`MongoDatabaseLayer`, not `MongoClientLayer`** — the opposite of
 * marketplace-admin-service, and for the opposite reason. Both of this slice's
 * stores are `partitioning: 'single'`, so naming a database at boot is correct
 * here; the catalog's handles are all per-organization, so naming one there
 * would have created a database nothing ever writes.
 *
 * **AMQP, and no Redis.** This service now consumes `catalog.*` off the bus and
 * writes the `published-catalog` projection — which is what makes it the
 * projection's single writer and keeps the public read host out of tenant
 * storage entirely
 * ([ADR 0009](../../../../../docs/adr/0009-catalog-authoring-and-publication.md)).
 * There is still no Redis: this slice takes no distributed lock and draws from
 * no sequence.
 *
 * ⚠️ The broker connection brings `AmqpHealthProbeLayer` with it, and that is
 * not optional. A service that dials RabbitMQ at boot and probes nothing exits
 * `1` against a broker that is merely slow, while the health ladder green-lights
 * a fleet that is still coming up.
 */
/**
 * What the service brings to its slice's composition: the operator vocabulary
 * the lab starts with is the app's data, so it is handed in rather than owned
 * here (ADR 0064).
 */
export interface MarketplaceShellOptions {
  /** Writes the lab's brands, categories and dictionary terms. */
  readonly seed: Effect.Effect<void, unknown, MongoDatabaseTag>;
}

export const marketplaceComposition =
  (options: MarketplaceShellOptions) => (configuration: FleetConfiguration) =>
    Effect.gen(function* () {
      const connections = Layer.mergeAll(
        // One Mongo database backs four platform-plane Stores — the operator's
        // `catalog-reference` vocabulary and the `published-catalog`,
        // `published-vendor` and `order-signals` projections — so the probe
        // names all four.
        yield* fleetSingleMongoLayer(configuration, [
          'catalog-reference',
          'published-catalog',
          'published-vendor',
          'order-signals',
        ]),
        // `AmqpEventBusLayer` registers its own `stop-intake` drain, which is why
        // the projectors register no shutdown hook of their own.
        yield* fleetBusLayer(configuration),
        yield* fleetSecurityLayer(configuration),
        Layer.succeed(EventSourceTag, SLICE_NAME),
        // The fewest orders a learned pair is shown after (ADR 0087 §5).
        Layer.succeed(
          AffinityMinOrdersTag,
          yield* configuration.store
            .in('marketplace')
            .getNumber('affinityMinOrders'),
        ),
        // The fewest ratings an average is shown after (ADR 0094).
        Layer.succeed(
          RatingsMinCountTag,
          yield* configuration.store
            .in('marketplace')
            .getNumber('ratingsMinCount'),
        ),
      );

      // The operator's saves are idempotent at the edge (ADR 0068): their
      // `Idempotency-Key` records live in this service's own database.
      const idempotency = yield* fleetIdempotencyLayer(configuration);

      return Layer.provideMerge(
        Layer.mergeAll(
          Layer.effectDiscard(options.seed),
          // Binds `catalog.*` and starts writing the projection.
          Layer.effectDiscard(startProjecting),
          // Binds `organization.*` and writes each seller's display name.
          Layer.effectDiscard(startProjectingVendors),
          // Binds `order.placed` and `order.cancelled` and counts the pairs.
          Layer.effectDiscard(startLearningAffinity),
          // Binds `order.rated` and folds each rating (ADR 0094).
          Layer.effectDiscard(startFoldingRatings),
        ),
        // The two projections' writers, each ensuring its own indexes as it
        // builds — before the subscriptions that feed them are bound.
        Layer.provideMerge(
          Layer.mergeAll(
            MongoPublishedCatalogLayer,
            // The operator's holds, in the projection's own store (ADR 0099).
            MongoOfferingHoldsLayer,
            MongoPublishedVendorsLayer,
            MongoPurchaseAffinityLayer,
            MongoOfferingRatingsLayer,
            idempotency,
          ),
          // ⚠️ `provideMerge`, never a sibling: the affinity folds claim each
          // message in the inbox, whose unique index must exist first.
          Layer.provideMerge(
            Layer.effectDiscard(
              Effect.flatMap(MongoDatabaseTag, ensureInboxIndexes),
            ),
            connections,
          ),
        ),
      );
    });

/** The composition, booted against the configuration config-service serves. */
export const makeAppLayer = (options: MarketplaceShellOptions) =>
  makeFleetServiceLayer(SERVICE_NAME, marketplaceComposition(options));
