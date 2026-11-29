/**
 * Every value of every enum an entity declares has a label, in every locale.
 *
 * `entity-label-keys.spec.ts` holds an enum's `enumLabelKey` to a group of
 * sentences, but not the group to the enum: a value added to `enumValues` with
 * no sentence beside it renders as its raw key, and when both locales lack it
 * the parity check passes too. That is how a payment link reached the
 * shipments list as `shipping-order.values.paymentMethod.link` (#783), while
 * the order's own vocabulary had the word.
 *
 * Values are often a constant (`enumValues: OrderTenders`), which a source scan
 * cannot read, so this walks the metadata itself: every exported `@entity()`
 * class of every business package that declares entities, and the children its
 * compositions own.
 *
 * The same walk holds every composition's `countLabelKey` — the noun a list
 * cell counts its rows in — to both plural forms in both locales: a missing one
 * renders the raw key where "3 comprobantes" belongs.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describeEntityColumns } from '@entifix/core';
import { R10C_RESOURCES as resources } from '@r10c/i18n-catalog';
import { describe, expect, it } from 'vitest';


const BUSINESS = fileURLToPath(
  new URL('../../../packages/business/ts', import.meta.url),
);

const manifest = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { devDependencies: Record<string, string> };

/** A source file that declares an entity: the decorator opens a line. */
const declaresEntity = (text: string) => /^@entity\(/m.test(text);

const sourcesOf = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory()
      ? sourcesOf(join(dir, entry.name))
      : /(?<!\.spec)\.tsx?$/.test(entry.name)
        ? [join(dir, entry.name)]
        : [],
  );

/**
 * Every business package that declares an entity, read off the tree rather
 * than listed by hand: a new domain package is checked the day it lands.
 */
export const entityPackages = (root: string): string[] =>
  readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .filter(entry =>
      sourcesOf(join(root, entry.name, 'src')).some(file =>
        declaresEntity(readFileSync(file, 'utf8')),
      ),
    )
    .map(
      entry =>
        (
          JSON.parse(
            readFileSync(join(root, entry.name, 'package.json'), 'utf8'),
          ) as { name: string }
        ).name,
    )
    .sort();

/** The packages this gate cannot import, because it does not depend on them. */
export const undeclared = (
  names: readonly string[],
  devDependencies: Record<string, string>,
) => names.filter(name => !(name in devDependencies));

const NAMES = entityPackages(BUSINESS);
const missing = undeclared(NAMES, manifest.devDependencies);

const PACKAGES: Record<string, Record<string, unknown>> = Object.fromEntries(
  await Promise.all(
    NAMES.filter(name => !missing.includes(name)).map(
      async name =>
        [name, (await import(name)) as Record<string, unknown>] as const,
    ),
  ),
);

type Constructor = new () => object;

/** `<namespace>:<dotted.path>` in one locale's catalog, as a sentence or nothing. */
const sentence = (locale: 'es' | 'en', key: string): string | undefined => {
  const [namespace, path] = key.split(':');
  if (path === undefined) return undefined;
  let node: unknown = (resources[locale] as Record<string, unknown>)[namespace];
  for (const segment of path.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[segment];
  }
  return typeof node === 'string' && node.length > 0 ? node : undefined;
};

/** A class's members, or nothing when it is not a described entity. */
const membersOf = (candidate: unknown) => {
  if (typeof candidate !== 'function') return [];
  try {
    return describeEntityColumns(candidate as Constructor);
  } catch {
    return [];
  }
};

interface EnumMember {
  readonly owner: string;
  readonly member: string;
  readonly key: string;
  readonly values: readonly string[];
}

/** Every labelled enum member of a class and of the children it owns. */
const enumsOf = (
  name: string,
  candidate: unknown,
  seen: Set<unknown>,
): EnumMember[] => {
  if (seen.has(candidate)) return [];
  seen.add(candidate);
  return membersOf(candidate).flatMap(member => [
    ...(member.enumLabelKey !== undefined && member.enumValues !== undefined
      ? [
          {
            owner: name,
            member: member.name,
            key: member.enumLabelKey,
            values: member.enumValues,
          },
        ]
      : []),
    ...(member.childType === undefined
      ? []
      : enumsOf(`${name}.${member.name}`, member.childType, seen)),
  ]);
};

