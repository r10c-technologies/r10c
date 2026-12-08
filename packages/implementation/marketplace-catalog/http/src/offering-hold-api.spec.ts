import { dryRun, type EntityApiContext } from '@entifix/business';
import { verifiedContext } from '@entifix/business/verified';
import { makeEntityEnvelope } from '@entifix/core';
import {
  OfferingHold,
  OfferingHoldsTag,
} from '@r10c/business-ts-marketplace-catalog';
import { makeInMemoryPublishedCatalog } from '@r10c/business-ts-marketplace-catalog/testing';
import { Cause, Effect, Exit } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  heldOfferingEndpoints,
  holdNarrowing,
  offeringHoldApi,
} from './offering-hold-api.js';

const links = {
  collection: () => [],
  record: () => [],
} as unknown as EntityApiContext['links'];
const OPERATOR = {
  principal: { userId: 'ada', roles: ['super-admin'] },
  links,
} as unknown as EntityApiContext;

const world = async () => {
  const subject = makeInMemoryPublishedCatalog();
  await Effect.runPromise(
    subject.catalog.apply('catalog.published', {
      offeringId: 'o-1',
      vendorId: 'acme',
      name: 'A mug',
      amount: 1,
      currency: 'GTQ',
      availableHint: true,
      publishedAt: '2026-12-07T10:00:00.000Z',
      specificationId: 's',
      specificationVersion: 1,
      saleUnit: 'UN',
      quantityStep: 1,
      quantityMinimum: 1,
      pricePer: 1,
    }),
  );
  const run = <A, E>(effect: Effect.Effect<A, E, OfferingHoldsTag>) =>
    Effect.runPromiseExit(
      Effect.provideService(effect, OfferingHoldsTag, subject.holds),
    );
  return { subject, run };
};

const narrowingOf = (facts: {
  partyRole?: string;
  organizationId?: string;
}) => {
  const context = verifiedContext({
    entitlements: [],
    roles: [],
    flags: [],
    config: {},
    ...facts,
  });
  const chosen = dryRun(holdNarrowing, context);
  return chosen === undefined
    ? 'nothing'
    : holdNarrowing[chosen.rule]?.variant.impl(context);
};

describe('the offering-hold declaration (ADR 0099)', () => {
  it('is created and read behind its permissions, never edited', () => {
    expect(offeringHoldApi.key).toBe('offering-hold');
    expect(offeringHoldApi.options.verbs).toEqual(['list', 'get', 'create']);
    expect(offeringHoldApi.options.guard).toEqual({ kind: 'permission' });
  });

  it('lets the operator read every hold, a shop its own, and nobody else any', () => {
    expect(narrowingOf({ partyRole: 'operator' })).toBe('unscoped');
    expect(
      narrowingOf({ partyRole: 'vendor', organizationId: 'acme' }),
    ).toEqual({
      operator: 'and',
      values: [{ property: 'vendorId', operator: 'eq', value: 'acme' }],
    });
    expect(narrowingOf({ partyRole: 'buyer' })).toBe('nothing');
  });

  it('holds what the operator names, with the rest the server’s', async () => {
    const { run, subject } = await world();
    const create = offeringHoldApi.options.override.create.handler;
    const body = new OfferingHold('o-1', 'counterfeit');
    body.vendorId = 'someone-else';

    const exit = await run(
      create({ payload: makeEntityEnvelope(OfferingHold, body, []) }, OPERATOR),
    );

    expect(Exit.isSuccess(exit) && exit.value.data).toMatchObject({
      offeringId: 'o-1',
      vendorId: 'acme',
      reason: 'counterfeit',
      heldBy: 'ada',
    });
    expect(await subject.isMarkedHeld('o-1')).toBe(true);
  });

  it('releases a hold through its verb', async () => {
    const { run, subject } = await world();
    const held = await Effect.runPromise(
      subject.holds.hold(
        { offeringId: 'o-1', reason: 'x' },
        { by: 'ada', at: new Date() },
      ),
    );
    const [release] = offeringHoldApi.options.useCases;

    const exit = await run(
      release.handler({ params: { id: String(held.id) } }, OPERATOR),
    );
    const again = await run(
      release.handler({ params: { id: String(held.id) } }, OPERATOR),
    );

    expect(Exit.isSuccess(exit) && exit.value.data).toMatchObject({
      status: 'released',
    });
    expect(Exit.isFailure(again) && Cause.squash(again.cause)).toMatchObject({
      _tag: 'HoldNotInForce',
    });
  });

  it('answers which offerings are held, ids only, to anyone', async () => {
    const { run, subject } = await world();
    await Effect.runPromise(
      subject.holds.hold(
        { offeringId: 'o-1', reason: 'x' },
        { by: 'ada', at: new Date() },
      ),
    );
    const [held] = heldOfferingEndpoints;

    expect(held.descriptor.guard).toEqual({ kind: 'public' });
    const answered = await run(
      held.handler({ query: { ids: 'o-1,o-2,' } } as never),
    );
    const none = await run(held.handler({ query: {} } as never));
    expect(Exit.isSuccess(answered) && answered.value).toEqual({
      ids: ['o-1'],
    });
    expect(Exit.isSuccess(none) && none.value).toEqual({ ids: [] });
  });
});
