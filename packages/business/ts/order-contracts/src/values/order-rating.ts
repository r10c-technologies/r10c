import { Invalid, openStruct, registerEvent } from '@entifix/core';
import { Effect, Schema } from 'effect';

/**
 * A buyer rated a line of a fulfilled order, or rated it again
 * ([ADR 0094](../../../../../../docs/adr/0094-a-rating-is-a-verified-buyers-and-the-storefront-shows-a-projection.md)).
 * Published because a subscriber exists: marketplace-service folds it into
 * the per-offering average the storefront shows. Versioned per rating, so a
 * replaced rating is told apart from a redelivered one.
 */
export const ORDER_RATED = 'order.rated';

/** The fewest stars a rating gives, and the most. */
export const RATING_MIN_STARS = 1;
export const RATING_MAX_STARS = 5;

/** Whole stars, one to five: no half stars, and no free text to moderate. */
export const RatingStars = Schema.Int.check(
  Schema.isBetween({ minimum: RATING_MIN_STARS, maximum: RATING_MAX_STARS }),
);

/** `order.rated`: one line's rating as it now stands. */
export const OrderRatedSchema = openStruct({
  /** The rating's id: one per order line, `<orderId>:<offeringId>`. */
  id: Schema.NonEmptyString,
  orderId: Schema.NonEmptyString,
  offeringId: Schema.NonEmptyString,
  vendorId: Schema.NonEmptyString,
  stars: RatingStars,
});

registerEvent(ORDER_RATED, OrderRatedSchema, { versioned: true });

/** A rating as the projection folds it. */
export interface OrderRating {
  readonly ratingId: string;
  readonly offeringId: string;
  readonly stars: number;
}

/** Reads `order.rated`'s `data` through its registered schema. */
export const readOrderRating = (
  data: unknown,
): Effect.Effect<OrderRating, Invalid> =>
  Effect.map(
    Schema.decodeUnknownEffect(OrderRatedSchema)(data, { errors: 'all' }).pipe(
      Effect.mapError(
        error =>
          new Invalid({
            errors: [
              {
                pointer: '/data',
                detail: `order rating payload is malformed: ${error.message}`,
                code: 'malformed',
              },
            ],
          }),
      ),
    ),
    rating => ({
      ratingId: rating.id,
      offeringId: rating.offeringId,
      stars: rating.stars,
    }),
  );

/** The id of one order line's rating: there is one, rated again in place. */
export const ratingIdOf = (orderId: string, offeringId: string) =>
  `${orderId}:${offeringId}`;
