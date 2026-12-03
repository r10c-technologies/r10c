/**
 * A vendor a signed-in buyer buys on account from, as sales-service answers
 * `GET /api/buyer-link` (ADR 0093 §5): its name, what the buyer owes there and
 * what they may still buy, in minor units.
 */
export interface BuyerAccount {
  readonly vendorId: string;
  readonly vendorName?: string;
  readonly balance: number;
  readonly available: number;
  readonly currency: string;
}

/**
 * The storefront's view of who is signed in: nobody, or a buyer — their
 * session token, which the checkout forwards for the coordinator to verify,
 * and the vendors they hold an account with.
 */
export type BuyerSession =
  | { readonly signedIn: false }
  | {
      readonly signedIn: true;
      readonly token: string;
      readonly accounts: readonly BuyerAccount[];
    };

const SIGNED_OUT: BuyerSession = { signedIn: false };

const isAccount = (value: unknown): value is BuyerAccount => {
  const row = value as Partial<Record<keyof BuyerAccount, unknown>> | null;
  return (
    typeof row === 'object' &&
    row !== null &&
    typeof row.vendorId === 'string' &&
    typeof row.balance === 'number' &&
    typeof row.available === 'number' &&
    typeof row.currency === 'string'
  );
};

/**
 * The buyer's session from sales-service's answer to their own token.
 *
 * Only a `200` is a buyer: it proves the token verified **and** carries a
 * party, which is what the coordinator needs to trust it. Anything else — no
 * token, an expired one, a back-office session with no party (the lab shares
 * one cookie across both origins), or sales-service down — is a signed-out
 * visitor, so a checkout never fails on a session it did not need.
 */
export const buyerSessionOf = (
  token: string | undefined,
  status: number | undefined,
  payload: unknown,
): BuyerSession => {
  if (token === undefined || status !== 200) return SIGNED_OUT;
  // A custom route's answer is its body, unwrapped (ADR 0071).
  const links = (payload as { links?: unknown } | null)?.links;
  return {
    signedIn: true,
    token,
    accounts: Array.isArray(links) ? links.filter(isAccount) : [],
  };
};

/** The account a buyer holds with one vendor, when they can buy on it now. */
export const accountWith = (
  session: BuyerSession,
  vendorId: string,
): BuyerAccount | undefined =>
  session.signedIn
    ? session.accounts.find(
        account => account.vendorId === vendorId && account.available > 0,
      )
    : undefined;
