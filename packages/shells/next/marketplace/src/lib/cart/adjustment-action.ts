'use server';

import { redirect } from 'next/navigation';

import { storePaths } from '../routing/paths';
import { adjustmentOutcomeOf } from './adjustment-outcome';
import { orderServiceUrl } from './checkout-config';
import { readReceiptTicket } from './receipt-cookie';

/**
 * A buyer accepting or rejecting a seller's adjustment of measured lines,
 * with the receipt's capability and no session (ADR 0092 §3). A plain form
 * post, so it works with scripting off; an acceptance starts the flow that
 * applies it.
 */
const answer = async (formData: FormData, done: 'accepted' | 'rejected') => {
  const locale = String(formData.get('locale') ?? '');
  const orderId = String(formData.get('orderId') ?? '');
  // The proposal the buyer was shown, so one replaced since is refused.
  const adjustmentId = String(formData.get('adjustmentId') ?? '');
  const receipt = await readReceiptTicket();
  const back = (outcome: string) =>
    `/${locale}${storePaths.orderStatus(receipt?.groupId ?? '')}?adjustment=${outcome}`;
  if (receipt === undefined || orderId === '' || adjustmentId === '')
    redirect(back('failed'));

  const response = await fetch(
    `${orderServiceUrl()}/product-order/${encodeURIComponent(orderId)}/buyer-adjustment-${done === 'accepted' ? 'acceptance' : 'rejection'}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // The receipt learns how it went from `order.adjusted`, pushed to it
      // by the digest its group holds, and from its next read.
      body: JSON.stringify({ cancelNonce: receipt.cancelNonce, adjustmentId }),
      cache: 'no-store',
    },
  ).catch(() => undefined);
  const payload: unknown = await Promise.resolve()
    .then(() => response?.json())
    .catch(() => undefined);
  redirect(back(adjustmentOutcomeOf(done, response?.status, payload)));
};

export async function acceptAdjustment(formData: FormData): Promise<void> {
  await answer(formData, 'accepted');
}

export async function rejectAdjustment(formData: FormData): Promise<void> {
  await answer(formData, 'rejected');
}
