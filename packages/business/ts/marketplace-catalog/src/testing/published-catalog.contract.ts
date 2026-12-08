import {
  CATALOG_PUBLISHED,
  CATALOG_UNPUBLISHED,
  type CatalogPublication,
} from '@r10c/business-ts-catalog-contracts';
import { Cause, Effect, Exit } from 'effect';
import { describe, expect, it } from 'vitest';

import type { OfferingHolds } from '../ports/offering-holds';
import type { PublishedCatalog } from '../ports/published-catalog';

/** A projection under test, and a way to ask whether an offering is listed. */
export interface PublishedCatalogSubject {
  readonly catalog: PublishedCatalog;
  readonly isListed: (offeringId: string) => Promise<boolean>;
  /** Whether a listed offering is marked suspended; `undefined` when unlisted. */
  readonly isSuspended: (offeringId: string) => Promise<boolean | undefined>;
  /** The operator's holds, over the same projection (ADR 0099). */
  readonly holds: OfferingHolds;
  /** Whether a listed offering is marked held; `undefined` when unlisted. */
  readonly isMarkedHeld: (offeringId: string) => Promise<boolean | undefined>;
}

const at = (minute: number) =>
  `2026-10-25T10:${String(minute).padStart(2, '0')}:00.000Z`;

const publication = (
  publishedAt: string,
  offeringId = 'o-1',
): CatalogPublication => ({
  offeringId,
  vendorId: 'acme',
  name: 'A mug',
  amount: 100,
  currency: 'GTQ',
  availableHint: true,
  publishedAt,
  specificationId: 'spec-1',
  specificationVersion: 1,
  saleUnit: 'UN',
  quantityStep: 1,
  quantityMinimum: 1,
  pricePer: 1,
});

/**
 * What every {@link PublishedCatalog} must guarantee, through the port and a
 * read of what is listed: a publication or an unpublication applies only if
 * it is at least as recent as the last one applied to its offering, so a
 * redelivered unpublication can never delete a newer listing, nor a stale
 * publication resurrect a withdrawn one (#357). Offerings are ordered apart.
 *
 * `make` returns a fresh, empty projection.
 *
 * Deliberately not asserted: a publish and an unpublish racing on one
 * offering. That is the per-offering stamp against a real server (ADR 0048,
 * ADR 0063), proven by the live burst.
 */
