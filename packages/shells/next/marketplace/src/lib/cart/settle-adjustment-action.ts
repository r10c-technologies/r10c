'use server';

import { realtimeServiceUrl } from './checkout-config';
import { readReceiptTicket } from './receipt-cookie';
import { settleDecision } from './settle-decision';

/**
 * Settle an adjustment flow the receipt heard end (ADR 0092 §4): how it
 * really ended, read server side by the receipt's own capability — which the
 * flow's audience carries by digest — against realtime-service's flow-status,
 * never by trusting the browser. Nothing is stored: the receipt shows the
 * applied lines because order-service says so on its next read.
 */
export async function settleAdjustment(
  flowId: string,
): Promise<'settled' | 'pending' | 'failed'> {
  const receipt = await readReceiptTicket();
  if (receipt === undefined) return 'failed';
  const status = await fetch(
    `${realtimeServiceUrl()}/realtime/flow/${encodeURIComponent(
      flowId,
    )}?capability=${encodeURIComponent(receipt.cancelNonce)}`,
    { cache: 'no-store' },
  )
    .then(async response =>
      response.ok ? ((await response.json()) as unknown) : undefined,
    )
    .catch(() => undefined);
  const decided = settleDecision(status);
  return decided === 'completed' ? 'settled' : decided;
}
