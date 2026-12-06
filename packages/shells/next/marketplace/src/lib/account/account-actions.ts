'use server';

import { redirect } from 'next/navigation';

import { redeemInPlace } from '../cart/access-redeem';
import { storePaths } from '../routing/paths';
import { openReceiptToken, postAsBuyer } from './account-reads';
import { readBuyerSession } from './buyer-session';

const field = (formData: FormData, name: string) => {
  const value = formData.get(name);
  return typeof value === 'string' ? value : '';
};

/**
 * Spend a vendor's invitation on the signed-in buyer's session (ADR 0093 §3).
 * The party is the session's, never the form's; the invitation's token is the
 * idempotency key, so a double submit redeems once.
 */
export async function redeemInvite(formData: FormData): Promise<never> {
  const locale = field(formData, 'locale');
  const vendorId = field(formData, 'vendorId');
  const token = field(formData, 'token');
  const buyer = await readBuyerSession();
  if (!buyer.signedIn) redirect(`/${locale}${storePaths.account()}`);
  const ok = await postAsBuyer(
    buyer.token,
    '/buyer-link/redeem',
    { vendorId, token },
    `buyer-link:${vendorId}:${token}`,
  );
  redirect(
    `/${locale}${
      ok
        ? storePaths.account({ linked: vendorId })
        : storePaths.accountLink({ v: vendorId, t: token, failed: '1' })
    }`,
  );
}

/**
 * End the buyer's own link with one vendor (ADR 0093 §3). What they owe stays
 * owed; only buying on account there online ends.
 */
export async function unlinkVendor(formData: FormData): Promise<never> {
  const locale = field(formData, 'locale');
  const vendorId = field(formData, 'vendorId');
  const buyer = await readBuyerSession();
  if (buyer.signedIn)
    await postAsBuyer(
      buyer.token,
      `/buyer-link/${encodeURIComponent(vendorId)}/unlink`,
      {},
    );
  redirect(`/${locale}${storePaths.account({ unlinked: vendorId })}`);
}

/**
 * Open one of the buyer's receipts from Mi cuenta (#826): order-service mints
 * a one-time access token for a group the session's party placed, and it is
 * redeemed here at once, exactly as a mailed link is — so the receipt keeps
 * its one credential, and the browser that checked out stops reading it.
 */
export async function openReceipt(formData: FormData): Promise<never> {
  const locale = field(formData, 'locale');
  const groupId = field(formData, 'groupId');
  const buyer = await readBuyerSession();
  if (!buyer.signedIn) redirect(`/${locale}${storePaths.account()}`);
  const opening = await openReceiptToken(buyer.token, groupId);
  const failed = `/${locale}${storePaths.account({
    receipt: opening.kind === 'closed' ? 'closed' : 'failed',
  })}`;
  if (opening.kind !== 'token') redirect(failed);
  return redeemInPlace(locale, opening.token, failed);
}
