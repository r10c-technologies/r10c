import { describe, expect, it } from 'vitest';

import { SITE_LOCALES } from './copy';
import { lifecyclePage, LIFECYCLES, resolveStep } from './lifecycles';

describe('the lifecycles (#688)', () => {
  it('names only what the registers hold', () => {
    for (const lifecycle of LIFECYCLES) {
      for (const step of lifecycle.steps) {
        expect(() => resolveStep(lifecycle.id, step)).not.toThrow();
      }
    }
  });

  it('shows every step as built, now the payout is recorded', () => {
    const planned = LIFECYCLES.flatMap(lifecycle =>
      lifecycle.steps
        .map(step => resolveStep(lifecycle.id, step))
        .filter(
          resolved =>
            resolved.kind === 'capability' &&
            resolved.capability.status !== 'implemented',
        ),
    );
    expect(planned).toEqual([]);
  });

  it.each(SITE_LOCALES)('writes a page per lifecycle in %s', locale => {
    for (const lifecycle of LIFECYCLES) {
      const page = lifecyclePage(locale, lifecycle, []);
      expect(
        page.markdown.split('\n').filter(row => row.startsWith('| ')),
      ).toHaveLength(lifecycle.steps.length + 2);
    }
  });

  it.each([
    [{ id: 'x', capability: 'stock-management:nothing:read' }, /does not hold/],
    [
      {
        id: 'x',
        route: { slice: 'stock', method: 'PUT', path: '/api/reservation' },
      },
      /does not serve/,
    ],
    [
      { id: 'x', event: { name: 'order.placed', from: 'stock' } },
      /does not publish/,
    ],
    [
      { id: 'x', event: { name: 'order.placed', from: 'order', to: 'stock' } },
      /does not subscribe/,
    ],
    [{ id: 'x', sweep: { slice: 'nowhere' } }, /no slice 'nowhere'/],
  ] as const)(
    'refuses a step the registers do not hold: %o',
    (step, message) => {
      expect(() => resolveStep('test', step)).toThrow(message);
    },
  );
});
