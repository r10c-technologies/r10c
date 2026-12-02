import { Layer } from 'effect';

import {
  type ReceivablesDials,
  ReceivablesDialsTag,
} from '../ports/receivables-dials';

/** The seeded receivables dials, for specs: 30 days' terms, a reminder a week. */
export const receivablesDialsLayer = (dials: Partial<ReceivablesDials> = {}) =>
  Layer.succeed(ReceivablesDialsTag, {
    defaultTermDays: 30,
    dunningIntervalDays: 7,
    ...dials,
  });
