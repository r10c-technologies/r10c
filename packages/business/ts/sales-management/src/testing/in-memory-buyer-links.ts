import { Effect } from 'effect';

import {
  BuyerAlreadyLinked,
  BuyerInviteInvalid,
} from '../failures/buyer-link-failures';
import type { BuyerLinks } from '../ports/buyer-links';

interface Row {
  customerId: string;
  partyId?: string;
  inviteDigest?: string;
  inviteExpiresAt?: Date;
  redeemedDigest?: string;
}

/** {@link BuyerLinks} over maps, for specs (ADR 0063). */
export const makeInMemoryBuyerLinks = (): BuyerLinks => {
  const tenants = new Map<string, Map<string, Row>>();
  const rowsOf = (organizationId: string) => {
    let rows = tenants.get(organizationId);
    if (rows === undefined) {
      rows = new Map();
      tenants.set(organizationId, rows);
    }
    return rows;
  };
  const byParty = (organizationId: string, partyId: string) =>
    Array.from(rowsOf(organizationId).values()).find(
      row => row.partyId === partyId,
    );

  return {
    invite: (organizationId, customerId, digest, expiresAt) =>
      Effect.sync(() => {
        const rows = rowsOf(organizationId);
        const row = rows.get(customerId) ?? { customerId };
        rows.set(customerId, {
          ...row,
          inviteDigest: digest,
          inviteExpiresAt: expiresAt,
        });
      }),
    redeem: (organizationId, digest, partyId, at) =>
      Effect.suspend(
        (): Effect.Effect<
          { readonly customerId: string },
          BuyerInviteInvalid | BuyerAlreadyLinked
        > => {
          const row = Array.from(rowsOf(organizationId).values()).find(
            candidate =>
              (candidate.inviteDigest === digest &&
                (candidate.inviteExpiresAt as Date) > at) ||
              (candidate.redeemedDigest === digest &&
                candidate.partyId === partyId),
          );
          if (row === undefined) return Effect.fail(new BuyerInviteInvalid({}));
          if (row.partyId === partyId)
            return Effect.succeed({ customerId: row.customerId });
          if (row.partyId !== undefined || byParty(organizationId, partyId))
            return Effect.fail(new BuyerAlreadyLinked({}));
          row.partyId = partyId;
          row.redeemedDigest = digest;
          delete row.inviteDigest;
          delete row.inviteExpiresAt;
          return Effect.succeed({ customerId: row.customerId });
        },
      ),
    customerOfParty: (organizationId, partyId) =>
      Effect.sync(() => byParty(organizationId, partyId)?.customerId),
    unlink: (organizationId, by) =>
      Effect.sync(() => {
        const row =
          'customerId' in by
            ? rowsOf(organizationId).get(by.customerId)
            : byParty(organizationId, by.partyId);
        const withdrew = 'customerId' in by && row?.inviteDigest !== undefined;
        if (withdrew) {
          delete row.inviteDigest;
          delete row.inviteExpiresAt;
        }
        if (row?.partyId === undefined) return withdrew;
        delete row.partyId;
        delete row.redeemedDigest;
        return true;
      }),
    vendorsOf: partyId =>
      Effect.sync(() =>
        Array.from(tenants.entries()).flatMap(([organizationId, rows]) =>
          Array.from(rows.values())
            .filter(row => row.partyId === partyId)
            .map(row => ({ organizationId, customerId: row.customerId })),
        ),
      ),
  };
};
