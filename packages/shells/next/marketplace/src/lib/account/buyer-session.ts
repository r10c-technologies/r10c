import { bearerHeader, sessionToken } from '@entifix/next-shell/server';

import { salesServiceUrl } from '../cart/checkout-config';
import { requestFetch } from '../request-fetch';
import { type BuyerSession, buyerSessionOf } from './buyer-accounts';

/**
 * Who is signed in at the storefront, read on the buyer's own token from
 * sales-service (ADR 0093 §5). Per request and never cached: it is one
 * person's accounts.
 */
export async function readBuyerSession(): Promise<BuyerSession> {
  const token = await sessionToken();
  if (token === undefined) return buyerSessionOf(undefined, undefined, null);
  const response = await requestFetch(`${salesServiceUrl()}/buyer-link`, {
    headers: bearerHeader(token),
  }).catch(() => undefined);
  return buyerSessionOf(
    token,
    response?.status,
    response?.ok === true ? await response.json().catch(() => null) : null,
  );
}
