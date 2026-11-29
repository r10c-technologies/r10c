import { describe, expect, it } from 'vitest';

import { spreadAcrossSellers } from './seller-spread';

const card = (vendorId: string, n: number) => ({
  vendorId,
  id: `${vendorId}-${n}`,
});

describe('spreadAcrossSellers (#789)', () => {
  it('takes each seller’s first before any seller’s second', () => {
    const items = [
      card('hardware', 1),
      card('hardware', 2),
      card('hardware', 3),
      card('phones', 1),
      card('shoes', 1),
      card('phones', 2),
    ];
    expect(spreadAcrossSellers(items, 4).map(item => item.id)).toEqual([
      'hardware-1',
      'phones-1',
      'shoes-1',
      'hardware-2',
    ]);
  });

  it('fills from the sellers there are, and stops when nothing is left', () => {
    const items = [card('hardware', 1), card('hardware', 2)];
    expect(spreadAcrossSellers(items, 4).map(item => item.id)).toEqual([
      'hardware-1',
      'hardware-2',
    ]);
    expect(spreadAcrossSellers([], 4)).toEqual([]);
  });
});
