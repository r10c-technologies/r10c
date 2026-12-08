import { IdentifierType } from '@r10c/business-ts-authn';
import { SEEDED_STAFF } from '@r10c/utils-ts-fleet';

/**
 * Seed users + identifiers for local development, in the entity wire shape.
 * `user-identity.identifiers` is a foreign-key collection (identifier ids);
 * each `entity-identifier.userId` points back to its canonical user. Mirrors the
 * "one user, many identifiers" model and the Ada Lovelace showcase.
 *
 * One seed user per role, which is also how the **first super-admin exists**:
 * the escalation rule means nobody can create a tier above their own, so the
 * top of the ladder has to be seeded rather than registered.
 */
export const userIdentitySeedData: ReadonlyArray<Record<string, unknown>> = [
  {
    id: 'user-1',
    displayName: 'Ada Lovelace',
    status: 'active',
    role: 'super-admin',
    identifiers: ['identifier-1', 'identifier-2'],
  },
  {
    id: 'user-2',
    displayName: 'Alan Turing',
    status: 'active',
    role: 'admin',
    identifiers: ['identifier-3'],
  },
  {
    id: 'user-3',
    displayName: 'Grace Hopper',
    status: 'active',
    role: 'user',
    identifiers: ['identifier-4'],
  },
  {
    id: 'user-4',
    displayName: 'Herber',
    status: 'active',
    role: 'super-admin',
    identifiers: ['identifier-5'],
  },
  // The phone-accessories store's member (#492): Alan's counterpart in
  // `phone-accessories-store`, with the same role.
  {
    id: 'user-5',
    displayName: 'Margaret Hamilton',
    status: 'active',
    role: 'admin',
    identifiers: ['identifier-6'],
  },
  // The shoemaking-supplies store's member (#676), with the same role.
  {
    id: 'user-6',
    displayName: 'Hedy Lamarr',
    status: 'active',
    role: 'admin',
    identifiers: ['identifier-7'],
  },
  // The demo's buyer (ADR 0095): a storefront customer and nothing else — no
  // membership, so a shop sign-in opens her own party, `party-user-7`
  // (ADR 0093), and the back office refuses her. `demo:stage` links her to a
  // customer of each store's.
  {
    id: 'user-7',
    displayName: 'Katherine Johnson',
    status: 'active',
    role: 'buyer',
    identifiers: ['identifier-8'],
  },
  // The hardware store's member of staff (ADR 0098): on the `staff` rung,
  // which grants none of a shop's work, so what she may do there is exactly
  // what the store's Cajero role gives her.
  {
    id: SEEDED_STAFF.userId,
    displayName: SEEDED_STAFF.fullName,
    status: 'active',
    role: 'staff',
    identifiers: ['identifier-9'],
  },
];

export const entityIdentifierSeedData: ReadonlyArray<Record<string, unknown>> =
  [
    {
      id: 'identifier-1',
      userId: 'user-1',
      type: IdentifierType.Email,
      value: 'ada@example.com',
      verified: true,
    },
    {
      id: 'identifier-2',
      userId: 'user-1',
      type: IdentifierType.Username,
      value: 'ada',
      verified: true,
    },
    {
      id: 'identifier-3',
      userId: 'user-2',
      type: IdentifierType.Email,
      value: 'alan@example.com',
      verified: true,
    },
    {
      id: 'identifier-4',
      userId: 'user-3',
      type: IdentifierType.Email,
      value: 'grace@example.com',
      verified: true,
    },
    {
      id: 'identifier-5',
      userId: 'user-4',
      type: IdentifierType.Email,
      value: 'herber@superadmin.com',
      verified: true,
    },
    {
      id: 'identifier-6',
      userId: 'user-5',
      type: IdentifierType.Email,
      value: 'margaret@example.com',
      verified: true,
    },
    {
      id: 'identifier-7',
      userId: 'user-6',
      type: IdentifierType.Email,
      value: 'hedy@example.com',
      verified: true,
    },
    {
      id: 'identifier-8',
      userId: 'user-7',
      type: IdentifierType.Email,
      value: 'katherine@example.com',
      verified: true,
    },
    {
      id: 'identifier-9',
      userId: SEEDED_STAFF.userId,
      type: IdentifierType.Email,
      value: SEEDED_STAFF.email,
      verified: true,
    },
  ];
