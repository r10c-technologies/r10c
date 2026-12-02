import { describe, expect, it } from 'vitest';

import {
  isReturnRequestOutcome,
  returnRequestOutcomeOf,
} from './return-request-outcome';

describe('a return request outcome', () => {
  it('is what was done on a 2xx, the service code on a refusal, failed otherwise', () => {
    expect(returnRequestOutcomeOf('requested', 200, {})).toBe('requested');
    expect(returnRequestOutcomeOf('withdrawn', 200, undefined)).toBe(
      'withdrawn',
    );
    expect(
      returnRequestOutcomeOf('requested', 409, { code: 'returnRequestOpen' }),
    ).toBe('returnRequestOpen');
    expect(
      returnRequestOutcomeOf('requested', 400, { code: 'somethingElse' }),
    ).toBe('failed');
    expect(returnRequestOutcomeOf('requested', 500, 'nope')).toBe('failed');
    expect(returnRequestOutcomeOf('requested', undefined, null)).toBe('failed');
  });

  it('narrows a query param to the closed set', () => {
    expect(isReturnRequestOutcome('returnInvalid')).toBe(true);
    expect(isReturnRequestOutcome('anything')).toBe(false);
  });
});
