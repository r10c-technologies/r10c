import {
  type EntityApiContext,
  IdempotencyKeyTag,
  OrganizationIdTag,
} from '@entifix/business';
import { makeEntityEnvelope } from '@entifix/core';
import {
  Reservation,
  ReservationMaxHoldSecondsTag,
  ReservationTtlSecondsTag,
  StockLedgerTag,
  StockMovement,
} from '@r10c/business-ts-stock-management';
import { makeInMemoryStockLedger } from '@r10c/business-ts-stock-management/testing';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  reservationApi,
  stockCrossingEndpoints,
  stockItemApi,
  stockMovementApi,
} from './stock-api.js';

const context: EntityApiContext = {
  organizationId: 'acme',
  links: {
    record: id => [{ rel: 'self', href: `/api/x/${String(id)}` }],
    collection: () => [{ rel: 'list', href: '/api/x' }],
  },
};

/** One shelf per case, the hold's lifetime fixed. */
const world = () => {
  const ledger = makeInMemoryStockLedger();
  const layer = Layer.mergeAll(
    Layer.succeed(StockLedgerTag, ledger),
    Layer.succeed(ReservationTtlSecondsTag, 900),
    Layer.succeed(ReservationMaxHoldSecondsTag, 3600),
    Layer.succeed(OrganizationIdTag, 'acme'),
  );
  const run = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      | StockLedgerTag
      | ReservationTtlSecondsTag
      | ReservationMaxHoldSecondsTag
      | OrganizationIdTag
    >,
  ) => Effect.runPromise(Effect.provide(effect, layer));
  const refusal = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      | StockLedgerTag
      | ReservationTtlSecondsTag
      | ReservationMaxHoldSecondsTag
      | OrganizationIdTag
    >,
  ) => Effect.runPromise(Effect.flip(Effect.provide(effect, layer)));
  return { run, refusal };
};

/** Sold one by one: every record a body carries states its unit (ADR 0082 §4). */
const inPieces = <T extends object>(record: T) =>
  Object.assign(record, { unit: 'UN' as const });

const receipt = (quantity: number) =>
  makeEntityEnvelope(
    StockMovement,
    inPieces(new StockMovement('o-1', quantity, 'receipt')),
  );
/** A flow step's body: the record's members, flat — an envelope's `data`. */
const flatOf = (...args: Parameters<typeof makeEntityEnvelope>) =>
  (makeEntityEnvelope(...args) as unknown as { data: Record<string, unknown> })
    .data;

const hold = (quantity: number) =>
  flatOf(Reservation, inPieces(new Reservation('o-1', quantity)));

const record = stockMovementApi.options.override.create.handler;
const take = reservationApi.options.override.create.handler;
const [release, conversion, resizeHold, unresizeHold, restoration] =
  stockCrossingEndpoints;

