import { ratingIdOf, RatingStars } from '@r10c/business-ts-order-contracts';
import { Effect, Schema } from 'effect';

import {
  CancelNotAuthorized,
  OrderNotRatable,
  RatingLineUnknown,
} from '../../failures/order-failures';
import { ProductOrderStoreTag } from '../../ports/product-order-store';
import { ProductRatingStoreTag } from '../../ports/product-rating-store';
import { verifyReceiptCapability } from '../../values/cancel-capability';
import { groupForBuyer } from '../order-flows';

/** What a buyer rates: whole stars per product of the order. */
export const RateOrderPayload = Schema.Struct({
  ratings: Schema.Array(
    Schema.Struct({
      offeringId: Schema.NonEmptyString,
      stars: RatingStars,
    }),
  ).check(Schema.isMinLength(1)),
});
export type RateOrderPayload = typeof RateOrderPayload.Type;

/**
 * A buyer rates the products of one fulfilled order with the capability their
 * receipt carried, and no session
 * ([ADR 0094](../../../../../../docs/adr/0094-a-rating-is-a-verified-buyers-and-the-storefront-shows-a-projection.md)).
 *
 * The capability is what makes a rating a verified buyer's: only whoever
 * holds the receipt of an order that reached them may rate what it sold, and
 * rating a line again replaces the rating, so one order counts once per
 * product however often its buyer changes their mind.
 */
export const rateOrderAsBuyer = (input: {
  readonly orderId: string;
  readonly nonce: string | undefined;
  readonly payload: RateOrderPayload;
  readonly now: Date;
}) =>
  Effect.gen(function* () {
    const order = yield* (yield* ProductOrderStoreTag).get(input.orderId);
    if (order === undefined) return yield* new CancelNotAuthorized();
    yield* groupForBuyer(
      order.groupId,
      input.nonce,
      verifyReceiptCapability,
      input.now,
    );
    if (order.status !== 'fulfilled')
      return yield* new OrderNotRatable({
        orderId: input.orderId,
        standing: order.status,
      });
    const sold = new Set(order.items.map(item => item.offeringId));
    for (const { offeringId } of input.payload.ratings)
      if (!sold.has(offeringId))
        return yield* new RatingLineUnknown({ offeringId });
    const store = yield* ProductRatingStoreTag;
    return yield* Effect.forEach(
      input.payload.ratings,
      ({ offeringId, stars }) =>
        store.rate({
          id: ratingIdOf(input.orderId, offeringId),
          orderId: input.orderId,
          groupId: order.groupId,
          vendorId: order.vendorId,
          offeringId,
          stars,
          ratedAt: input.now,
        }),
    );
  });
