import { describe, expect, it } from 'vitest';

import { requestedLinesOf } from './return-request-lines';

const form = (entries: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(entries)) data.set(name, value);
  return data;
};

describe('requestedLinesOf', () => {
  it('reads each line in its own unit and drops the blank and the zero', () => {
    expect(
      requestedLinesOf(
        form({
          'qty-0': '1,5',
          'unit-0': 'M',
          'qty-1': '',
          'unit-1': 'UN',
          'qty-2': '0',
          'unit-2': 'UN',
          reason: 'damaged',
        }),
        'es',
      ),
    ).toEqual([{ itemIndex: 0, quantity: 1500 }]);
  });

  it('refuses a line it cannot read, and one with no unit', () => {
    expect(
      requestedLinesOf(form({ 'qty-0': 'dos', 'unit-0': 'UN' }), 'en'),
    ).toBeUndefined();
    expect(requestedLinesOf(form({ 'qty-0': '1' }), 'xx')).toBeUndefined();
  });
});
