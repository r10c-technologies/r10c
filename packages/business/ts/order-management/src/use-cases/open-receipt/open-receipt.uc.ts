import { permissionForUseCase } from '@entifix/authz';
import { NotFound, useCase } from '@entifix/core';
import { Schema } from 'effect';

import { CheckoutGroup } from '../../entities/checkout-group';
import { ReceiptClosed } from '../../failures/order-failures';

/**
 * Mi cuenta opening one of the buyer's own receipts (#826).
 *
 * The verb answers a one-time access token — the same one a mailed link
 * carries — for a group the caller's party placed, and the storefront redeems
 * it at once into the receipt's capability. So the receipt routes keep their
 * one credential, and the session's only part is proving whose group it is:
 * a second credential on a route is the weaker one's security
 * ([ADR 0076](../../../../../../docs/adr/0076-delivery-destination-buyer-contact-and-the-way-back.md) §6,
 * [ADR 0093](../../../../../../docs/adr/0093-a-buyer-signs-in-at-the-storefront-and-buys-on-a-vendors-account.md) §5).
 *
 * Redeeming swaps the receipt's capability, so another browser that held it —
 * the one that checked out — reads it no longer, exactly as after a mailed
 * link.
 */
@useCase({
  entity: CheckoutGroup,
  key: 'open-receipt',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:checkout-group.useCases.openReceipt',
  success: Schema.Struct({ token: Schema.String }),
  errors: [NotFound, ReceiptClosed],
})
export class OpenReceiptUC {}

/**
 * The permission this use case derives. Import it; never retype the verb.
 */
export const OPEN_RECEIPT = permissionForUseCase(OpenReceiptUC);
