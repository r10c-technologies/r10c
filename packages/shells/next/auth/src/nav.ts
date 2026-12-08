import {
  type GuardedNavSection,
  permissionForEntity,
  screenAddress,
} from '@entifix/authz';
import { ACCOUNT_DESTINATIONS } from '@entifix/next-shell/server';
import {
  Entitlement,
  Membership,
  Role,
} from '@r10c/business-ts-access-management';
import { Crossing, UserIdentity } from '@r10c/business-ts-authn';
import {
  Organization,
  SET_FISCAL_IDENTITY,
} from '@r10c/business-ts-party-management';

/** Presentation only, and this shell's to choose — the account list has none. */
const ACCOUNT_ICONS: Record<string, string> = {
  'account.profile': '◕',
  'account.security': '⚿',
  'account.sessions': '◎',
};

/**
 * This shell's contribution to a host's navigation, in the same shape
 * `SYSTEM_MANAGEMENT_NAV` uses — so a host concatenates rather than special-cases.
 *
 * The permission is derived from the entity rather than written out, so it
 * cannot drift from what auth-service enforces on the route behind it.
 * Filtering here is presentation: auth-service refuses the request.
 *
 * The account section is derived from the shell's `ACCOUNT_DESTINATIONS` rather
 * than written out again — this sidebar and the account menu are the same three
 * screens, and they were drifting as two hand-kept lists. No permission on any
 * of them: your own account is not an administrative screen, and a plain `user`
 * has to be able to reach it.
 */
export const AUTH_NAV: GuardedNavSection[] = [
  {
    title: 'r10c:auth.nav.identity',
    // Definiciones: an operator authors the account, and a membership, a
    // session and an audit row all reference it (ADR 0033).
    type: 'master',
    items: [
      {
        label: 'r10c:auth.nav.users',
        href: '/users',
        icon: '◉',
        // Definiciones, so the same `master:` grammar every other tab uses
        // (ADR 0042). It carried no address at all until the pages grew the
        // dual-host seam: `UserDetailPage` read its id from `useParams`, which
        // resolves to nothing under `/workspace`, so an address here would have
        // opened a form for a record with no id.
        workspace: screenAddress({ type: 'master', key: 'user-identity' }),
        permission: permissionForEntity(UserIdentity, 'read'),
      },
      {
        // Every shop, for the operator who opens and suspends them
        // (ADR 0097): Definiciones, because every order, ledger line and
        // session names the organization it was written for.
        label: 'r10c:auth.nav.organizations',
        href: '/organizations',
        icon: '▦',
        workspace: screenAddress({ type: 'master', key: 'organization' }),
        permission: permissionForEntity(Organization, 'read'),
      },
      {
        // The organization's own fiscal identity (ADR 0078 §6): its own
        // record rather than a master, so it carries no workspace address.
        label: 'r10c:auth.nav.organization',
        href: '/account/organization',
        icon: '▣',
        permission: SET_FISCAL_IDENTITY,
      },
      {
        // A shop's own roles (ADR 0098): Definiciones, because a membership
        // names the roles it holds. `entitled`-free: roles are the shop's
        // own administration, never a module it is provisioned for.
        label: 'r10c:auth.nav.roles',
        href: '/team/roles',
        icon: '◇',
        workspace: screenAddress({ type: 'master', key: 'role' }),
        permission: permissionForEntity(Role, 'read'),
      },
      {
        // The shop's staff and which of its roles each holds (ADR 0098).
        label: 'r10c:auth.nav.team',
        href: '/team',
        icon: '◍',
        workspace: screenAddress({ type: 'master', key: 'membership' }),
        permission: permissionForEntity(Membership, 'read'),
      },
    ],
  },
  {
    // Operaciones (ADR 0033): records the platform produces rather than
    // anybody authors. Its one is every operator crossing (ADR 0012) — the
    // operator reads them all, a shop's admin the ones into their shop.
    title: 'r10c:auth.nav.operations',
    type: 'operation',
    items: [
      {
        label: 'r10c:auth.nav.crossings',
        href: '/crossings',
        icon: '⇄',
        workspace: screenAddress({ type: 'operation', key: 'crossing' }),
        permission: permissionForEntity(Crossing, 'read'),
      },
    ],
  },
  {
    // Consultas (ADR 0033): a screen that reads and writes nothing. Its first
    // is the organization's modules and whether each is answering (ADR 0096);
    // never `entitled`, because it is where a shop learns what it lacks.
    title: 'r10c:auth.nav.reports',
    type: 'report',
    items: [
      {
        label: 'r10c:auth.nav.modules',
        href: '/account/modules',
        icon: '▤',
        permission: permissionForEntity(Entitlement, 'read'),
      },
    ],
  },
  {
    // No `type`, and this is the one section entitled to none (ADR 0033): it is
    // the signed-in person's own account rather than a group of administrative
    // screens, which is the same reason none of its items carries a permission.
    title: 'r10c:auth.nav.accountSection',
    items: ACCOUNT_DESTINATIONS.map(destination => ({
      label: `shell:${destination.labelKey}`,
      href: destination.path,
      icon: ACCOUNT_ICONS[destination.labelKey],
    })),
  },
];
