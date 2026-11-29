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
import { describeEntityColumns } from '@entifix/core';
import * as accessManagement from '@r10c/business-ts-access-management';
import * as authn from '@r10c/business-ts-authn';
import * as catalogReference from '@r10c/business-ts-catalog-reference';
import * as configuration from '@r10c/business-ts-configuration';
import * as marketplaceCatalog from '@r10c/business-ts-marketplace-catalog';
import * as marketplaceVendor from '@r10c/business-ts-marketplace-vendor';
import * as orderManagement from '@r10c/business-ts-order-management';
import * as partyManagement from '@r10c/business-ts-party-management';
import * as paymentManagement from '@r10c/business-ts-payment-management';
import * as productConfiguration from '@r10c/business-ts-product-configuration-management';
import * as salesManagement from '@r10c/business-ts-sales-management';
import * as settlementManagement from '@r10c/business-ts-settlement-management';
import * as shippingOrderManagement from '@r10c/business-ts-shipping-order-management';
import * as stockManagement from '@r10c/business-ts-stock-management';
import { R10C_RESOURCES as resources } from '@r10c/i18n-catalog';
import { describe, expect, it } from 'vitest';

const PACKAGES: Record<string, Record<string, unknown>> = {
  accessManagement,
  authn,
  catalogReference,
  configuration,
  marketplaceCatalog,
  marketplaceVendor,
  orderManagement,
  partyManagement,
  paymentManagement,
  productConfiguration,
  salesManagement,
  settlementManagement,
  shippingOrderManagement,
  stockManagement,
};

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
