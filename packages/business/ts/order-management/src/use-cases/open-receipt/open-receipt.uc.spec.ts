import { describe, expect, it } from 'vitest';

import { OPEN_RECEIPT } from './open-receipt.uc.js';

describe('OpenReceiptUC', () => {
  it('derives its permission from the group and its own key', () => {
    expect(OPEN_RECEIPT).toBe('order-management:checkout-group:open-receipt');
  });
});
