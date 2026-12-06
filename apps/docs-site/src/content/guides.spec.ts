import { CAPABILITIES, type Capability, VERTICALS } from '@r10c/capabilities';
import { describe, expect, it } from 'vitest';

import { siteFor } from '../site';
import {
  guideProblems,
  OUTSIDE_GUIDES,
  uncitedProblems,
  verticalGuidesSource,
} from './guides';

describe('the vertical guides (#655)', () => {
  // Built once at collection, as `content.spec.ts` does: a whole tree per
  // locale is seconds of work on a CI runner under coverage, which no single
  // test's budget should be spent on.
  const es = siteFor('es');
  const en = siteFor('en');

  it('cite only what their vertical does', () => {
    expect(() => verticalGuidesSource()).not.toThrow();
  });

  it('are one per vertical, in the Spanish tree only', () => {
    const slugs = verticalGuidesSource().pages.map(page =>
      page.slugs.join('/'),
    );
    expect(slugs).toEqual(VERTICALS.map(vertical => `guides/${vertical}`));
    expect(es.page(['guides', 'hardware'])).toBeDefined();
    expect(en.page(['guides', 'hardware'])).toBeUndefined();
  });

  it('cite a use case on every step, and never a rate', () => {
    for (const page of verticalGuidesSource().pages) {
      const steps = page.markdown
        .split('\n')
        .filter(line => line.startsWith('- '));
      // A step's citation may sit on the lines that continue it.
      const items = page.markdown.split('\n- ').slice(1);
      expect(items.length, page.file).toBe(steps.length);
      for (const item of items) {
        expect(item, page.file).toMatch(/:use-case\[/);
      }
      expect(page.markdown, page.file).not.toMatch(/\d+\s?%/);
    }
  });

  it('refuses a citation the vertical does not do (ADR 0080 §6)', () => {
    expect(
      guideProblems([
        {
          name: 'hardware',
          markdown:
            'Filter :use-case[marketplace-catalog:published-offering:filter-by-device].',
        },
      ]),
    ).toEqual([
      "guides/hardware.md cites 'marketplace-catalog:published-offering:filter-by-device', which is for phone-accessories, not hardware",
    ]);
  });

  it('refuses a guide named for no vertical', () => {
    expect(guideProblems([{ name: 'bakery', markdown: '' }])[0]).toMatch(
      /named for no vertical/,
    );
  });

  it('leaves an unknown id to the engine, which refuses it at build', () => {
    expect(
      guideProblems([{ name: 'hardware', markdown: ':use-case[a:b:c]' }]),
    ).toEqual([]);
  });

  it('cite every use case their vertical shows on a screen (ADR 0095 §4)', () => {
    const shown = CAPABILITIES.find(
      entry => entry.id === 'sales-management:customer:send-statement',
    ) as Capability;
    expect(
      uncitedProblems([{ name: 'hardware', markdown: '' }], [shown]),
    ).toEqual([
      ...Object.keys(OUTSIDE_GUIDES).map(
        id => `OUTSIDE_GUIDES names '${id}', which the register lacks`,
      ),
      "guides/hardware.md never cites 'sales-management:customer:send-statement'",
    ]);
    expect(
      uncitedProblems(
        [
          {
            name: 'hardware',
            markdown: ':use-case[sales-management:customer:send-statement]',
          },
        ],
        [shown],
      ).filter(problem => problem.startsWith('guides/')),
    ).toEqual([]);
    // A guide named for no vertical is guideProblems' to refuse.
    expect(
      uncitedProblems([{ name: 'bakery', markdown: '' }], []),
    ).toHaveLength(Object.keys(OUTSIDE_GUIDES).length);
  });

  it('keep a use case out only for a reason that holds', () => {
    const at = (id: string) =>
      CAPABILITIES.find(entry => entry.id === id) as Capability;
    const operatorOnly = at('settlement-management:agreement:write');
    const ownSession = at('authn:user-identity:sign-out-others');
    expect(uncitedProblems([], CAPABILITIES)).toEqual([]);
    // A store role granted it: not operator-only.
    expect(
      uncitedProblems(
        [],
        CAPABILITIES.map(entry =>
          entry === operatorOnly
            ? { ...entry, permissions: ['sales-management:customer:read'] }
            : entry === ownSession
              ? { ...entry, screens: ['master:customer'] }
              : entry,
        ),
      ),
    ).toEqual([
      "'authn:user-identity:sign-out-others' is not on the own account page",
      "'settlement-management:agreement:write' is not operator-only",
    ]);
  });
});
