/**
 * How `demo:stage` names a moment (ADR 0095 §1): its flow's idempotency key
 * is `demo-<moment>`, and its receipt's nonce the SHA-256 of that key, so the
 * stage, a second run of it and the live walk all reach the same records
 * without passing anything between them.
 */
export const demoKey = (moment: string): string => `demo-${moment}`;

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)]
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');

const sha256 = async (text: string) =>
  hex(
    await globalThis.crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(text),
    ),
  );

/** The receipt nonce a staged checkout was placed with. */
export const demoNonce = (moment: string): Promise<string> =>
  sha256(demoKey(moment));

/** The digest the checkout group keeps of {@link demoNonce} (ADR 0053). */
export const demoDigest = async (moment: string): Promise<string> =>
  sha256(await demoNonce(moment));
