import { createHash, randomBytes } from 'node:crypto';

import { redirect } from 'next/navigation';

import { requestFetch } from '../request-fetch';
import { storePaths } from '../routing/paths';
import { redeemedGroup } from './access-redemption';
import { orderServiceUrl } from './checkout-config';
import { readReceipt, writeReceiptCookie } from './receipt-write';

/**
 * Redeem a one-time access token in this browser and open the receipt
 * (ADR 0076 §6): mint a fresh nonce, as a checkout does, and send the token and
 * the nonce's digest to order-service, which swaps the digest in for the
 * group's capability and spends the token. Then read the receipt back by the
 * new nonce, write it into this browser's receipt cookie, and open it. The
 * browser that held the old nonce stops reading the order.
 *
 * One path for both ways a token arrives: a mailed link, and Mi cuenta
 * asking for one on the buyer's session (#826). Redirects to `refused` when
 * the token does not redeem.
 */
export async function redeemInPlace(
  locale: string,
  token: string,
  refused: string,
): Promise<never> {
  if (token === '') redirect(refused);

  const nonce = randomBytes(32).toString('hex');
  const response = await requestFetch(
    `${orderServiceUrl()}/checkout-group/access`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token,
        capabilityDigest: createHash('sha256')
          .update(nonce, 'utf8')
          .digest('hex'),
      }),
    },
  ).catch(() => undefined);
  const body: unknown = response?.ok
    ? await response.json().catch(() => undefined)
    : undefined;
  const groupId = redeemedGroup(body);
  if (groupId === undefined) redirect(refused);

  const read = await readReceipt({ groupId, cancelNonce: nonce });
  if (read.kind === 'read') await writeReceiptCookie(read.receipt);
  redirect(`/${locale}${storePaths.orderStatus(groupId)}`);
}