export const describePublishedCatalogContract = (
  name: string,
  make: () => PublishedCatalogSubject | Promise<PublishedCatalogSubject>,
) => {
  describe(`${name} honours the PublishedCatalog contract`, () => {
    const apply = (
      { catalog }: PublishedCatalogSubject,
      eventName: string,
      publishedAt: string,
      offeringId?: string,
    ) =>
      Effect.runPromise(
        catalog.apply(eventName, publication(publishedAt, offeringId)),
      );

    it('lists a publication, and applies a newer or equal one over it', async () => {
      const subject = await make();

      const first = await apply(subject, CATALOG_PUBLISHED, at(1));
      const same = await apply(subject, CATALOG_PUBLISHED, at(1));
      const newer = await apply(subject, CATALOG_PUBLISHED, at(2));

      expect([first, same, newer]).toEqual(['applied', 'applied', 'applied']);
      expect(await subject.isListed('o-1')).toBe(true);
    });

    it('refuses a publication older than the last one applied', async () => {
      const subject = await make();
      await apply(subject, CATALOG_PUBLISHED, at(5));

      expect(await apply(subject, CATALOG_PUBLISHED, at(4))).toBe('stale');
    });

    it('withdraws on a newer unpublication, and lets no older publication bring it back', async () => {
      const subject = await make();
      await apply(subject, CATALOG_PUBLISHED, at(1));

      const withdrawn = await apply(subject, CATALOG_UNPUBLISHED, at(3));
      const resurrected = await apply(subject, CATALOG_PUBLISHED, at(2));

      expect([withdrawn, resurrected]).toEqual(['applied', 'stale']);
      expect(await subject.isListed('o-1')).toBe(false);
    });

    it('lets no redelivered unpublication delete a newer listing', async () => {
      const subject = await make();
      await apply(subject, CATALOG_PUBLISHED, at(5));

      expect(await apply(subject, CATALOG_UNPUBLISHED, at(4))).toBe('stale');
      expect(await subject.isListed('o-1')).toBe(true);
    });

    it('orders each offering on its own', async () => {
      const subject = await make();
      await apply(subject, CATALOG_UNPUBLISHED, at(9), 'o-1');

      expect(await apply(subject, CATALOG_PUBLISHED, at(1), 'o-2')).toBe(
        'applied',
      );
      expect(await subject.isListed('o-2')).toBe(true);
    });

    it('writes the seller’s standing it is given, selling when given none', async () => {
      const subject = await make();
      await Effect.runPromise(
        subject.catalog.apply(
          CATALOG_PUBLISHED,
          publication(at(1)),
          undefined,
          true,
        ),
      );
      await apply(subject, CATALOG_PUBLISHED, at(1), 'o-2');

      expect(await subject.isSuspended('o-1')).toBe(true);
      expect(await subject.isSuspended('o-2')).toBe(false);
    });

    it('marks every offering of one seller, and only that seller’s (ADR 0097)', async () => {
      const subject = await make();
      await apply(subject, CATALOG_PUBLISHED, at(1), 'o-1');
      await apply(subject, CATALOG_PUBLISHED, at(1), 'o-2');
      await Effect.runPromise(
        subject.catalog.apply(CATALOG_PUBLISHED, {
          ...publication(at(1), 'o-3'),
          vendorId: 'other',
        }),
      );

      await Effect.runPromise(subject.catalog.markVendor('acme', true));
      const suspended = await Promise.all(
        ['o-1', 'o-2', 'o-3'].map(subject.isSuspended),
      );
      await Effect.runPromise(subject.catalog.markVendor('acme', false));

      expect(suspended).toEqual([true, true, false]);
      expect(await subject.isSuspended('o-1')).toBe(false);
      expect(await subject.isSuspended('o-9')).toBeUndefined();
    });

    const actor = (minute: number) => ({
      by: 'ada',
      at: new Date(at(minute)),
    });
    const failureOf = (exit: Exit.Exit<unknown, unknown>) => {
      expect(Exit.isFailure(exit)).toBe(true);
      return Cause.squash((exit as Exit.Failure<unknown, unknown>).cause);
    };

    it('holds a listed offering, copies its name and seller, and marks it held (ADR 0099)', async () => {
      const subject = await make();
      await apply(subject, CATALOG_PUBLISHED, at(1));

      const hold = await Effect.runPromise(
        subject.holds.hold({ offeringId: 'o-1', reason: 'fake' }, actor(2)),
      );

      expect(hold).toMatchObject({
        offeringId: 'o-1',
        offeringName: 'A mug',
        vendorId: 'acme',
        reason: 'fake',
        status: 'held',
        heldBy: 'ada',
      });
      expect(await subject.isMarkedHeld('o-1')).toBe(true);
      expect(
        await Effect.runPromise(subject.holds.heldAmong(['o-1', 'o-2'])),
      ).toEqual(['o-1']);
    });

    it('refuses a hold on an unlisted offering, and a second hold in force', async () => {
      const subject = await make();
      await apply(subject, CATALOG_PUBLISHED, at(1));
      const hold = (offeringId: string) =>
        Effect.runPromiseExit(
          subject.holds.hold({ offeringId, reason: 'x' }, actor(2)),
        );

      expect(failureOf(await hold('o-9'))).toMatchObject({
        _tag: 'OfferingNotListed',
      });
      await hold('o-1');
      expect(failureOf(await hold('o-1'))).toMatchObject({
        _tag: 'OfferingAlreadyHeld',
      });
    });

    it('releases once, shows the offering again, and lets it be held anew', async () => {
      const subject = await make();
      await apply(subject, CATALOG_PUBLISHED, at(1));
      const held = await Effect.runPromise(
        subject.holds.hold({ offeringId: 'o-1', reason: 'x' }, actor(2)),
      );
      const id = String(held.id);

      const released = await Effect.runPromise(
        subject.holds.release(id, actor(3)),
      );
      expect(released).toMatchObject({ status: 'released', releasedBy: 'ada' });
      expect(await subject.isMarkedHeld('o-1')).toBe(false);
      expect(
        failureOf(
          await Effect.runPromiseExit(subject.holds.release(id, actor(4))),
        ),
      ).toMatchObject({ _tag: 'HoldNotInForce' });
      expect(
        failureOf(
          await Effect.runPromiseExit(subject.holds.release('nope', actor(4))),
        ),
      ).toMatchObject({ _tag: 'NotFound' });

      const again = await Effect.runPromise(
        subject.holds.hold({ offeringId: 'o-1', reason: 'y' }, actor(5)),
      );
      expect(String(again.id)).not.toBe(id);
    });

    it('keeps a held offering held across a republish, and selling once released (ADR 0099)', async () => {
      const subject = await make();
      await apply(subject, CATALOG_PUBLISHED, at(1));
      await apply(subject, CATALOG_PUBLISHED, at(1), 'o-2');
      const held = await Effect.runPromise(
        subject.holds.hold({ offeringId: 'o-1', reason: 'x' }, actor(2)),
      );

      await apply(subject, CATALOG_PUBLISHED, at(3));
      expect(await subject.isMarkedHeld('o-1')).toBe(true);
      expect(await subject.isMarkedHeld('o-2')).toBe(false);

      await Effect.runPromise(subject.holds.release(String(held.id), actor(4)));
      await apply(subject, CATALOG_PUBLISHED, at(5));
      expect(await subject.isMarkedHeld('o-1')).toBe(false);
    });

    it('releases a hold whose offering has come down since', async () => {
      const subject = await make();
      await apply(subject, CATALOG_PUBLISHED, at(1));
      const held = await Effect.runPromise(
        subject.holds.hold({ offeringId: 'o-1', reason: 'x' }, actor(2)),
      );
      await apply(subject, CATALOG_UNPUBLISHED, at(3));

      expect(
        await Effect.runPromise(
          subject.holds.release(String(held.id), actor(4)),
        ),
      ).toMatchObject({ status: 'released' });
      expect(await subject.isListed('o-1')).toBe(false);
    });
  });
};
