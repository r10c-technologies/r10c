import {
  can,
  grantsAllow,
  type GuardedNavItem,
  type GuardedNavSection,
  type Permission,
} from '@entifix/authz';
import type { NavSection } from '@entifix/next-shell';
import { isPermissionEntitled } from '@r10c/business-ts-access-management';
import { ROLE_PERMISSIONS } from '@r10c/business-ts-authz-grants';
import { AUTH_NAV } from '@r10c/shells-next-auth/server';
import { FULFILMENT_NAV } from '@r10c/shells-next-fulfilment/server';
import { MARKETPLACE_ADMIN_NAV } from '@r10c/shells-next-marketplace-admin/server';
import { ORDER_NAV } from '@r10c/shells-next-order/server';
import { SALES_NAV } from '@r10c/shells-next-sales/server';
import { SETTLEMENT_NAV } from '@r10c/shells-next-settlement/server';
import { STOCK_NAV } from '@r10c/shells-next-stock/server';
import { SYSTEM_MANAGEMENT_NAV } from '@r10c/shells-next-system-management';

import type { NavPrincipal } from './nav-principal';

export type { GuardedNavItem, GuardedNavSection };

/**
 * **The** navigation definition for the back office, and now only a
 * concatenation.
 *
 * It used to author the catalog's three items here, which made this app the one
 * place three of the catalog's five hand-written per-entity lists could be
 * reconciled — and the domain strings they named were written out by hand beside
 * permissions the services derive from `@entity()`. Every contributing shell now
 * owns its own fragment, so this file composes and nothing more; the order is
 * the only decision left in it.
 *
 * Filtering is still presentation: the services are what refuse the request.
 */
export const NAV: GuardedNavSection[] = [
  // Contributed by the marketplace-admin shell, which owns the catalog's screens
  // and their copy — and derives each item from the same `CatalogSurface` the
  // pages, the tabs and the search sources come from.
  ...MARKETPLACE_ADMIN_NAV,
  // Contributed by the stock shell — the first Operaciones section, and the
  // sidebar needed no change to render it: the tier comes from the section's
  // own `type`, and its heading from `SCREEN_TYPE_LABEL_KEYS` (ADR 0033).
  ...STOCK_NAV,
  ...SALES_NAV,
  ...SETTLEMENT_NAV,
  // Contributed by the order shell, into the same Operaciones tier — a process
  // wrote every record in both, which is what the tier means (ADR 0033).
  ...ORDER_NAV,
  // Contributed by the fulfilment shell, beside the orders its shipments carry
  // — the dispatch worklist a vendor opens to hand parcels to a courier.
  ...FULFILMENT_NAV,
  // Contributed by the `scope:shared` system-management shell, which owns both
  // the screens and their copy — so mounting it in a second host later moves
  // nothing. Its items carry `config:configuration:*`, which only `super-admin`
  // holds, so the section simply disappears for everyone else.
  ...SYSTEM_MANAGEMENT_NAV,
  // Contributed by the auth shell, which owns user administration and the
  // account screens along with their copy. This host mounts both domains, so
  // the sidebar is a concatenation rather than a rewrite — and dropping the
  // auth surface again is dropping this line.
  ...AUTH_NAV,
];

/**
 * The gated half of a nav item — or of a palette command, which is gated the
 * same way and by the same two ceilings.
 *
 * Structural rather than a union, so a third kind of guarded affordance costs no
 * edit here. What must not happen is a second filter beside this one: two rules
 * that could disagree about the same permission is exactly the drift the shared
 * `business:policy` vocabulary exists to prevent.
 */
export interface Guarded {
  label?: string;
  labelKey?: string;
  permission?: GuardedNavItem['permission'];
  entitled?: boolean;
}

/**
 * Is this item reachable by `principal` — under both ceilings?
 *
 * The first is what the person's roles grant; the second is what their
 * organization was provisioned for (ADR 0007). They are independent, and an
 * item can be refused by either.
 */
export const isNavItemVisible = (
  item: Guarded,
  principal: NavPrincipal,
): boolean => {
  if (item.entitled === true && item.permission === undefined) {
    // There is no domain to read. Showing it and hiding it are both wrong, and
    // both look like a bug in something else — a missing grant, or a missing
    // entitlement — so this fails at the declaration instead.
    throw new Error(
      `Nav item "${item.label ?? item.labelKey}" is entitlement-gated but names no permission`,
    );
  }
  if (item.permission === undefined) {
    return true;
  }
  if (
    !can(ROLE_PERMISSIONS, principal.roles, item.permission) &&
    !grantsAllow(principal.grants as readonly Permission[], item.permission)
  ) {
    return false;
  }
  // A session acting for no organization — an operator, a buyer — is outside
  // the entitlement ceiling rather than refused by it. Keying this on the
  // organization instead of on an empty entitlement list is what keeps an
  // operator's sidebar from emptying itself.
  if (principal.organizationId === undefined || item.entitled !== true) {
    return true;
  }
  return isPermissionEntitled(principal.entitlements, item.permission);
};

