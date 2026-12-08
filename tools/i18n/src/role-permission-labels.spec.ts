/**
 * A shop's admin builds a role from a picker (ADR 0098) whose every line is
 * named by keys `permissionLabelKeys` derives — a module, an entity's plural,
 * a verb's own label. Those are runtime keys, so a permission whose verb has
 * no label, or a new module with no name, would show the raw key and compile
 * clean. Every grantable permission must resolve.
 */
import { permissionLabelKeys } from '@r10c/business-ts-access-management';
import { GRANTABLE_PERMISSIONS } from '@r10c/business-ts-authz-grants';
import { describe, expect, it } from 'vitest';

import { resolves } from './use-case-keys.spec.js';

describe('A role’s permission picker', () => {
  it('names every grantable permission from the catalog', () => {
    expect(GRANTABLE_PERMISSIONS.length).toBeGreaterThan(20);
    const missing = GRANTABLE_PERMISSIONS.flatMap(permission =>
      Object.values(permissionLabelKeys(permission))
        .filter(key => !resolves(key))
        .map(key => `${permission}: ${key}`),
    );
    expect(missing).toEqual([]);
  });
});
