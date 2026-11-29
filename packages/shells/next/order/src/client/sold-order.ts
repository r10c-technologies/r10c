import { EntityLoadRequestTag, loadUCFactory } from '@entifix/business';
import type { EntityLoadRequest } from '@entifix/core';
import type { ProductOrder } from '@r10c/business-ts-order-management';
import { Effect } from 'effect';

import { productOrderRest } from './adapters/create-client-adapters';

/**
 * The order a checkout wrote, read by the checkout's id — what a till's done
 * state names: its number, its total, and where to open it.
 *
 * A counter sale writes one group under the flow's own id and one order for the
 * vendor selling (ADR 0069), so the vendor's own read narrowed to that group is
 * the order. It reads through the same adapter as the order screens, so its
 * address is resolved where theirs is; anything it cannot read is no order
 * rather than an error, because the sale it follows is already recorded.
 */
export interface OrderOfGroup {
  readonly id: string;
  readonly number: string;
  readonly totalAmount: number;
  readonly currency: string;
}

export const readOrderOfGroup = (
  groupId: string,
): Promise<OrderOfGroup | undefined> => {
  const request: EntityLoadRequest<ProductOrder> = {
    filtering: [{ property: 'groupId', operator: 'eq', value: groupId }],
    page: 1,
    pageSize: 1,
  };
  return Effect.runPromise(
    loadUCFactory<ProductOrder>().pipe(
      // The tag carries no entity type, as `loadUCFactory` itself notes.
      Effect.provideService(
        EntityLoadRequestTag,
        request as unknown as EntityLoadRequest,
      ),
      Effect.provide(productOrderRest),
      Effect.map(({ items: [order] }) =>
        order === undefined
          ? undefined
          : {
              id: String(order.id),
              number: order.number,
              totalAmount: order.totalAmount,
              currency: order.currency,
            },
      ),
      Effect.orElseSucceed(() => undefined),
    ),
  );
};
