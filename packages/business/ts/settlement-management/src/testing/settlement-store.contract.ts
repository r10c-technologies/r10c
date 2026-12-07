import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { Agreement } from '../entities/agreement';
import type {
  PayoutDisbursement,
  SaleHalf,
  SaleJoin,
  SettlementLedger,
  SettlementRunStore,
} from '../ports/settlement-ports';
import { SettlementLedgerTag } from '../ports/settlement-ports';
import { vendorBalance } from '../use-cases/vendor-balance';

/** One commission line as the contract reads it back. */
export interface LedgerView {
  readonly orderId: string;
  readonly vendorId: string;
  readonly kind: string;
  readonly saleAmount: number;
  readonly commissionAmount: number;
  readonly collectedBy: string;
}

/** One payout as the contract reads it back. */
export interface PayoutView {
  readonly id: string;
  readonly runId: string;
  readonly vendorId: string;
  readonly amount: number;
  readonly currency: string;
  readonly status: string;
  readonly nettedIntoRunId?: string;
  readonly transferReference?: string;
}

/**
 * The three ports one settlement store serves, over one ledger — and, for the
 * contract alone, reads of the ledger lines the folds wrote and of the payouts
 * the runs wrote.
 */
export interface SettlementPorts {
  readonly join: SaleJoin;
  readonly runs: SettlementRunStore;
  readonly ledger: SettlementLedger;
  readonly disbursement: PayoutDisbursement;
  /** Each run's status, by id. */
  readonly runStatuses: () => Effect.Effect<Readonly<Record<string, string>>>;
  readonly entries: () => Effect.Effect<readonly LedgerView[]>;
  readonly payouts: () => Effect.Effect<readonly PayoutView[]>;
}

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

const anAgreement = (vendorId: string, basisPoints: number, from: string) =>
  Object.assign(new Agreement(vendorId, basisPoints), {
    id: `${vendorId}-${from}`,
    effectiveFrom: new Date(from),
  });

/** The agreements every subject is made with. */
export const CONTRACT_AGREEMENTS: readonly Agreement[] = [
  anAgreement('v-1', 1000, '2026-01-01T00:00:00.000Z'),
  anAgreement('v-1', 1200, '2026-06-01T00:00:00.000Z'),
  anAgreement('v-2', 500, '2026-01-01T00:00:00.000Z'),
];

/** One vendor's order, priced: since ADR 0069 an order has one vendor. */
const saleOf = (
  vendorId: string,
  saleAmount: number,
  cut: number,
  paymentMethod = 'card',
  channelType?: string,
): SaleHalf => ({
  commissions: [
    { vendorId, saleAmount, commissionAmount: cut, currency: 'GTQ' },
  ],
  unpriced: [],
  paymentMethod,
  ...(channelType === undefined ? {} : { channelType }),
});
const sale = saleOf('v-1', 100, 12);
const paidFor = (captured: number): SaleHalf => ({
  decidedAt: '2026-03-01T10:00:00.000Z',
  captured,
});
const paid = paidFor(100);
const cancelled: SaleHalf = { cancelledAt: '2026-03-01T11:00:00.000Z' };
const refundOf = (refunded: number): SaleHalf => ({
  refundedAt: '2026-03-01T11:05:00.000Z',
  refunded,
});
const refunded = refundOf(100);
const returnOf = (returnId: string, returned: number): SaleHalf => ({
  returnId,
  returnedAt: '2026-03-05T10:00:00.000Z',
  returned,
});

/**
 * What every settlement store must guarantee to the fold and the run, through
 * {@link SaleJoin} and {@link SettlementRunStore} alone:
 * - a sale is folded once, when its placement and its payment have both
 *   arrived, in either order;
 * - it is reversed once, when its cancellation and its refund have both
 *   arrived after it — or in the same write, if they came first;
 * - an event is folded once;
 * - a run claims every unsettled line once.
 *
 * `make` returns a fresh store holding {@link CONTRACT_AGREEMENTS}.
 *
 * Deliberately not asserted: two folds racing on one join record. That is the
 * conditional upsert against a real server (ADR 0063).
 */
