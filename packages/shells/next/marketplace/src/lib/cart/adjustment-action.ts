'use server';

import { digestFlowCapability } from '@entifix/transactions';
import { Effect } from 'effect';
import { redirect } from 'next/navigation';

import { storePaths } from '../routing/paths';
import { adjustmentOutcomeOf } from './adjustment-outcome';
import { orderServiceUrl } from './checkout-config';
import { acceptedFlowId } from './checkout-start';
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
  // An acceptance names its flow and the order it applies to, so the receipt
  // follows that one order's adjustment and leaves every other seller's
  // proposal answerable.
  const back = (outcome: string, flowId?: string) =>
    `/${locale}${storePaths.orderStatus(receipt?.groupId ?? '')}?adjustment=${outcome}${
      flowId === undefined
        ? ''
        : `&flow=${encodeURIComponent(flowId)}&order=${encodeURIComponent(orderId)}`
    }`;
  if (receipt === undefined || orderId === '' || adjustmentId === '')
    redirect(back('failed'));

  const response = await fetch(
    `${orderServiceUrl()}/product-order/${encodeURIComponent(orderId)}/buyer-adjustment-${done === 'accepted' ? 'acceptance' : 'rejection'}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // An acceptance answers the flow that applies it, which the receipt
      // follows to its end (ADR 0073) by the receipt's own nonce — so the
      // flow is told that nonce's digest as its audience, or realtime answers
      // the receipt `404` for good. A rejection is one write.
      body: JSON.stringify({
        cancelNonce: receipt.cancelNonce,
        adjustmentId,
        ...(done === 'accepted'
          ? {
              capabilityDigest: await Effect.runPromise(
                digestFlowCapability(receipt.cancelNonce),
              ),
            }
          : {}),
      }),
      cache: 'no-store',
    },
  ).catch(() => undefined);
  const payload: unknown = await Promise.resolve()
    .then(() => response?.json())
    .catch(() => undefined);
  redirect(
    back(
      adjustmentOutcomeOf(done, response?.status, payload),
      done === 'accepted' && response !== undefined
        ? acceptedFlowId(response.status, payload)
        : undefined,
    ),
  );
};

export async function acceptAdjustment(formData: FormData): Promise<void> {
  await answer(formData, 'accepted');
}

export async function rejectAdjustment(formData: FormData): Promise<void> {
  await answer(formData, 'rejected');
}
