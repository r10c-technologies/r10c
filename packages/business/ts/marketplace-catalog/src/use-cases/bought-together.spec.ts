import { describe, expect, it } from 'vitest';

import {
  BOUGHT_TOGETHER_SIZE,
  boughtTogether,
  fitsWith,
  type TogetherOffering,
} from './bought-together.js';

const of = (
  offeringId: string,
  overrides: Partial<TogetherOffering> = {},
): TogetherOffering => ({ offeringId, vendorId: 'acme', ...overrides });

const kase = of('case', {
  categoryId: 'cases',
  fitsDeviceModelIds: ['a15', 'universal'],
  variantGroup: 'funda-a15',
});

describe('fitsWith', () => {
  it('matches the same vendor’s product for a phone both fit, in another category', () => {
    expect(
      fitsWith(
        kase,
        of('film', { categoryId: 'glass', fitsDeviceModelIds: ['a15'] }),
      ),
    ).toBe(true);
  });

  it.each([
    [
      'another vendor',
      of('film', {
        vendorId: 'other',
        categoryId: 'glass',
        fitsDeviceModelIds: ['a15'],
      }),
    ],
    [
      'the same category',
      of('case-2', { categoryId: 'cases', fitsDeviceModelIds: ['a15'] }),
    ],
    [
      'only universal in common',
      of('cable', { categoryId: 'cables', fitsDeviceModelIds: ['universal'] }),
    ],
    ['no fit stated', of('stand', { categoryId: 'stands' })],
  ])('refuses %s', (_, candidate) => {
    expect(fitsWith(kase, candidate)).toBe(false);
  });

  it('refuses everything for an offering that fits no phone', () => {
    expect(
      fitsWith(
        of('mug'),
        of('film', { categoryId: 'glass', fitsDeviceModelIds: ['a15'] }),
      ),
    ).toBe(false);
  });
});

describe('boughtTogether', () => {
  it('puts the authored first, then the learned, then the fitting, four at most', () => {
    expect(BOUGHT_TOGETHER_SIZE).toBe(4);
    expect(
      boughtTogether({
        offering: { ...kase, suggestedOfferingIds: ['film', 'charger'] },
        learned: ['charger', 'cable', 'stand'],
        candidates: [
          of('glass-2', { categoryId: 'glass', fitsDeviceModelIds: ['a15'] }),
        ],
      }),
    ).toEqual(['film', 'charger', 'cable', 'stand']);
  });

  it('fills a short strip with what fits the same phone', () => {
    expect(
      boughtTogether({
        offering: kase,
        learned: ['cable'],
        candidates: [
          of('glass-2', { categoryId: 'glass', fitsDeviceModelIds: ['a15'] }),
          of('case-2', { categoryId: 'cases', fitsDeviceModelIds: ['a15'] }),
        ],
      }),
    ).toEqual(['cable', 'glass-2']);
  });

  it('leaves out itself, its variant siblings, its kit components and what the cart holds', () => {
    expect(
      boughtTogether({
        offering: {
          ...kase,
          suggestedOfferingIds: ['case', 'blue-case'],
          kitComponents: [{ offeringId: 'film' }],
        },
        learned: ['film', 'charger', 'cable'],
        candidates: [of('blue-case', { variantGroup: 'funda-a15' })],
        exclude: ['cable'],
      }),
    ).toEqual(['charger']);
  });

  it('keeps a learned id whose group it does not know, and honours a smaller size', () => {
    expect(
      boughtTogether({
        offering: of('mug'),
        learned: ['saucer', 'spoon'],
        size: 1,
      }),
    ).toEqual(['saucer']);
    expect(boughtTogether({ offering: of('mug') })).toEqual([]);
  });
});
