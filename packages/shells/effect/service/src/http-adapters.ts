import { Failure, UpstreamUnavailable } from '@entifix/core';
import { On, RetryBudgetTag } from '@entifix/transactions';
import {
  publishedPriceOf,
  PublishedPriceReaderTag,
} from '@r10c/business-ts-catalog-contracts';
import {
  coordinatorUnreachable,
  FlowStarterTag,
  flowStartOutcome,
} from '@r10c/business-ts-flow-contracts';
import { postFlow } from '@r10c/utils-ts-fleet';
import { Effect, Layer } from 'effect';

/**
 * The {@link FlowStarterTag} over the coordinator's HTTP start route,
 * presenting its **inbound** crossing token — the secret that starts a flow,
 * never the one a participant accepts when the coordinator calls it.
 */
export const httpFlowStarterLayer = (coordinator: {
  readonly url: string;
  readonly crossingToken: string;
}) =>
  Layer.succeed(FlowStarterTag, {
    start: (recipe, input, idempotencyKey) =>
      Effect.tryPromise({
        try: () =>
          postFlow(
            coordinator.url,
            coordinator.crossingToken,
            recipe,
            input,
            idempotencyKey,
          ),
        catch: coordinatorUnreachable,
      }).pipe(
        Effect.flatMap(({ status, contentType, payload }) =>
          flowStartOutcome({ status, contentType, body: payload }),
        ),
      ),
  });

/**
 * The {@link PublishedPriceReaderTag} over the published projection's
 * anonymous read route — the same records the storefront charges against.
 * Anonymous because the projection is: it is platform plane.
 *
 * A catalog that cannot be reached, or answers `5xx`, is `UpstreamUnavailable`
 * rather than "no price": the sale is not unpriced, the projection is down.
 * That failure is retried here, under the process's retry budget
 * ([ADR 0064](../../../../../docs/adr/0064-failures-reach-the-slice-shell.md),
 * entifix ADR 0014) — this is the layer directly above it, and the read is a
 * `GET`, so asking twice cannot do anything twice. The coordinator's `POST`
 * above is **not** retried here: it carries the caller's `Idempotency-Key`,
 * so asking again is the caller's to do, under that same key.
 */
export const httpPublishedPriceReaderLayer = (catalogUrl: string) =>
  Layer.effect(
    PublishedPriceReaderTag,
    Effect.gen(function* () {
      const budget = yield* RetryBudgetTag;
      const unavailable = new UpstreamUnavailable({
        upstream: 'marketplace-service',
      });
      /**
       * The first record whose members equal `selectors`, read as a price by
       * `priced`. Each value is quoted, so a SKU's `-` or `/` is a value.
       */
      const firstPrice = (
        selectors: Readonly<Record<string, string>>,
        priced: (
          record: Readonly<Record<string, unknown>> | undefined,
        ) => ReturnType<typeof publishedPriceOf>,
      ) =>
        Effect.tryPromise({
          try: () =>
            fetch(
              `${catalogUrl}/published-offering?rsql=${encodeURIComponent(
                Object.entries(selectors)
                  .map(
                    ([member, value]) =>
                      `${member}=="${value.replace(/["\\]/g, '\\$&')}"`,
                  )
                  .join(';'),
              )}&pageSize=1`,
            ),
          catch: () => unavailable,
        }).pipe(
          Effect.flatMap(response =>
            response.status >= 500
              ? Effect.fail(unavailable)
              : !response.ok
                ? Effect.succeed(undefined)
                : Effect.promise(
                    () =>
                      response.json() as Promise<{
                        data?: {
                          items?: ReadonlyArray<Record<string, unknown>>;
                        };
                      }>,
                  ).pipe(
                    Effect.map(payload => priced(payload.data?.items?.[0])),
                  ),
          ),
          On(Failure.isCategory('unavailable')).retry({
            key: { dependency: 'marketplace-service' },
            idempotent: true,
          }),
          Effect.provideService(RetryBudgetTag, budget),
        );
      return {
        priceOf: offeringId =>
          firstPrice({ offeringId }, record =>
            publishedPriceOf(offeringId, record),
          ),
        // A SKU is one vendor's code, so the vendor is always part of the
        // question (ADR 0088 §10).
        bySku: (vendorId, sku) =>
          firstPrice({ vendorId, sku }, record =>
            typeof record?.['offeringId'] === 'string'
              ? publishedPriceOf(record['offeringId'], record)
              : undefined,
          ),
      };
    }),
  );
