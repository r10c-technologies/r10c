import { RATE_LIMITED, RATE_LIMITS } from '@r10c/edge';

import { FLEET } from '../support/lab';

/**
 * The edge meters a public route per client (#837): a burst past the
 * sign-in start's limit is answered `429` with the fleet's problem body and
 * a `retry-after`, by Envoy and before Next, and the bucket refills.
 *
 * ⚠️ In the lab every client shares Docker's NAT address, so this burst
 * spends the one bucket every browser on the machine signs in through
 * (ADR 0058): it waits the refill out before it ends.
 */
const OIDC_START = RATE_LIMITS.find(limit => limit.name === 'oidc-start');
const START_URL = `${FLEET.edge}/api/auth/oidc/start`;

const start = () => fetch(START_URL, { redirect: 'manual' });

it(
  'answers a burst past the limit 429 rateLimited, then lets the next minute through',
  async () => {
    if (OIDC_START === undefined) throw new Error('no oidc-start limit');

    const answers = await Promise.all(
      Array.from({ length: OIDC_START.perMinute * 2 }, start),
    );
    const refused = answers.filter(res => res.status === 429);
    // The bucket holds one minute's requests and no more.
    expect(refused.length).toBeGreaterThanOrEqual(OIDC_START.perMinute);

    const [first] = refused;
    expect(first?.headers.get('content-type')).toBe(RATE_LIMITED.contentType);
    expect(first?.headers.get('retry-after')).toBe(
      String(RATE_LIMITED.retryAfter),
    );
    expect(await first?.json()).toMatchObject({
      status: 429,
      code: RATE_LIMITED.code,
    });

    // Refilled once the interval passes.
    const deadline = Date.now() + (RATE_LIMITED.retryAfter + 10) * 1000;
    let after = await start();
    while (after.status === 429 && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 2000));
      after = await start();
    }
    expect(after.status).not.toBe(429);
  },
  (RATE_LIMITED.retryAfter + 30) * 1000,
);
