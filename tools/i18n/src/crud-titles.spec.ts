/**
 * Every generated record screen has its titles, in every locale.
 *
 * `makeEntityCrud` titles its form `<entityKey>.form.editTitle` (or
 * `newTitle`) through the runtime translator, so a screen whose entity has no
 * `form` block renders the raw key as its heading — the catalog-import record
 * did (#786) — and the parity check passes because both locales lack it.
 *
 * The screens are the `*_SURFACE` declarations in the Next shells, each naming
 * its entity key as a literal.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { R10C_RESOURCES as resources } from '@r10c/i18n-catalog';
import { describe, expect, it } from 'vitest';

const SHELLS = fileURLToPath(
  new URL('../../../packages/shells/next', import.meta.url),
);

/** Every `entityKey: '<key>'` a shell's surface file declares. */
export const surfaceKeys = (text: string): string[] =>
  [...text.matchAll(/\bentityKey:\s*'([\w-]+)'/g)].map(([, key]) => key);

const declared = readdirSync(SHELLS, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .flatMap(entry => {
    const src = join(SHELLS, entry.name, 'src');
    try {
      return readdirSync(src)
        .filter(file => /surfaces\.ts$/.test(file))
        .flatMap(file => surfaceKeys(readFileSync(join(src, file), 'utf8')));
    } catch {
      return [];
    }
  })
  .filter((key, index, all) => all.indexOf(key) === index);

/** The titles a locale is missing for one entity key. */
const missingTitles = (locale: 'es' | 'en', key: string): string[] => {
  const entity = (resources[locale].entity as Record<string, unknown>)[key] as
    { form?: Record<string, unknown> } | undefined;
  return (['editTitle', 'newTitle'] as const)
    .filter(title => typeof entity?.form?.[title] !== 'string')
    .map(title => `${locale} ${key}.form.${title}`);
};

describe('Every generated record screen', () => {
  it('finds the screens it is meant to check', () => {
    expect(declared.length).toBeGreaterThan(15);
    expect(declared).toContain('catalog-import');
  });

  it('catches an entity with no form titles (planted)', () => {
    expect(missingTitles('es', 'planted-entity')).toEqual([
      'es planted-entity.form.editTitle',
      'es planted-entity.form.newTitle',
    ]);
  });

  it('has its titles in every locale', () => {
    expect(
      declared.flatMap(key => [
        ...missingTitles('es', key),
        ...missingTitles('en', key),
      ]),
      'A screen whose entity has no form titles shows the raw key as its heading.',
    ).toEqual([]);
  });
});
