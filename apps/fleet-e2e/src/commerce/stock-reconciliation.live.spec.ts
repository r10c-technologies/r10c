import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { afterAll, expect, it } from 'vitest';

import {
  closeMongo,
  eventually,
  HARDWARE,
  mongo,
  operatorBearer,
  sellable,
} from '../support/lab';
import { kill, logOf, restart } from '../support/processes';

/**
 * The counters reconciled with their ledger on the real fleet
 * ([ADR 0010](../../../../docs/adr/0010-stock-ledger-reservations-and-concurrency.md)):
 * one item's `onHand` is moved behind the ledger's back, and stock-service
 * logs it as a drift once two passes running find it — and corrects nothing.
 * The pass runs every `stock.reconcileIntervalMs`, so the spec shortens that
 * dial, restarts stock-service from its build to read it, and puts both back.
 */
const CONFIG = 'http://localhost:3190/api/configuration';
const STOCK_PORT = 3108;
const STOCK_ENTRY = 'apps/stock-service/dist/main.js';
const LOG = logOf(STOCK_ENTRY, STOCK_PORT);
const SKEW = 7;

interface Row {
  readonly id: string;
  readonly service: string;
  readonly group_name: string;
  readonly key: string;
  readonly value: string;
  readonly revision?: number;
}

const intervalRow = async (): Promise<Row> => {
  for (let page = 1; ; page += 1) {
    const res = await fetch(`${CONFIG}?page=${String(page)}&pageSize=100`, {
      headers: { authorization: await operatorBearer() },
    });
    expect(res.status).toBe(200);
    const { items } = ((await res.json()) as { data: { items: Row[] } }).data;
    const row = items.find(
      candidate =>
        candidate.service === 'stock-service' &&
        candidate.group_name === 'stock' &&
        candidate.key === 'reconcileIntervalMs',
    );
    if (row !== undefined) return row;
    if (items.length === 0) throw new Error('no reconcileIntervalMs row');
  }
};

const setDial = async (value: string) => {
  const row = await intervalRow();
  const res = await fetch(`${CONFIG}/${row.id}`, {
    method: 'PUT',
    headers: {
      authorization: await operatorBearer(),
      'content-type': 'application/json',
      'idempotency-key': `"${randomUUID()}"`,
    },
    body: JSON.stringify({
      meta: { type: 'entity', entity: 'configuration' },
      data: { ...row, value },
    }),
  });
  expect(res.status, await res.clone().text()).toBe(200);
};

const restartStock = async () => {
  await kill(STOCK_PORT, 'SIGTERM');
  await restart(STOCK_ENTRY, STOCK_PORT);
};

const logged = () => {
  try {
    return readFileSync(LOG, 'utf8');
  } catch {
    return '';
  }
};

let skewed: string | undefined;

afterAll(async () => {
  if (skewed !== undefined) {
    await (
      await mongo(`stock_${HARDWARE.organizationId}`)
    )
      .collection('stock-item')
      .updateOne({ offeringId: skewed }, { $inc: { onHand: -SKEW } });
  }
  await setDial('600000');
  await restartStock();
  await closeMongo();
});

it('logs an item whose counter drifted from its ledger, and leaves it as it found it', async () => {
  const { offeringId } = await sellable(HARDWARE.organizationId);
  await setDial('2000');
  await restartStock();
  const before = logged().length;

  const items = (await mongo(`stock_${HARDWARE.organizationId}`)).collection(
    'stock-item',
  );
  const { onHand } = (await items.findOne({ offeringId })) as unknown as {
    onHand: number;
  };
  await items.updateOne({ offeringId }, { $inc: { onHand: SKEW } });
  skewed = offeringId;

  // One log entry per confirmed drift; the lab's logger prints its fields on
  // the lines after the message, so an entry is read up to the next one.
  const drift = await eventually(
    () =>
      Promise.resolve(
        logged()
          .slice(before)
          .split(/\n(?=\S)/)
          .find(
            entry =>
              entry.includes('stock counter drift') &&
              entry.includes(`'${offeringId}'`),
          ),
      ),
    entry => entry !== undefined,
    { timeoutMs: 30_000, what: `a drift logged for ${offeringId}` },
  );

  expect(drift).toContain(`actualOnHand: ${String(onHand + SKEW)}`);
  expect(drift).toContain(`expectedOnHand: ${String(onHand)}`);
  // Report-only: the counter is still the one the test wrote.
  expect(await items.findOne({ offeringId })).toMatchObject({
    onHand: onHand + SKEW,
  });
});