export const describeSettlementStoreContract = (
  name: string,
  make: () => SettlementPorts | Promise<SettlementPorts>,
) => {
  describe(`${name} honours the settlement store contract`, () => {
    let next = 0;
    const contribute = (
      { join }: SettlementPorts,
      orderId: string,
      half: SaleHalf,
      eventId = `e-${(next += 1)}`,
    ) => run(join.contribute({ consumer: 'contract', eventId }, orderId, half));

    it("reads each vendor's latest agreement, and nobody else's", async () => {
      const { join } = await make();

      const agreements = await run(join.agreementsFor(['v-1', 'v-3']));

      expect(Array.from(agreements.keys())).toEqual(['v-1']);
      expect(agreements.get('v-1')?.commissionBasisPoints).toBe(1200);
    });

    it('folds a sale once both halves arrived, in either order', async () => {
      const ports = await make();

      const placedFirst = await contribute(ports, 'ord-1', sale);
      const thenPaid = await contribute(ports, 'ord-1', paid);
      const paidFirst = await contribute(ports, 'ord-2', paid);
      const thenPlaced = await contribute(ports, 'ord-2', sale);

      expect(placedFirst).toEqual({ kind: 'waiting' });
      expect(thenPaid).toEqual({ kind: 'written', folded: 1, reversed: 0 });
      expect(paidFirst).toEqual({ kind: 'waiting' });
      expect(thenPlaced).toEqual({ kind: 'written', folded: 1, reversed: 0 });
    });

    it('folds an event once, and a sale once however many events repeat it', async () => {
      const ports = await make();
      await contribute(ports, 'ord-1', sale, 'placed-1');

      const first = await contribute(ports, 'ord-1', paid, 'paid-1');
      const redelivered = await contribute(ports, 'ord-1', paid, 'paid-1');
      const another = await contribute(ports, 'ord-1', paid, 'paid-2');

      expect(first.kind).toBe('written');
      expect(redelivered).toEqual({ kind: 'duplicate' });
      expect(another).toEqual({ kind: 'waiting' });
    });

    it('reverses a folded sale once its cancellation and refund both arrived', async () => {
      const ports = await make();
      await contribute(ports, 'ord-1', sale);
      await contribute(ports, 'ord-1', paid);

      const cancelledOnly = await contribute(ports, 'ord-1', cancelled);
      const reversed = await contribute(ports, 'ord-1', refunded);
      const again = await contribute(ports, 'ord-1', refunded);

      expect(cancelledOnly).toEqual({ kind: 'waiting' });
      expect(reversed).toEqual({ kind: 'written', folded: 0, reversed: 1 });
      expect(again).toEqual({ kind: 'waiting' });
    });

    it('writes a sale and its mirror together when the reversal arrived first', async () => {
      const ports = await make();
      await contribute(ports, 'ord-1', cancelled);
      await contribute(ports, 'ord-1', refunded);
      await contribute(ports, 'ord-1', paid);

      const placed = await contribute(ports, 'ord-1', sale);

      expect(placed).toEqual({ kind: 'written', folded: 1, reversed: 1 });
    });

    it('settles every unsettled line once, and is idle with nothing to settle', async () => {
      const ports = await make();

      const empty = await run(ports.runs.settleOnce());
      await contribute(ports, 'ord-1', sale);
      await contribute(ports, 'ord-1', paid);
      await contribute(ports, 'ord-2', saleOf('v-2', 50, 3));
      await contribute(ports, 'ord-2', paidFor(50));
      const settled = await run(ports.runs.settleOnce());
      const afterwards = await run(ports.runs.settleOnce());

      expect(empty).toEqual({ kind: 'idle' });
      expect(settled).toMatchObject({
        kind: 'calculated',
        payouts: 2,
        entries: 2,
        periodStart: '2026-03-01T10:00:00.000Z',
      });
      expect(afterwards).toEqual({ kind: 'idle' });
    });

    it('settles a reversal written after a run in the next run', async () => {
      const ports = await make();
      await contribute(ports, 'ord-1', sale);
      await contribute(ports, 'ord-1', paid);
      await run(ports.runs.settleOnce());
      await contribute(ports, 'ord-1', cancelled);
      await contribute(ports, 'ord-1', refunded);

      expect(await run(ports.runs.settleOnce())).toMatchObject({
        kind: 'calculated',
        payouts: 1,
        entries: 1,
        periodStart: '2026-03-01T11:05:00.000Z',
      });
    });

    it('folds one capture for a two-vendor group into two joins, each at its own cut', async () => {
      const ports = await make();
      await contribute(ports, 'ord-a', saleOf('v-1', 100, 12));
      await contribute(ports, 'ord-b', saleOf('v-2', 50, 3));

      // One capture, two allocations: the fold contributes each order apart.
      await contribute(ports, 'ord-a', paidFor(100), 'cap-1#ord-a');
      await contribute(ports, 'ord-b', paidFor(50), 'cap-1#ord-b');

      expect(
        (await run(ports.entries())).map(line => [
          line.orderId,
          line.vendorId,
          line.commissionAmount,
        ]),
      ).toEqual([
        ['ord-a', 'v-1', 12],
        ['ord-b', 'v-2', 3],
      ]);
    });

    it('reverses each return of a sale once, and three thirds to exactly the sale', async () => {
      const ports = await make();
      await contribute(ports, 'ord-1', sale);
      await contribute(ports, 'ord-1', paid);

      const first = await contribute(
        ports,
        'ord-1',
        returnOf('r-1', 33),
        'ret-1',
      );
      const again = await contribute(
        ports,
        'ord-1',
        returnOf('r-1', 33),
        'ret-1b',
      );
      const replay = await contribute(
        ports,
        'ord-1',
        returnOf('r-2', 33),
        'ret-1',
      );
      await contribute(ports, 'ord-1', returnOf('r-2', 33), 'ret-2');
      await contribute(ports, 'ord-1', returnOf('r-3', 34), 'ret-3');

      expect(first).toEqual({ kind: 'written', folded: 0, reversed: 1 });
      expect(again).toEqual({ kind: 'waiting' });
      expect(replay).toEqual({ kind: 'duplicate' });
      const reversals = (await run(ports.entries())).filter(
        line => line.orderId === 'ord-1' && line.kind === 'reversal',
      );
      expect(reversals.map(line => line.saleAmount)).toEqual([-33, -33, -34]);
      expect(
        reversals.reduce((sum, line) => sum + line.commissionAmount, 0),
      ).toBe(-12);
    });

    it('reverses nothing for the return of a sale nobody priced', async () => {
      const ports = await make();
      await contribute(ports, 'ord-1', {
        commissions: [],
        unpriced: ['v-9'],
        paymentMethod: 'card',
      });
      await contribute(ports, 'ord-1', paid);

      expect(await contribute(ports, 'ord-1', returnOf('r-1', 10))).toEqual({
        kind: 'waiting',
      });
      expect(await run(ports.entries())).toEqual([]);
    });

    it('reverses a return that arrived before its sale, once the sale is folded', async () => {
      const ports = await make();
      await contribute(ports, 'ord-1', sale);

      const early = await contribute(ports, 'ord-1', returnOf('r-1', 50));
      const settled = await contribute(ports, 'ord-1', paid);

      expect(early).toEqual({ kind: 'waiting' });
      expect(settled).toEqual({ kind: 'written', folded: 1, reversed: 1 });
      expect(
        (await run(ports.entries())).filter(line => line.kind === 'reversal'),
      ).toMatchObject([{ saleAmount: -50, commissionAmount: -6 }]);
    });

    it('mirrors half the sale for a refund of half the capture', async () => {
      const ports = await make();
      await contribute(ports, 'ord-1', sale);
      await contribute(ports, 'ord-1', paid);
      await contribute(ports, 'ord-1', cancelled);
      await contribute(ports, 'ord-1', refundOf(50));

      const reversal = (await run(ports.entries())).find(
        line => line.kind === 'reversal',
      );

      expect(reversal).toMatchObject({ saleAmount: -50, commissionAmount: -6 });
    });

    /**
     * #781: a sale on the vendor's own counter is in the vendor's till, whatever
     * the tender — the payout debits the cut and never pays the gross back.
     * Decided by the placement, which arrives here after the capture.
     */
    it('flags a counter sale as held by the vendor, whatever its tender', async () => {
      const ports = await make();
      await contribute(ports, 'ord-1', paid);
      await contribute(
        ports,
        'ord-1',
        saleOf('v-1', 100, 0, 'cash', 'counter'),
      );
      await contribute(ports, 'ord-2', saleOf('v-1', 50, 6, 'card', 'counter'));
      await contribute(ports, 'ord-2', paidFor(50));
      await contribute(
        ports,
        'ord-3',
        saleOf('v-1', 200, 24, 'card', 'storefront'),
      );
      await contribute(ports, 'ord-3', paidFor(200));

      const entries = await run(ports.entries());
      expect(entries.map(entry => [entry.orderId, entry.collectedBy])).toEqual(
        expect.arrayContaining([
          ['ord-1', 'vendor'],
          ['ord-2', 'vendor'],
          ['ord-3', 'platform'],
        ]),
      );
      await run(ports.runs.settleOnce());
      // -0 and -6 for the counter cuts, +(200-24) for the storefront card sale.
      expect((await run(ports.payouts())).at(-1)).toMatchObject({
        vendorId: 'v-1',
        amount: 170,
        currency: 'GTQ',
        status: 'pending',
      });
    });

    it('flags a cash-on-delivery collection as held by the vendor', async () => {
      const ports = await make();
      await contribute(ports, 'ord-1', saleOf('v-1', 100, 12, 'cod'));
      await contribute(ports, 'ord-1', paidFor(100));

      expect(await run(ports.entries())).toEqual([
        expect.objectContaining({ kind: 'sale', collectedBy: 'vendor' }),
      ]);
    });

    /**
     * #562: a vendor's balance is what the next run will pay them — the same
     * fold over the same lines, so the two cannot disagree. Asserted over a
     * sale, a reversal of an earlier settled sale, and a cash-on-delivery line
     * the vendor already holds.
     */
    it('balances a vendor at exactly the payout the next run writes', async () => {
      const ports = await make();
      const balanceOf = (vendorId: string) =>
        run(
          vendorBalance({ partyRole: 'vendor', organizationId: vendorId }).pipe(
            Effect.provideService(SettlementLedgerTag, ports.ledger),
          ),
        );
      await contribute(ports, 'ord-1', sale);
      await contribute(ports, 'ord-1', paid);
      await run(ports.runs.settleOnce());
      // After that run: ord-1 reversed, a new card sale, a COD collection.
      await contribute(ports, 'ord-1', cancelled);
      await contribute(ports, 'ord-1', refunded);
      await contribute(ports, 'ord-2', saleOf('v-1', 200, 24));
      await contribute(ports, 'ord-2', paidFor(200));
      await contribute(ports, 'ord-3', saleOf('v-1', 100, 12, 'cod'));
      await contribute(ports, 'ord-3', paidFor(100));

      const balance = await balanceOf('v-1');
      await run(ports.runs.settleOnce());
      const paidOut = (await run(ports.payouts())).at(-1);

      // -(100-12) for the reversal, +(200-24) for the sale, -12 for the COD cut.
      expect(balance).toEqual({
        amount: 76,
        currency: 'GTQ',
        unsettledEntries: 3,
      });
      expect(paidOut).toMatchObject({
        vendorId: 'v-1',
        amount: 76,
        currency: 'GTQ',
      });
      expect(await balanceOf('v-1')).toEqual({
        amount: 0,
        unsettledEntries: 0,
      });
    });

    it('balances nobody but the vendor asking', async () => {
      const ports = await make();
      await contribute(ports, 'ord-1', sale);
      await contribute(ports, 'ord-1', paid);
      const balanceAs = (reader: {
        partyRole?: string;
        organizationId?: string;
      }) =>
        run(
          vendorBalance(reader).pipe(
            Effect.provideService(SettlementLedgerTag, ports.ledger),
          ),
        );

      expect(
        await balanceAs({ partyRole: 'vendor', organizationId: 'v-2' }),
      ).toEqual({
        amount: 0,
        unsettledEntries: 0,
      });
      for (const reader of [
        { partyRole: 'operator', organizationId: 'v-1' },
        { partyRole: 'vendor' },
        { partyRole: 'buyer', organizationId: 'v-1' },
      ]) {
        expect(await balanceAs(reader)).toEqual({
          amount: 0,
          unsettledEntries: 0,
        });
      }
    });

    it('voids a cash-on-delivery order cancelled before its cash was collected', async () => {
      const ports = await make();
      await contribute(ports, 'ord-1', saleOf('v-1', 100, 12, 'cod'));

      const voided = await contribute(ports, 'ord-1', cancelled);
      const late = await contribute(ports, 'ord-1', paidFor(100));
      // A card order cancelled before its capture arrived only waits.
      await contribute(ports, 'ord-2', sale);
      const waiting = await contribute(ports, 'ord-2', cancelled);

      expect(voided).toEqual({ kind: 'voided' });
      expect(late).toEqual({ kind: 'voided' });
      expect(waiting).toEqual({ kind: 'waiting' });
      expect(await run(ports.entries())).toEqual([]);
    });

    it('carries a claw-back, balances it, and nets it into the next run (ADR 0058 §9)', async () => {
      const ports = await make();
      const balanceOf = (vendorId: string) =>
        run(
          vendorBalance({ partyRole: 'vendor', organizationId: vendorId }).pipe(
            Effect.provideService(SettlementLedgerTag, ports.ledger),
          ),
        );
      await contribute(ports, 'ord-1', sale);
      await contribute(ports, 'ord-1', paid);
      await run(ports.runs.settleOnce());
      await contribute(ports, 'ord-1', cancelled);
      await contribute(ports, 'ord-1', refunded);
      await run(ports.runs.settleOnce());
      const [owed, carried] = await run(ports.payouts());

      expect(owed).toMatchObject({ amount: 88, status: 'pending' });
      expect(carried).toMatchObject({ amount: -88, status: 'carried' });
      // Nothing in that run is owed, so it is paid as it is written.
      expect((await run(ports.runStatuses()))[String(carried?.runId)]).toBe(
        'paid',
      );
      // Nothing unsettled: no run pays this vendor until they sell again, so
      // the debt waits, carried, and the balance predicts nothing.
      expect(await balanceOf('v-1')).toEqual({
        amount: 0,
        unsettledEntries: 0,
      });

      await contribute(ports, 'ord-2', saleOf('v-1', 200, 24));
      await contribute(ports, 'ord-2', paidFor(200));
      expect(await balanceOf('v-1')).toMatchObject({ amount: 88 });
      const third = await run(ports.runs.settleOnce());
      const [, netted, paidNext] = await run(ports.payouts());

      expect(paidNext).toMatchObject({ amount: 88, status: 'pending' });
      expect(netted).toMatchObject({
        status: 'netted',
        nettedIntoRunId: (third as { runId: string }).runId,
      });
      expect(await balanceOf('v-1')).toEqual({
        amount: 0,
        unsettledEntries: 0,
      });
    });

    it('disburses an owed payout once, and pays the run when nothing in it is owed', async () => {
      const ports = await make();
      await contribute(ports, 'ord-1', sale);
      await contribute(ports, 'ord-1', paid);
      await contribute(ports, 'ord-2', saleOf('v-2', 50, 3));
      await contribute(ports, 'ord-2', paidFor(50));
      const settled = (await run(ports.runs.settleOnce())) as {
        runId: string;
      };
      const [first, second] = await run(ports.payouts());
      const disburse = (id: string) =>
        Effect.runPromise(
          Effect.result(
            ports.disbursement.disburse(id, {
              transferReference: `TRF-${id}`,
              at: new Date('2026-03-02T10:00:00.000Z'),
            }),
          ),
        );

      const one = await disburse(String(first?.id));
      const again = await disburse(String(first?.id));
      const unknown = await disburse('nobody');
      const statusesBetween = await run(ports.runStatuses());
      const two = await disburse(String(second?.id));

      expect(one).toMatchObject({ success: { runPaid: false } });
      expect(again).toMatchObject({ failure: { _tag: 'PayoutNotPending' } });
      expect(unknown).toMatchObject({ failure: { _tag: 'NotFound' } });
      expect(statusesBetween[settled.runId]).toBe('calculated');
      expect(two).toMatchObject({ success: { runPaid: true } });
      expect((await run(ports.runStatuses()))[settled.runId]).toBe('paid');
      expect((await run(ports.payouts()))[0]).toMatchObject({
        status: 'disbursed',
        transferReference: `TRF-${String(first?.id)}`,
      });
    });

    it('never disburses a carried payout', async () => {
      const ports = await make();
      await contribute(ports, 'ord-1', saleOf('v-1', 100, 12, 'cod'));
      await contribute(ports, 'ord-1', paidFor(100));
      await run(ports.runs.settleOnce());
      const [carried] = await run(ports.payouts());

      expect(carried).toMatchObject({ amount: -12, status: 'carried' });
      expect(
        await Effect.runPromise(
          Effect.result(
            ports.disbursement.disburse(String(carried?.id), {
              transferReference: 'TRF-1',
              at: new Date(),
            }),
          ),
        ),
      ).toMatchObject({ failure: { _tag: 'PayoutNotPending' } });
    });
  });
};