describe('the stock declarations', () => {
  it('resizes a live hold by the reference its checkout named, refuses one held under none, and gives the old size back', async () => {
    const { run, refusal } = world();
    await run(record({ payload: receipt(6) }, context));
    await run(take({ payload: { ...hold(4), reference: 'g-1:o-1' } }, context));
    const params = { reference: 'g-1:o-1' };

    const resized = await run(
      resizeHold.handler({ params, payload: { from: 4, to: 5 } }),
    );
    const short = await refusal(
      resizeHold.handler({ params, payload: { from: 5, to: 7 } }),
    );
    const restored = await run(unresizeHold.handler({ params }));
    const gone = await refusal(
      resizeHold.handler({
        params: { reference: 'nobody' },
        payload: { from: 1, to: 2 },
      }),
    );

    expect(resized).toEqual({ reference: 'g-1:o-1', outcome: 'resized' });
    expect(short).toMatchObject({ code: 'insufficientStock' });
    expect(restored).toEqual({ reference: 'g-1:o-1', outcome: 'restored' });
    expect(gone).toMatchObject({ code: 'reservationNotHeld' });
    expect(resizeHold.descriptor.guard).toMatchObject({
      permission: 'stock-management:reservation:resize',
    });
  });

  it('read every entity in the caller’s organization, and take holds by crossing', () => {
    expect(stockItemApi.options).toEqual({
      verbs: ['list', 'get'],
      guard: { kind: 'organization' },
    });
    expect(reservationApi.options.guard).toEqual({
      read: { kind: 'organization' },
      write: { kind: 'crossing', organization: true },
    });
    expect(reservationApi.options.override.create.idempotent).toBe('unit');
  });

  it('records a movement, linked back to its item, and refuses an inconsistent one', async () => {
    const { run, refusal } = world();

    const recorded = await run(record({ payload: receipt(5) }, context));
    const inconsistent = await refusal(
      record({ payload: receipt(-5) }, context),
    );

    expect(recorded).toMatchObject({
      meta: {
        links: expect.arrayContaining([
          expect.objectContaining({ rel: 'stock-item' }),
        ]),
      },
    });
    expect(inconsistent).toMatchObject({ code: 'inconsistentMovement' });
  });

  it('takes a hold, answers a repeated key with it, and refuses what is not free', async () => {
    const { run, refusal } = world();
    await run(record({ payload: receipt(3) }, context));

    const keyed = (effect: ReturnType<typeof take>) =>
      Effect.provideService(effect, IdempotencyKeyTag, 'cmd-1');
    const held = await run(keyed(take({ payload: hold(2) }, context)));
    const again = await run(keyed(take({ payload: hold(2) }, context)));
    const short = await refusal(take({ payload: hold(2) }, context));
    const zero = await refusal(take({ payload: hold(0) }, context));

    expect(again).toEqual(held);
    expect(short).toMatchObject({
      _tag: 'InsufficientStock',
      category: 'conflict',
      requested: 2,
      available: 1,
    });
    expect(zero).toMatchObject({ code: 'invalidBody', category: 'invalid' });
  });

  it('holds for as long as the step states, and refuses longer than the bound', async () => {
    const { run, refusal } = world();
    await run(record({ payload: receipt(3) }, context));
    const before = Date.now();

    const held = (await run(
      take({ payload: { ...hold(1), holdSeconds: 3600 } }, context),
    )) as unknown as { data: { expiresAt: string } };
    const long = await refusal(
      take({ payload: { ...hold(1), holdSeconds: 3601 } }, context),
    );

    expect(Date.parse(held.data.expiresAt)).toBeGreaterThanOrEqual(
      before + 3_600_000 - 1000,
    );
    expect(long).toMatchObject({ code: 'invalidBody' });
  });
});

describe('the crossing endpoints', () => {
  it('end a hold, and answer an ended one not-held rather than an error', async () => {
    const { run } = world();
    await run(record({ payload: receipt(4) }, context));
    const held = (await run(
      take({ payload: hold(2) }, context),
    )) as unknown as {
      data: { id: string };
    };

    const released = await run(
      release.handler({ params: { id: held.data.id } }),
    );
    const again = await run(release.handler({ params: { id: held.data.id } }));
    const converted = await run(
      conversion.handler({ params: { id: 'nobody' } }),
    );

    expect(released).toEqual({
      id: held.data.id,
      status: 'released',
      outcome: 'transitioned',
    });
    expect(again.outcome).toBe('not-held');
    expect(converted).toEqual({
      id: 'nobody',
      status: 'converted',
      outcome: 'not-held',
    });
  });

  it('put an order’s goods back by its cause, once per key', async () => {
    const { run, refusal } = world();
    const envelope = (
      quantity: number,
      cause?: string,
      orderId: string | null = 'order-1',
    ) => {
      const payload = flatOf(
        StockMovement,
        inPieces(new StockMovement('o-1', quantity)),
      );
      if (cause !== undefined) payload['cause'] = cause;
      if (orderId !== null) payload['orderId'] = orderId;
      return payload;
    };
    const restore = (
      quantity: number,
      cause = 'cancellation',
      key = 'cmd-restore',
    ) =>
      Effect.provideService(
        restoration.handler({ payload: envelope(quantity, cause) }),
        IdempotencyKeyTag,
        key,
      );

    const restored = await run(restore(2));
    const again = await run(restore(2));
    const returned = await run(restore(1, 'return', 'cmd-return'));
    const negative = await refusal(
      restoration.handler({ payload: envelope(-2, 'cancellation') }),
    );
    const causeless = await refusal(
      restoration.handler({ payload: envelope(2) }),
    );
    const unknownCause = await refusal(
      restoration.handler({ payload: envelope(2, 'gift') }),
    );
    const orderless = await refusal(
      restoration.handler({
        payload: envelope(2, 'cancellation', null),
      }),
    );

    expect(restored).toMatchObject({
      data: { reason: 'cancellation', quantity: 2 },
      meta: {
        links: expect.arrayContaining([
          expect.objectContaining({ rel: 'stock-item' }),
        ]),
      },
    });
    expect(again).toEqual(restored);
    expect(returned).toMatchObject({ data: { reason: 'return', quantity: 1 } });
    expect(negative).toMatchObject({ code: 'inconsistentMovement' });
    expect(causeless).toMatchObject({ code: 'invalidBody' });
    expect(unknownCause).toMatchObject({ code: 'invalidBody' });
    expect(orderless).toMatchObject({ code: 'invalidBody' });
  });
});
