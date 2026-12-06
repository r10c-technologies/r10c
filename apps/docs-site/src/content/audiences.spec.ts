import { CAPABILITIES } from '@r10c/capabilities';
import { describe, expect, it } from 'vitest';

import { siteFor } from '../site';
import { screenName } from './audiences';
import { entityLabel, SITE_LOCALES } from './copy';
import { capabilityTitle, partsOf } from './use-cases';

describe.each(SITE_LOCALES)('the %s merchant page (#787)', locale => {
  // Built once at collection: a whole tree is seconds under coverage.
  const merchant = siteFor(locale).page(['start', 'merchant']);
  const markdown = merchant?.data.input.markdown ?? '';

  it('names a screen as its menu does, never by its workspace address', () => {
    expect(merchant).toBeDefined();
    expect(markdown).not.toMatch(
      /\b(master|operation|wizard|storefront|page):/,
    );
  });

  it('heads each domain in the reader’s language, never its ODA name', () => {
    expect(markdown).not.toMatch(/Party Management|Product Configuration/);
  });
});

describe('screenName', () => {
  it('reads an entity’s list by its plural, and a wizard by its menu name', () => {
    expect(screenName('es', 'master:product-offering')).toBe(
      'Ofertas comerciales',
    );
    expect(screenName('es', 'wizard:counter-sale')).toBe('Vender en mostrador');
    expect(screenName('en', 'storefront:orderFind')).toBe('Find my order');
  });

  it('keeps an address it has no name for, which the page check then fails', () => {
    expect(screenName('es', 'master:nothing')).toBe('master:nothing');
    expect(screenName('es', 'query:x')).toBe('query:x');
  });
});

describe.each(SITE_LOCALES)('every %s capability title (#787)', locale => {
  it('is a verb, never the bare noun of the record it acts on', () => {
    const bare = CAPABILITIES.filter(capability => {
      const title = capabilityTitle(locale, capability);
      const { entityKey } = partsOf(capability);
      const nouns = [entityLabel(locale, `x:${entityKey}`)];
      return nouns.includes(title) || !title.includes(' ');
    }).map(capability => capability.id);
    expect(bare).toEqual([]);
  });
});
