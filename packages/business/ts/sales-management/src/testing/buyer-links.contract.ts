import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import type { BuyerLinks } from '../ports/buyer-links';

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);
const refusal = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.flip(effect));

const NOW = new Date('2026-12-03T12:00:00Z');
const LATER = new Date('2026-12-04T12:00:00Z');
const EARLIER = new Date('2026-12-02T12:00:00Z');

/**
 * What every {@link BuyerLinks} must guarantee (ADR 0093 §3), through the
 * port alone: an invitation links once, before it expires, to one buyer; a
 * buyer is one customer per vendor; an unlink from either side ends it; and
 * two vendors never see each other's links.
 */
export const describeBuyerLinksContract = (
  name: string,
  make: () => BuyerLinks | Promise<BuyerLinks>,
) => {
  describe(`${name} honours the BuyerLinks contract`, () => {
    it('links the invited customer to the buyer who redeems it', async () => {
      const links = await make();
      await run(links.invite('org-a', 'c-1', 'd-1', LATER));

      expect(await run(links.redeem('org-a', 'd-1', 'p-1', NOW))).toEqual({
        customerId: 'c-1',
      });
      expect(await run(links.customerOfParty('org-a', 'p-1'))).toBe('c-1');
      expect(await run(links.vendorsOf('p-1'))).toEqual([
        { organizationId: 'org-a', customerId: 'c-1' },
      ]);
    });

    it('answers a redelivered redemption as the first, and refuses a second buyer', async () => {
      const links = await make();
      await run(links.invite('org-a', 'c-1', 'd-1', LATER));
      await run(links.redeem('org-a', 'd-1', 'p-1', NOW));

      expect(await run(links.redeem('org-a', 'd-1', 'p-1', NOW))).toEqual({
        customerId: 'c-1',
      });
      expect(
        (await refusal(links.redeem('org-a', 'd-1', 'p-2', NOW)))._tag,
      ).toBe('BuyerInviteInvalid');
    });

    it('refuses an expired, unknown or other vendor’s invitation', async () => {
      const links = await make();
      await run(links.invite('org-a', 'c-1', 'd-1', EARLIER));
      await run(links.invite('org-b', 'c-9', 'd-9', LATER));

      for (const [org, digest] of [
        ['org-a', 'd-1'],
        ['org-a', 'nope'],
        ['org-a', 'd-9'],
      ] as const)
        expect(
          (await refusal(links.redeem(org, digest, 'p-1', NOW)))._tag,
        ).toBe('BuyerInviteInvalid');
      expect(await run(links.customerOfParty('org-a', 'p-1'))).toBeUndefined();
    });

    it('replaces an older invitation with a newer one', async () => {
      const links = await make();
      await run(links.invite('org-a', 'c-1', 'd-old', LATER));
      await run(links.invite('org-a', 'c-1', 'd-new', LATER));

      expect(
        (await refusal(links.redeem('org-a', 'd-old', 'p-1', NOW)))._tag,
      ).toBe('BuyerInviteInvalid');
      expect(await run(links.redeem('org-a', 'd-new', 'p-1', NOW))).toEqual({
        customerId: 'c-1',
      });
    });

    it('keeps a buyer one customer per vendor, and a customer one buyer', async () => {
      const links = await make();
      await run(links.invite('org-a', 'c-1', 'd-1', LATER));
      await run(links.invite('org-a', 'c-2', 'd-2', LATER));
      await run(links.redeem('org-a', 'd-1', 'p-1', NOW));

      expect(
        (await refusal(links.redeem('org-a', 'd-2', 'p-1', NOW)))._tag,
      ).toBe('BuyerAlreadyLinked');
      // A linked customer invited again: the link holds until it is ended.
      await run(links.invite('org-a', 'c-1', 'd-3', LATER));
      expect(
        (await refusal(links.redeem('org-a', 'd-3', 'p-2', NOW)))._tag,
      ).toBe('BuyerAlreadyLinked');
    });

    it('ends a link from either side, once', async () => {
      const links = await make();
      await run(links.invite('org-a', 'c-1', 'd-1', LATER));
      await run(links.redeem('org-a', 'd-1', 'p-1', NOW));
      await run(links.invite('org-b', 'c-5', 'd-5', LATER));
      await run(links.redeem('org-b', 'd-5', 'p-1', NOW));

      expect(await run(links.unlink('org-a', { customerId: 'c-1' }))).toBe(
        true,
      );
      expect(await run(links.unlink('org-a', { customerId: 'c-1' }))).toBe(
        false,
      );
      expect(await run(links.unlink('org-b', { partyId: 'p-1' }))).toBe(true);
      expect(await run(links.unlink('org-b', { partyId: 'p-1' }))).toBe(false);
      expect(await run(links.customerOfParty('org-a', 'p-1'))).toBeUndefined();
      expect(await run(links.vendorsOf('p-1'))).toEqual([]);
    });

    it('withdraws an invitation the vendor unlinks before it is redeemed', async () => {
      const links = await make();
      await run(links.invite('org-a', 'c-1', 'd-1', LATER));

      expect(await run(links.unlink('org-a', { customerId: 'c-1' }))).toBe(
        true,
      );
      expect(await run(links.unlink('org-a', { customerId: 'c-1' }))).toBe(
        false,
      );
      const redeemed = await Effect.runPromise(
        Effect.result(links.redeem('org-a', 'd-1', 'p-1', NOW)),
      );
      expect(redeemed._tag === 'Failure' && redeemed.failure._tag).toBe(
        'BuyerInviteInvalid',
      );
    });

    it('lets an unlinked customer be invited and linked again', async () => {
      const links = await make();
      await run(links.invite('org-a', 'c-1', 'd-1', LATER));
      await run(links.redeem('org-a', 'd-1', 'p-1', NOW));
      await run(links.unlink('org-a', { partyId: 'p-1' }));
      await run(links.invite('org-a', 'c-1', 'd-2', LATER));

      expect(await run(links.redeem('org-a', 'd-2', 'p-2', NOW))).toEqual({
        customerId: 'c-1',
      });
    });
  });
};
