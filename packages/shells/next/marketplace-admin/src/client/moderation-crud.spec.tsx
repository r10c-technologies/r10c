import { describe, expect, it } from 'vitest';

import { moderationAddress } from '../moderation-surface';
import { offeringHoldCrud } from './moderation-crud';

describe('the moderation screen (ADR 0099)', () => {
  it('serves the holds at /moderation, as an Operaciones address', () => {
    expect(offeringHoldCrud.basePath).toBe('/moderation');
    expect(offeringHoldCrud.entityLabelKey).toBe('entity:offering-hold.label');
    expect(moderationAddress()).toBe('operation:offering-hold');
    expect(moderationAddress('h-1')).toBe('operation:offering-hold:h-1');
  });
});