/**
 * Keep only what `principal` may reach, dropping any section left empty.
 *
 * `type` rides through untouched. It is the sidebar's top tier (ADR 0033), so a
 * filter that rebuilt the section without it would leave the tier unbuildable
 * downstream while every test here still passed.
 */
export const visibleNav = (principal: NavPrincipal): GuardedNavSection[] =>
  NAV.map(section => ({
    title: section.title,
    type: section.type,
    items: section.items.filter(item => isNavItemVisible(item, principal)),
  })).filter(section => section.items.length > 0);

/**
 * The sidebar's shape: the shell's `NavSection`, without the permission.
 *
 * `label`/`title` hold catalog keys, not copy — this module is imported by a
 * server layout, which is not a React component that may call a hook, so the
 * translate function is passed in rather than reached for.
 */
export const sidebarNav = (
  principal: NavPrincipal,
  translate: (key: string, params?: Record<string, unknown>) => string,
): NavSection[] =>
  visibleNav(principal).map(section => ({
    title: section.title === undefined ? undefined : translate(section.title),
    // `type` rides through here too, and this was the hop that dropped it: the
    // field was declared on every shell's fragment and propagated by
    // `visibleNav`, then thrown away one line before the sidebar could group by
    // it. It is a `ScreenType`, not copy — the sidebar resolves its own label
    // from `SCREEN_TYPE_LABEL_KEYS`, which is `shell:` namespaced and therefore
    // not this app's to translate.
    type: section.type,
    items: section.items.map(({ label, href, icon, workspace }) => ({
      // The party role as i18next `context`: an item with a `_vendor` variant
      // speaks to the vendor reading it, and every other item falls back to
      // its plain key. Copy only — the role grants nothing (ADR 0015, #559).
      label: translate(
        label,
        principal.partyRole === undefined
          ? undefined
          : { context: principal.partyRole },
      ),
      href,
      icon,
      workspace,
    })),
  }));

/**
 * The items whose name, translated, is their own section's heading.
 *
 * An item named like the group it sits in tells the reader nothing about where
 * it goes (b0-18). A section heading is repeated across tiers on purpose
 * (ADR 0041), so only an item against its own section is compared.
 */
export const itemsNamedLikeTheirSection = (
  nav: readonly GuardedNavSection[],
  translate: (key: string) => string,
): string[] =>
  nav.flatMap(section =>
    section.title === undefined
      ? []
      : section.items
          .filter(
            item => translate(item.label) === translate(section.title ?? ''),
          )
          .map(item => item.label),
  );

const segmentsOf = (href: string): string[] =>
  href
    .split(/[?#]/)[0]
    .split('/')
    .filter(segment => segment !== '');

/**
 * Every section root a breadcrumb links to: the first segment of an item
 * nested under it. `/catalog/product` puts a crumb on `/catalog`, and a crumb
 * is a link — so each of these needs a page, which is what
 * `nav.spec.ts` asserts against the app's routes.
 */
export const sectionRoots = (): readonly string[] => [
  ...new Set(
    NAV.flatMap(section => section.items)
      .map(item => segmentsOf(item.href))
      .filter(segments => segments.length > 1)
      .map(segments => segments[0]),
  ),
];

/**
 * Where a section's crumb lands: the first item under it the caller may
 * see, or the dashboard when they see none (MVP pre-flight, #697 — the crumb
 * answered 404). A crumb is not a grant, so the landing is filtered as the
 * sidebar is.
 */
export const sectionLanding = (principal: NavPrincipal, root: string): string =>
  visibleNav(principal)
    .flatMap(section => section.items)
    .find(item => {
      const segments = segmentsOf(item.href);
      return segments.length > 1 && segments[0] === root;
    })?.href ?? '/home';

/**
 * The breadcrumb's label for every URL segment the sidebar names, resolved from
 * the sidebar's own keys — so a crumb and the nav item it leads to can never
 * read differently, and a shell that contributes a section gets translated
 * crumbs without touching this host.
 *
 * An item names its own last segment; a section's title names the first
 * segment its items share, but only where no item already claims it (so
 * `/account` keeps its item's label though `/account/security` sits under the
 * section). Over the unfiltered `NAV`, because a crumb is not a grant.
 */
export const navBreadcrumbLabels = (
  translate: (key: string, params?: Record<string, unknown>) => string,
  partyRole?: string,
): Record<string, string> => {
  // The same context the sidebar passes, so a crumb reads as its item does.
  const params = partyRole === undefined ? undefined : { context: partyRole };
  const labels: Record<string, string> = {};
  for (const section of NAV) {
    for (const item of section.items) {
      const last = segmentsOf(item.href).at(-1);
      if (last !== undefined && labels[last] === undefined) {
        labels[last] = translate(item.label, params);
      }
    }
  }
  for (const section of NAV) {
    if (section.title === undefined) continue;
    for (const item of section.items) {
      const segments = segmentsOf(item.href);
      const first = segments[0];
      if (segments.length > 1 && labels[first] === undefined) {
        labels[first] = translate(section.title);
      }
    }
  }
  return labels;
};
