'use client';

import type { EntityCrud } from '@entifix/next-shell';
import { makeEntityCrud } from '@entifix/next-shell';
import { EntityColumn } from '@entifix/react-controls';
import {
  isReturnable,
  ProductOrder,
  ReturnRequest,
} from '@r10c/business-ts-order-management';

import {
  PRODUCT_ORDER_SURFACE,
  RETURN_REQUEST_SURFACE,
} from '../order-surfaces';
import { AdjustmentForm, ORDER_ADJUSTMENT_FORM } from './order-adjustment-form';
import { useOrderAdapters } from './order-context';
import { OrderItemsCell, PRODUCT_ORDER_LIST_VIEW } from './order-list-cells';
import { OrderPaymentRegion } from './order-payment-region';
import { PRODUCT_RETURN_FORM, ReturnForm } from './order-return-form';
import { OrderReturnsRegion } from './order-returns-region';
import {
  AcceptReturnRequestForm,
  DeclineReturnRequestForm,
  RETURN_REQUEST_ACCEPT_FORM,
  RETURN_REQUEST_DECLINE_FORM,
} from './return-request-forms';

/**
 * What an order's record page shows beside its lines: a payment-link order's
 * link and confirmation, and — once the order was handed over — its returns.
 */
export const orderRegions = (order: ProductOrder) => [
  <OrderPaymentRegion key="payment" order={order} />,
  ...(isReturnable(order.status) || order.status === 'returned'
    ? [<OrderReturnsRegion key="returns" order={order} />]
    : []),
];

export const productOrderCrud: EntityCrud<ProductOrder> = makeEntityCrud(
  ProductOrder,
  {
    useAdapters: useOrderAdapters,
    basePath: PRODUCT_ORDER_SURFACE.basePath,
    catalogKey: PRODUCT_ORDER_SURFACE.entityKey,
    repository: 'productOrderRest',
    // Server-owned: `place-order.ts` assigns it with `randomUUID()`, so a field
    // asking for one would be asking for a value the service overwrites.
    //
    // `cancelDigest` is server-carried rather than server-written, and hiding it
    // is a screen's job: `@accessor({ hidden })` would drop it from
    // deserialization too, so the member would sit permanently empty and no
    // buyer's capability would ever arrive
    // ([ADR 0058](../../../../../../docs/adr/0058-the-order-after-payment.md)).
    //
    // ⚠️ `items` is deliberately **not** hidden. `hidden` drops a member from
    // serialization *and* deserialization, so hiding the lines would mean an
    // order rendered without the only thing on it that says what was bought.
    // They are read-only because the descriptor withholds Save, which is the
    // right mechanism — a receipt is not a form.
    hiddenFields: ['id', 'cancelDigest'],
    // ⚠️ **Both, or the verbs render nowhere.** `EntityForm` computes its header
    // actions as `onUseCase ? declared : []`, so a metadata source with no
    // handler draws a declared, granted, served verb as nothing at all — and a
    // handler with no metadata source has nothing to draw. `catalog-crud.tsx`
    // carries the same note over the same pair.
    metadata: 'metadata',
    useCases: 'productOrderUseCases',
    // A row a vendor scans (#556): what was bought in one line, and only the
    // members a row is read by.
    columns: (
      <EntityColumn<ProductOrder>
        field="items"
        render={order => <OrderItemsCell order={order} />}
      />
    ),
    useListView: () => PRODUCT_ORDER_LIST_VIEW,
    // A return's lines and reason: a verb with a body (ADR 0089).
    // A measured line's adjustment before payment (ADR 0092 §2).
    verbForms: {
      [PRODUCT_RETURN_FORM]: ReturnForm,
      [ORDER_ADJUSTMENT_FORM]: AdjustmentForm,
    },
    // A payment-link order's link and confirmation: two verbs with a body,
    // which the header's buttons cannot send (ADR 0081). The returns of an
    // order handed over, beside it (ADR 0089).
    regions: orderRegions,
  },
);

/**
 * A storefront buyer's return requests (ADR 0090): the vendor's worklist,
 * and each request's two verbs — accept, naming how the goods come back, and
 * decline, saying why. Nothing here is saved; both verbs are served only on
 * an open request, so a decided one renders read-only.
 */
export const returnRequestCrud: EntityCrud<ReturnRequest> = makeEntityCrud(
  ReturnRequest,
  {
    useAdapters: useOrderAdapters,
    basePath: RETURN_REQUEST_SURFACE.basePath,
    catalogKey: RETURN_REQUEST_SURFACE.entityKey,
    repository: 'returnRequestRest',
    hiddenFields: ['id'],
    metadata: 'metadata',
    useCases: 'returnRequestUseCases',
    verbForms: {
      [RETURN_REQUEST_ACCEPT_FORM]: AcceptReturnRequestForm,
      [RETURN_REQUEST_DECLINE_FORM]: DeclineReturnRequestForm,
    },
  },
);

/**
 * Every generated order screen, for the host's workspace registry to derive its
 * `operation:` tabs from — the same list the nav and the search sources come
 * from, so a second entity is one `OrderSurface` and one `makeEntityCrud` call.
 */
export const ORDER_CRUDS = [productOrderCrud, returnRequestCrud] as const;

export const ProductOrderListClientPage = productOrderCrud.ListPage;
export const ProductOrderSingleViewClientPage = productOrderCrud.SingleViewPage;

export const ReturnRequestListClientPage = returnRequestCrud.ListPage;
export const ReturnRequestSingleViewClientPage =
  returnRequestCrud.SingleViewPage;
