import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import type {
  CrossingOpening,
  CrossingStoreTag,
} from '../repository/crossing-store';

/** A crossing store, as the composition provides it. */
type CrossingStore = CrossingStoreTag['Service'];

/** The shops a crossing store reads its standing from. */
export interface CrossingShops {
  readonly shops: ReadonlyArray<{
    readonly id: string;
    /** `suspended` and `archived` are closed (ADR 0097); the rest are open. */
    readonly status: string;
    readonly domains: readonly string[];
  }>;
}

const MINUTE = 60_000;
const AT = new Date('2026-12-07T12:00:00.000Z');

/** A crossing into `organizationId`, `minutes` long from {@link AT}. */
export const crossingOpening = (
  id: string,
  organizationId = 'org-open',
  minutes = 30,
): CrossingOpening => ({
  id,
  operatorUserId: 'u-ada',
  operatorName: 'Ada Lovelace',
  organizationId,
  reason: 'help with an import',
  mode: 'read',
  startedAt: AT,
  endsAt: new Date(AT.getTime() + minutes * MINUTE),
  fromSessionId: `s-from-${id}`,
});

const SHOPS: CrossingShops = {
  shops: [
    { id: 'org-open', status: 'active', domains: ['catalog', 'stock'] },
    { id: 'org-suspended', status: 'suspended', domains: ['catalog'] },
  ],
};

/**
 * What every crossing store must guarantee (ADR 0012):
 * - a shop's standing — open or not, and its modules — and `NotFound` for
 *   none;
 * - a recorded crossing is live until its end, or until it is ended;
 * - every end is conditional on `open`: the first ender wins and answers the
 *   session it held, a second answers nothing;
 * - a suspension ends every open crossing into its shop and only those;
 * - the sweep closes exactly the crossings past their end;
 * - a crossing into a shop that closed is no longer live.
 *
 * `make(shops)` returns a store reading `shops`; `close(store, id)` suspends
 * one, as party-management's lifecycle would.
 */
export const describeCrossingStoreContract = (
  name: string,
  make: (shops: CrossingShops) => Promise<CrossingStore>,
  close: (organizationId: string) => Promise<void>,
) =>
  describe(`${name} — CrossingStore contract`, () => {
    const run = <A, E>(effect: Effect.Effect<A, E>) =>
      Effect.runPromise(effect);

    it('answers a shop’s standing, and NotFound for none', async () => {
      const store = await make(SHOPS);

      expect(await run(store.standing('org-open'))).toEqual({
        open: true,
        entitlements: ['catalog', 'stock'],
      });
      expect((await run(store.standing('org-suspended'))).open).toBe(false);
      const missing = await Effect.runPromise(
        Effect.flip(store.standing('org-none')),
      );
      expect(missing._tag).toBe('NotFound');
    });

    it('keeps a recorded crossing live until its end, and names its session', async () => {
      const store = await make(SHOPS);
      await run(store.record(crossingOpening('c-1')));
      await run(store.attach('c-1', 's-1'));

      expect(await run(store.isLive('c-1', AT))).toBe(true);
      expect(
        await run(store.isLive('c-1', new Date(AT.getTime() + 31 * MINUTE))),
      ).toBe(false);
      expect(await run(store.isLive('c-unknown', AT))).toBe(false);
      // Naming a session for a crossing never recorded writes nothing.
      await run(store.attach('c-unknown', 's-9'));
      expect(await run(store.isLive('c-unknown', AT))).toBe(false);
    });

    it('records one crossing per operator session, refusing a second', async () => {
      const store = await make(SHOPS);
      await run(store.record(crossingOpening('c-1')));

      const second = await Effect.runPromise(
        Effect.flip(
          store.record({
            ...crossingOpening('c-2'),
            fromSessionId: 's-from-c-1',
          }),
        ),
      );

      expect(second._tag).toBe('CrossingAlreadyOpen');
      expect(await run(store.isLive('c-2', AT))).toBe(false);
    });

    it('ends a crossing once: the first ender gets its session, a second nothing', async () => {
      const store = await make(SHOPS);
      await run(store.record(crossingOpening('c-1')));
      await run(store.attach('c-1', 's-1'));

      const [first, second] = await Promise.all([
        run(store.end('c-1', 'operator', AT)),
        run(store.end('c-1', 'expiry', AT)),
      ]);

      expect([first, second].filter(ended => ended !== undefined)).toEqual([
        { id: 'c-1', sessionId: 's-1' },
      ]);
      expect(await run(store.isLive('c-1', AT))).toBe(false);
      expect(await run(store.end('c-unknown', 'operator', AT))).toBeUndefined();
    });

    it('ends every open crossing into one shop, and none elsewhere', async () => {
      const store = await make({
        shops: [
          ...SHOPS.shops,
          { id: 'org-other', status: 'active', domains: ['catalog'] },
        ],
      });
      await run(store.record(crossingOpening('c-1')));
      await run(store.attach('c-1', 's-1'));
      await run(store.record(crossingOpening('c-2')));
      await run(store.record(crossingOpening('c-3', 'org-other')));
      await run(store.end('c-2', 'operator', AT));

      const ended = await run(store.endInto('org-open', 'suspension', AT));

      expect(ended).toEqual([{ id: 'c-1', sessionId: 's-1' }]);
      expect(await run(store.isLive('c-3', AT))).toBe(true);
    });

    it('closes exactly the crossings past their end', async () => {
      const store = await make(SHOPS);
      await run(store.record(crossingOpening('c-short', 'org-open', 5)));
      await run(store.record(crossingOpening('c-long', 'org-open', 50)));

      const closed = await run(
        store.expireDue(new Date(AT.getTime() + 10 * MINUTE)),
      );

      expect(closed).toBe(1);
      expect(await run(store.isLive('c-long', AT))).toBe(true);
      expect(await run(store.end('c-short', 'operator', AT))).toBeUndefined();
    });

    it('holds no crossing into a shop it does not know', async () => {
      const store = await make(SHOPS);
      await run(store.record(crossingOpening('c-1', 'org-gone')));

      expect(await run(store.isLive('c-1', AT))).toBe(false);
    });

    it('holds a crossing no longer once its shop closed', async () => {
      const store = await make(SHOPS);
      await run(store.record(crossingOpening('c-1')));
      await close('org-open');

      expect(await run(store.isLive('c-1', AT))).toBe(false);
    });
  });
