import { describe, expect, it } from 'vitest';

import { isSignInAudience, SignInAudiences } from './sign-in-audience.js';

describe('isSignInAudience', () => {
  it('accepts the two surfaces and nothing else', () => {
    expect(SignInAudiences.every(isSignInAudience)).toBe(true);
    for (const other of ['admin', '', undefined, 1, 'Shop']) {
      expect(isSignInAudience(other)).toBe(false);
    }
  });
});
