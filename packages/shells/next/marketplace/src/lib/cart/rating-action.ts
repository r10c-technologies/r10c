'use server';

import { redirect } from 'next/navigation';

import { storePaths } from '../routing/paths';
import { orderServiceUrl } from './checkout-config';
import { ratedLinesOf, ratingOutcomeOf } from './rating-outcome';
import { readReceiptTicket } from './receipt-cookie';

/**
 * A buyer rating the lines of one delivered vendor order, with the receipt's
 * capability and no session (ADR 0094): whoever holds the receipt bought
 * the goods. A plain form post, so it works with scripting off.
 */
export async function rateOrder(formData: FormData): Promise<void> {
  const locale = String(formData.get('locale') ?? '');
  const orderId = String(formData.get('orderId') ?? '');
  const receipt = await readReceiptTicket();
  const back = (outcome: string) =>
    `/${locale}${storePaths.orderStatus(receipt?.groupId ?? '')}?rating=${outcome}`;
  if (receipt === undefined || orderId === '') redirect(back('failed'));

  const ratings = ratedLinesOf(formData);
  if (ratings.length === 0) redirect(back('empty'));
  const response = await fetch(
    `${orderServiceUrl()}/product-order/${encodeURIComponent(orderId)}/buyer-rating`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cancelNonce: receipt.cancelNonce, ratings }),
      cache: 'no-store',
    },
  ).catch(() => undefined);
  const payload: unknown = await Promise.resolve()
    .then(() => response?.json())
    .catch(() => undefined);
  redirect(back(ratingOutcomeOf(response?.status, payload)));
}
