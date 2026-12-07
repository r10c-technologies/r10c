import { Failure } from '@entifix/core';

/**
 * A client asked a metered public route more often than its limit allows
 * (#837). The edge answers it, before any service sees the request, and the
 * browser decodes it as this failure so it reaches a person as
 * `rateLimited` rather than as a protocol error.
 */
export class RateLimited extends Failure.exhausted<RateLimited>()(
  'RateLimited',
  'rateLimited',
  {},
  { message: () => 'too many requests from this client; wait and retry' },
) {}
