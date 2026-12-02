'use server';

import { redirect } from 'next/navigation';

import { storePaths } from '../routing/paths';
import { orderServiceUrl } from './checkout-config';
import { readReceiptTicket } from './receipt-cookie';
import { requestedLinesOf } from './return-request-lines';
import { returnRequestOutcomeOf } from './return-request-outcome';

/** Post one buyer write to order-service and come back with what it did. */
const post = async (
  path: string,
  body: unknown,
  done: 'requested' | 'withdrawn',
) => {
  const response = await fetch(`${orderServiceUrl()}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  }).catch(() => undefined);
  const payload: unknown = await Promise.resolve()
    .then(() => response?.json())
    .catch(() => undefined);
  return returnRequestOutcomeOf(done, response?.status, payload);
};

/**
 * A buyer asking to return lines of one vendor order, with the receipt's
 * capability and no session (ADR 0090 §2). A plain form post, so it works
 * with scripting off; the vendor decides, and the receipt shows it.
 */
export async function requestReturn(formData: FormData): Promise<void> {
  const locale = String(formData.get('locale') ?? '');
  const orderId = String(formData.get('orderId') ?? '');
  const receipt = await readReceiptTicket();
  const back = (outcome: string) =>
    `/${locale}${storePaths.orderStatus(receipt?.groupId ?? '')}?returnRequest=${outcome}`;
  if (receipt === undefined || orderId === '') redirect(back('failed'));

  const lines = requestedLinesOf(formData, locale);
  if (lines === undefined) redirect(back('returnInvalid'));
  const note = String(formData.get('note') ?? '').trim();
  const outcome = await post(
    `/product-order/${encodeURIComponent(orderId)}/buyer-return-request`,
    {
      cancelNonce: receipt.cancelNonce,
      lines,
      reason: String(formData.get('reason') ?? 'other'),
      ...(note === '' ? {} : { note }),
    },
    'requested',
  );
  redirect(back(outcome));
}

/** A buyer withdrawing a request still waiting for the seller. */
export async function withdrawReturnRequest(formData: FormData): Promise<void> {
  const locale = String(formData.get('locale') ?? '');
  const requestId = String(formData.get('requestId') ?? '');
  const receipt = await readReceiptTicket();
  const back = (outcome: string) =>
    `/${locale}${storePaths.orderStatus(receipt?.groupId ?? '')}?returnRequest=${outcome}`;
  if (receipt === undefined || requestId === '') redirect(back('failed'));

  const outcome = await post(
    `/return-request/${encodeURIComponent(requestId)}/buyer-withdrawal`,
    { cancelNonce: receipt.cancelNonce },
    'withdrawn',
  );
  redirect(back(outcome));
}
