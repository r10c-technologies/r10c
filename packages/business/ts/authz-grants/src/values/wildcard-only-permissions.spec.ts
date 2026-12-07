import { describe, expect, it } from 'vitest';

import { ROLE_PERMISSIONS } from './role-permissions.js';
import { WILDCARD_ONLY_PERMISSIONS } from './wildcard-only-permissions.js';

describe('WILDCARD_ONLY_PERMISSIONS', () => {
  it('keeps the acting crossing for the wildcard, with its reason', () => {
    expect(WILDCARD_ONLY_PERMISSIONS['authn:crossing:act']).toMatch(/\S/);
  });

  it('names nothing a role names', () => {
    const named = new Set<string>(
      Object.values(ROLE_PERMISSIONS).flat() as string[],
    );
    expect(
      Object.keys(WILDCARD_ONLY_PERMISSIONS).filter(permission =>
        named.has(permission),
      ),
    ).toEqual([]);
  });
});
