import { ungrantablePermissions } from '@r10c/business-ts-authz-grants';
import { SEEDED_VENDORS, shopRoleId } from '@r10c/utils-ts-fleet';
import { describe, expect, it } from 'vitest';

import {
  ALAN,
  MARY,
  membershipSeedData,
  organizationSeedData,
  secondMembershipSeedData,
  shopRolesSeedData,
  VENDOR_MEMBERS,
  vendorMemberSeedData,
} from './tenancy-seed-data';

describe('the seeded tenancy', () => {
  it('has a member for every seeded vendor, and no vendor without one', () => {
    // Positional on purpose; a vendor added to the fleet's list with no member
    // here would be an organization nobody can sign in to.
    expect(VENDOR_MEMBERS).toHaveLength(SEEDED_VENDORS.length);
    expect(new Set(VENDOR_MEMBERS.map(member => member.userId)).size).toBe(
      VENDOR_MEMBERS.length,
    );
  });

  it('names each organization after its seeded vendor', () => {
    expect(SEEDED_VENDORS.flatMap(organizationSeedData)).toEqual(
      SEEDED_VENDORS.map(vendor => ({
        row: expect.objectContaining({
          id: vendor.organizationId,
          name: vendor.name,
          slug: vendor.slug,
        }),
        // Proposed only to a new organization: the vendor owns it afterwards.
        initial: {
          ...vendor.fiscal,
          acceptsPaymentLink: vendor.acceptsPaymentLink,
          whatsappNumber: vendor.whatsappNumber,
          sampleStore: true,
        },
      })),
    );
  });

  it('makes each shop’s admin a member holding none of its roles', () => {
    const { membership, partyRole } = vendorMemberSeedData('org-x', ALAN);

    expect(membership).toEqual([
      expect.objectContaining({
        organizationId: 'org-x',
        memberName: ALAN.fullName,
        roleIds: [],
      }),
    ]);
    expect(partyRole[0]).toMatchObject({
      organizationId: 'org-x',
      role: 'vendor',
    });
    expect(membershipSeedData('org-x')).toEqual(membership);
  });

  it('seeds every shop roles a shop’s role may grant, in that shop (ADR 0098)', () => {
    const roles = shopRolesSeedData('org-x');
    expect(roles.map(role => role.id)).toEqual([
      shopRoleId('org-x', 'cashier'),
      shopRoleId('org-x', 'warehouse'),
      shopRoleId('org-x', 'catalog'),
    ]);
    for (const role of roles) {
      expect(role.organizationId).toBe('org-x');
      expect(ungrantablePermissions(role.permissions)).toEqual([]);
    }
  });

  it('gives a member of staff the roles they are seeded with', () => {
    const cashier = shopRoleId('org-x', 'cashier');
    expect(vendorMemberSeedData('org-x', MARY, [cashier]).membership).toEqual([
      expect.objectContaining({ partyId: MARY.partyId, roleIds: [cashier] }),
    ]);
  });

  it('adds a second membership that is not the default, holding no role', () => {
    const { membership, partyRole } = secondMembershipSeedData('org-y', ALAN);

    expect(membership).toEqual([
      expect.objectContaining({
        partyId: ALAN.partyId,
        organizationId: 'org-y',
        roleIds: [],
        isDefault: false,
      }),
    ]);
    expect(partyRole[0]).toMatchObject({
      organizationId: 'org-y',
      role: 'vendor',
    });
    expect(membership[0]?.id).not.toBe(
      vendorMemberSeedData('org-x', ALAN).membership[0]?.id,
    );
  });
});
