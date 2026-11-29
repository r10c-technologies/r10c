import { describe, expect, it } from 'vitest';

import { siteFor } from '../site';
import { screenName } from './audiences';
import { SITE_LOCALES } from './copy';

describe.each(SITE_LOCALES)('the %s merchant page (#787)', locale => {
  // Built once at collection: a whole tree is seconds under coverage.
  const merchant = siteFor(locale).page(['start', 'merchant']);
  const markdown = merchant?.data.input.markdown ?? '';

  it('names a screen as its menu does, never by its workspace address', () => {
    expect(merchant).toBeDefined();
    expect(markdown).not.toMatch(/\b(master|operation|wizard|storefront):/);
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
