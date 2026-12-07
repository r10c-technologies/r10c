import { describe, expect, it } from 'vitest';

import { isClosedOrganization } from './organization-standing.js';

describe('isClosedOrganization', () => {
  it('closes a suspended or archived shop, and nothing else', () => {
    expect(isClosedOrganization('suspended')).toBe(true);
    expect(isClosedOrganization('archived')).toBe(true);
    expect(isClosedOrganization('active')).toBe(false);
    expect(isClosedOrganization(undefined)).toBe(false);
  });
});