/** Every composition's count noun, from the same walk. */
const countKeysOf = (candidate: unknown, visited: Set<unknown>): string[] => {
  if (visited.has(candidate)) return [];
  visited.add(candidate);
  return membersOf(candidate).flatMap(member => [
    ...(member.countLabelKey === undefined ? [] : [member.countLabelKey]),
    ...(member.childType === undefined
      ? []
      : countKeysOf(member.childType, visited)),
  ]);
};

const seen = new Set<unknown>();
const declared = Object.values(PACKAGES).flatMap(exports =>
  Object.entries(exports).flatMap(([name, candidate]) =>
    enumsOf(name, candidate, seen),
  ),
);

const visited = new Set<unknown>();
const countKeys = Object.values(PACKAGES).flatMap(exports =>
  Object.values(exports).flatMap(candidate => countKeysOf(candidate, visited)),
);

/** Each plural form of each count noun that one locale cannot read. */
const uncounted = (keys: readonly string[]) =>
  keys.flatMap(key =>
    (['es', 'en'] as const).flatMap(locale =>
      ['one', 'other']
        .filter(form => sentence(locale, `${key}_${form}`) === undefined)
        .map(form => `${locale} ${key}_${form}`),
    ),
  );

/** Each value of each enum that one locale cannot read. */
const unlabelled = (members: readonly EnumMember[]) =>
  members.flatMap(({ owner, member, key, values }) =>
    (['es', 'en'] as const).flatMap(locale =>
      values
        .filter(value => sentence(locale, `${key}.${value}`) === undefined)
        .map(value => `${locale} ${owner}.${member}: ${key}.${value}`),
    ),
  );

describe('The business packages this gate walks', () => {
  it('are read off the tree, every one that declares an entity', () => {
    expect(NAMES).toContain('@r10c/business-ts-shipping-order-management');
    expect(NAMES).not.toContain('@r10c/business-ts-sales-vocabulary');
    expect(NAMES.length).toBeGreaterThanOrEqual(14);
  });

  it('are each a dependency of the gate, or it would walk past them', () => {
    expect(
      missing,
      'Add each to tools/i18n/package.json devDependencies and run `pnpm nx sync`.',
    ).toEqual([]);
  });

  it('names a package the gate does not depend on (planted)', () => {
    expect(
      undeclared(['@r10c/business-ts-planted'], manifest.devDependencies),
    ).toEqual(['@r10c/business-ts-planted']);
  });
});

describe('Every enum value an entity declares', () => {
  it('finds the enums it is meant to check', () => {
    // A walk that silently stops finding entities would pass checking nothing.
    expect(declared.length).toBeGreaterThan(30);
    expect(declared.map(entry => entry.key)).toContain(
      'entity:shipping-order.values.paymentMethod',
    );
  });

  it('catches a value with no sentence (planted)', () => {
    expect(
      unlabelled([
        {
          owner: 'Planted',
          member: 'paymentMethod',
          key: 'entity:shipping-order.values.paymentMethod',
          values: ['card', 'planted'],
        },
      ]),
    ).toEqual([
      'es Planted.paymentMethod: entity:shipping-order.values.paymentMethod.planted',
      'en Planted.paymentMethod: entity:shipping-order.values.paymentMethod.planted',
    ]);
  });

  it('has a label in every locale', () => {
    expect(
      unlabelled(declared),
      'An enum value with no sentence renders as its raw key, in both locales ' +
        'when both lack it — which the parity check cannot see.',
    ).toEqual([]);
  });
});

describe('Every count noun a composition declares', () => {
  it('finds the nouns it is meant to check', () => {
    expect(countKeys).toContain('entity:product-order.counts.paymentEvidence');
  });

  it('catches a noun with no plural forms (planted)', () => {
    expect(uncounted(['entity:product-order.counts.planted'])).toHaveLength(4);
  });

  it('has its singular and plural in every locale', () => {
    expect(
      uncounted(countKeys),
      'A count noun missing a form renders its raw key in the list cell.',
    ).toEqual([]);
  });
});
