import { describe, expect, it } from 'vitest';

import { RateLimited } from './rate-limited.js';

describe('RateLimited', () => {
  it('is an exhausted budget the browser can translate', () => {
    expect(new RateLimited()).toMatchObject({
      _tag: 'RateLimited',
      code: 'rateLimited',
      category: 'exhausted',
      message: 'too many requests from this client; wait and retry',
    });
  });
});
