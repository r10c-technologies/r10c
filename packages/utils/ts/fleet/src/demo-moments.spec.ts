import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { demoDigest, demoKey, demoNonce } from './demo-moments.js';
import { sampleOfferingId, SEEDED_VENDORS } from './seeded-vendors.js';

const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');

describe('demo moments', () => {
  it('names a moment’s key, nonce and digest from the moment alone', async () => {
    expect(demoKey('hardware-store-measured')).toBe(
      'demo-hardware-store-measured',
    );
    const nonce = sha256('demo-hardware-store-measured');
    expect(await demoNonce('hardware-store-measured')).toBe(nonce);
    expect(await demoDigest('hardware-store-measured')).toBe(sha256(nonce));
  });
});

describe('sampleOfferingId', () => {
  it('names a product by its store’s prefix and place, and refuses a stranger', () => {
    const [hardware] = SEEDED_VENDORS;
    const first = hardware.products[0];
    expect(sampleOfferingId(hardware, String(first?.key))).toBe(
      `${hardware.idPrefix}product-offering-1`,
    );
    expect(() => sampleOfferingId(hardware, 'nothing')).toThrow(
      /seeds no product 'nothing'/,
    );
  });
});
