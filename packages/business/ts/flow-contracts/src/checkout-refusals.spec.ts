import { describe, expect, it } from 'vitest';

import {
  BUYER_NOT_LINKED,
  BuyerNotLinked,
  VENDOR_DOES_NOT_SHIP,
  VENDOR_DOES_NOT_TAKE_LINKS,
  VENDOR_SUSPENDED,
  VendorDoesNotShip,
  VendorDoesNotTakeLinks,
  VendorSuspended,
} from './checkout-refusals.js';

describe('VendorDoesNotShip', () => {
  it('names the vendor under its catalog code', () => {
    const refusal = new VendorDoesNotShip({ vendorId: 'v-1' });
    expect(refusal.code).toBe(VENDOR_DOES_NOT_SHIP);
    expect(refusal.message).toBe(
      'vendor v-1 does not ship, so it cannot sell on the storefront',
    );
  });
});

describe('VendorDoesNotTakeLinks', () => {
  it('names the vendor under its catalog code', () => {
    const refusal = new VendorDoesNotTakeLinks({ vendorId: 'v-1' });
    expect(refusal.code).toBe(VENDOR_DOES_NOT_TAKE_LINKS);
    expect(refusal.message).toBe('vendor v-1 does not take payment links');
  });
});

describe('BuyerNotLinked', () => {
  it('names the vendor under its catalog code', () => {
    const refusal = new BuyerNotLinked({ vendorId: 'v-1' });
    expect(refusal.code).toBe(BUYER_NOT_LINKED);
    expect(refusal.message).toBe(
      'this buyer is not a customer of "v-1" with an account',
    );
  });
});

describe('VendorSuspended', () => {
  it('names the vendor under its catalog code', () => {
    const refusal = new VendorSuspended({ vendorId: 'v-1' });
    expect(refusal.code).toBe(VENDOR_SUSPENDED);
    expect(refusal.message).toBe('vendor v-1 is suspended');
  });
});
