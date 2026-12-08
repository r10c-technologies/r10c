import { describe, expect, it } from 'vitest';

import { permissionLabelKeys } from './permission-labels.js';

describe('permissionLabelKeys (ADR 0098)', () => {
  it('names a shared action once, and a verb by its own label', () => {
    expect(permissionLabelKeys('sales-management:sales-channel:read')).toEqual({
      group: 'r10c:auth.modules.names.sales-management',
      subject: 'entity:sales-channel.plural',
      action: 'r10c:auth.roles.actions.read',
    });
    expect(
      permissionLabelKeys(
        'product-configuration-management:product-offering:set-sale-unit',
      ).action,
    ).toBe('entity:product-offering.useCases.setSaleUnit');
  });

  it('names a module wildcard as everything in it', () => {
    expect(permissionLabelKeys('sales-management:*:read').subject).toBe(
      'r10c:auth.roles.everything',
    );
  });

  it('keeps a malformed permission from throwing', () => {
    expect(permissionLabelKeys('').group).toBe('r10c:auth.modules.names.');
  });
});
