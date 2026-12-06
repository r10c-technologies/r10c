'use server';

import { storePaths } from '../routing/paths';
import { redeemInPlace } from './access-redeem';

/**
 * Redeem a mailed one-time access link (ADR 0076 §6) into this browser's
 * receipt — whoever controls the mailbox controls the receipt.
 *
 * Reached only by a post from the access page's button: a mail scanner that
 * fetches the link spends nothing.
 */
export async function redeemAccessLink(formData: FormData): Promise<void> {
  const locale = String(formData.get('locale') ?? '');
  const token = String(formData.get('token') ?? '');
  await redeemInPlace(
    locale,
    token,
    `/${locale}${storePaths.orderAccess({ failed: '1' })}`,
  );
}
