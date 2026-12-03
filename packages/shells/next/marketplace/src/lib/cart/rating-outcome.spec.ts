import { describe, expect, it } from 'vitest';

import {
  isRatingOutcome,
  ratedLinesOf,
  ratingOutcomeOf,
  starsField,
} from './rating-outcome';

describe('a buyer’s rating on the receipt (ADR 0094)', () => {
  it('reads what order-service answered', () => {
    expect(ratingOutcomeOf(200, {})).toBe('rated');
    expect(ratingOutcomeOf(409, { code: 'orderNotRatable' })).toBe(
      'orderNotRatable',
    );
    expect(ratingOutcomeOf(400, { code: 'ratingLineUnknown' })).toBe(
      'ratingLineUnknown',
    );
    expect(ratingOutcomeOf(400, { code: 'somethingElse' })).toBe('failed');
    expect(ratingOutcomeOf(500, null)).toBe('failed');
    expect(ratingOutcomeOf(undefined, undefined)).toBe('failed');
  });

  it('narrows a query value', () => {
    expect(isRatingOutcome('rated')).toBe(true);
    expect(isRatingOutcome('other')).toBe(false);
  });

  it('reads only whole stars from one to five, per line', () => {
    const form = new FormData();
    form.set(starsField('a'), '4');
    form.set(starsField('b'), '6');
    form.set(starsField('c'), '2.5');
    form.set(starsField(''), '3');
    form.set('locale', 'es');
    form.set(starsField('d'), new Blob(['5']));

    expect(ratedLinesOf(form)).toEqual([{ offeringId: 'a', stars: 4 }]);
  });
});
