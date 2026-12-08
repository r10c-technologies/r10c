import { Failure, type Overloaded, UpstreamUnavailable } from '@entifix/core';
import { On, RetryBudgetTag } from '@entifix/transactions';
import { Context, Effect, Layer } from 'effect';

/**
 * What the coordinator verifies about each vendor a flow acts for: the
 * entitlements a vendor segment's steps are checked against
 * ([ADR 0066](../../../../../../docs/adr/0066-flows-run-on-a-durable-workflow-engine.md)).
 *
 * ⚠️ **Verified here, never taken from the caller.** A storefront buyer holds
 * no entitlement at all, and a start input naming its vendors' entitlements
 * would let any caller holding the inbound token promise a step whatever it
 * requires. The coordinator overwrites whatever the input said with what it
 * reads.
 */
export interface VendorFacts {
  /**
   * Each vendor's published record — its entitlements and its fiscal
   * identity — or `undefined` for a vendor nothing is known about.
   */
  readonly sellersOf: (
    vendorIds: readonly string[],
  ) => Effect.Effect<
    ReadonlyMap<string, Readonly<Record<string, unknown>> | undefined>,
    UpstreamUnavailable | Overloaded
  >;
  /**
   * Which of these offerings the platform's operator holds (ADR 0099), from
   * the published catalog's hold records — never the caller's word.
   */
  readonly heldAmong: (
    offeringIds: readonly string[],
  ) => Effect.Effect<readonly string[], UpstreamUnavailable | Overloaded>;
  /**
   * Which of these sellers the operator suspended (ADR 0097): the served
   * vendor read never names one, so {@link sellersOf} cannot say.
   */
  readonly suspendedAmong: (
    vendorIds: readonly string[],
  ) => Effect.Effect<readonly string[], UpstreamUnavailable | Overloaded>;
}

/** Each vendor's entitlements; a vendor nothing is known about holds none. */
export const entitlementsBySeller = (
  sellers: ReadonlyMap<string, Readonly<Record<string, unknown>> | undefined>,
): ReadonlyMap<string, readonly string[]> =>
  new Map(
    [...sellers].map(([vendorId, seller]) => [
      vendorId,
      seller === undefined ? [] : entitlementsOfSeller(seller),
    ]),
  );

export class VendorFactsTag extends Context.Service<
  VendorFactsTag,
  VendorFacts
>()('VendorFactsTag') {}

const STOCK = 'stock-management';
const SHIPPING = 'shipping-order-management';

/** The entitlements a published seller's two commerce facts stand for. */
export const entitlementsOfSeller = (
  seller: Readonly<Record<string, unknown>>,
) => [
  ...(seller['holdsStock'] === true ? [STOCK] : []),
  ...(seller['acceptsCod'] === true ? [SHIPPING] : []),
];

/**
 * The {@link VendorFactsTag} over the published vendor projection's anonymous
 * read — the record auth-service announced off each organization's
 * entitlement, which marketplace-service projects and payment-service already
 * reads for cash on delivery — and the published catalog's public read of
 * which offerings the operator holds (ADR 0099). Anonymous because both are
 * platform plane, and this slice opens no store of another's.
 *
 * A projection that cannot be reached, or answers `5xx`, is
 * `UpstreamUnavailable` rather than "no entitlements": a checkout is not
 * refused because a read is down. That failure is retried here, under the
 * process's retry budget — the read is a `GET`, so asking twice does nothing
 * twice.
 */
export const httpVendorFactsLayer = (catalogUrl: string) =>
  Layer.effect(
    VendorFactsTag,
    Effect.gen(function* () {
      const budget = yield* RetryBudgetTag;
      const unavailable = new UpstreamUnavailable({
        upstream: 'marketplace-service',
      });
      const retried = <A>(
        effect: Effect.Effect<A, UpstreamUnavailable>,
      ) =>
        effect.pipe(
          On(Failure.isCategory('unavailable')).retry({
            key: { dependency: 'marketplace-service' },
            idempotent: true,
          }),
          Effect.provideService(RetryBudgetTag, budget),
        );
      /** A `GET` on the published catalog, its body read as JSON. */
      const read = <T>(path: string) =>
        Effect.tryPromise({
          try: () => fetch(`${catalogUrl}${path}`),
          catch: () => unavailable,
        }).pipe(
          Effect.flatMap(response =>
            response.ok
              ? Effect.tryPromise({
                  try: () => response.json() as Promise<T>,
                  catch: () => unavailable,
                })
              : Effect.fail(unavailable),
          ),
        );
      /** Which of `ids` a public `?ids=` read of `path` names. */
      const among = (path: string) => (ids: readonly string[]) =>
        ids.length === 0
          ? Effect.succeed([])
          : retried(
              read<{ ids?: readonly string[] }>(
                `${path}?ids=${encodeURIComponent(ids.join(','))}`,
              ).pipe(Effect.map(payload => payload.ids ?? [])),
            );
      return {
        sellersOf: vendorIds =>
          retried(
            read<{
              data?: { items?: ReadonlyArray<Record<string, unknown>> };
            }>(
              `/published-vendor?rsql=${encodeURIComponent(
                `vendorId=in=(${vendorIds.join(',')})`,
              )}&pageSize=${String(vendorIds.length)}`,
            ).pipe(
              Effect.map(
                payload =>
                  new Map(
                    vendorIds.map(vendorId => {
                      const seller = payload.data?.items?.find(
                        item => item['vendorId'] === vendorId,
                      );
                      return [vendorId, seller] as const;
                    }),
                  ),
              ),
            ),
          ),
        heldAmong: among('/held-offering'),
        suspendedAmong: among('/suspended-vendor'),
      };
    }),
  );
