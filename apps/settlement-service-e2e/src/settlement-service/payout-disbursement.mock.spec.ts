import { randomUUID } from 'node:crypto';

import { defineServiceE2e } from '@entifix/testing-e2e/service';

import {
  SEEDED_CARRIED_PAYOUT_ID,
  SEEDED_PAYOUT_ID,
  SEEDED_RUN_ID,
  startMockService,
} from '../support/mock-service';
import { bearerFor, operatorBearerFor } from '../support/tokens';

/**
 * `POST /api/vendor-payout/:id/disburse` — the operator's record of the
 * transfer that paid a payout (ADR 0058 §9). One conditional write on
 * `pending`: a second recording is refused, a carried claw-back is never
 * disbursed, and a vendor cannot record their own payout as paid.
 */
const service = defineServiceE2e({
  liveUrlEnvVar: 'SETTLEMENT_SERVICE_URL',
  startMock: startMockService,
  authorization: () => bearerFor(['admin']),
});

const keyed = (authorization: string, key = randomUUID()) => ({
  headers: { Authorization: authorization, 'Idempotency-Key': `"${key}"` },
});

const disburse = async (
  id: string,
  authorization: string,
  key?: ReturnType<typeof randomUUID>,
) =>
  service.client.post(
    `/api/vendor-payout/${id}/disburse`,
    { transferReference: 'TRF-0042' },
    keyed(authorization, key),
  );

describe('recording a payout’s transfer', () => {
  it('refuses a vendor, who would be writing their own receipt', async () => {
    const res = await disburse(SEEDED_PAYOUT_ID, await bearerFor(['admin']));

    expect(res.status).toBe(403);
  });

  it('never disburses a carried claw-back', async () => {
    const res = await disburse(
      SEEDED_CARRIED_PAYOUT_ID,
      await operatorBearerFor(['super-admin']),
    );

    expect(res.status).toBe(409);
    expect(res.data).toMatchObject({ code: 'payoutNotPending' });
  });

  it('records it once, answers a retry the same, and refuses a second recording', async () => {
    const operator = await operatorBearerFor(['super-admin']);
    const key = randomUUID();

    const first = await disburse(SEEDED_PAYOUT_ID, operator, key);
    const retried = await disburse(SEEDED_PAYOUT_ID, operator, key);
    const second = await disburse(SEEDED_PAYOUT_ID, operator);
    const payout = await service.client.get(
      `/api/vendor-payout/${SEEDED_PAYOUT_ID}`,
      { headers: { Authorization: operator } },
    );
    const run = await service.client.get(
      `/api/settlement-run/${SEEDED_RUN_ID}`,
      {
        headers: { Authorization: operator },
      },
    );

    expect(first.status).toBe(200);
    // The other vendor's payout in the run is still owed.
    expect(first.data).toMatchObject({ data: { runPaid: false } });
    expect(retried.data).toEqual(first.data);
    expect(second.status).toBe(409);
    expect(payout.data).toMatchObject({
      data: { status: 'disbursed', transferReference: 'TRF-0042' },
    });
    expect(run.data).toMatchObject({ data: { status: 'calculated' } });
  });

  it('refuses a transfer with no reference', async () => {
    const res = await service.client.post(
      `/api/vendor-payout/vendor-payout-2/disburse`,
      { transferReference: '  ' },
      keyed(await operatorBearerFor(['super-admin'])),
    );

    expect(res.status).toBe(400);
  });
});
