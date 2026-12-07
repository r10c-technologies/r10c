import { describe, expect, it } from 'vitest';

import { isEmailAddress } from './email-address.js';

describe('isEmailAddress', () => {
  it('reads an address with one @ and a dotted domain, spaces around it ignored', () => {
    expect(isEmailAddress(' ana@example.com ')).toBe(true);
  });

  it('refuses one with no @, two, a space inside, or no dot in the domain', () => {
    for (const value of [
      'ana',
      'a@b@c.com',
      'a na@example.com',
      'ana@example',
    ]) {
      expect(isEmailAddress(value)).toBe(false);
    }
  });
});
