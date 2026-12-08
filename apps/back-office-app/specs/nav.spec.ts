import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { r10cCatalogs } from '@r10c/business-ts-i18n';

import {
  isNavItemVisible,
  itemsNamedLikeTheirSection,
  NAV,
  navBreadcrumbLabels,
  sectionLanding,
  sectionRoots,
  sidebarNav,
  visibleNav,
} from '../src/lib/nav';
import type { NavPrincipal } from '../src/lib/nav-principal';

/**
 * Two independent ceilings decide what renders: what the person's roles grant,
 * and what their organization was provisioned for (ADR 0007). The second one
 * had never been read anywhere in the fleet before #125 — `Entitlement` rows
 * were seeded and consulted by nothing — so these are the first assertions that
 * it exists at all.
 *
 * Filtering here is presentation. The service is what refuses the request.
 */
const principal = (over: Partial<NavPrincipal> = {}): NavPrincipal => ({
  roles: ['super-admin'],
  organizationId: 'org-1',
  entitlements: ['product-configuration-management'],
  grants: [],
  ...over,
});

const labels = (nav: ReturnType<typeof visibleNav>): string[] =>
  nav.flatMap(section => section.items).map(item => item.label);

describe('visibleNav', () => {
  it('shows a provisioned organization its own catalog', () => {
    expect(labels(visibleNav(principal()))).toContain(
      'r10c:marketplaceAdmin.nav.products',
    );
  });

  it('hides Productos from an organization provisioned for nothing', () => {
    // The whole behavioural claim of #125, in one assertion.
    expect(labels(visibleNav(principal({ entitlements: [] })))).not.toContain(
      'r10c:marketplaceAdmin.nav.products',
    );
  });

  it('keeps operator-owned vocabulary visible to an unprovisioned org', () => {
    // Brands and categories are `catalog-reference`, which ADR 0022 makes
    // permanently non-grantable: nobody buys the taxonomy every vendor is
    // classified into, so nobody may be refused it either. Gating these on the
    // entitlement is the mistake this test exists to catch.
    const visible = labels(visibleNav(principal({ entitlements: [] })));

    expect(visible).toContain('r10c:marketplaceAdmin.nav.brands');
    expect(visible).toContain('r10c:marketplaceAdmin.nav.categories');
  });

  it('ignores the entitlement ceiling for a session with no organization', () => {
    // Platform staff hold no tenant scope, so the ceiling does not apply rather
    // than denying everything. Keyed on the organization and not on an empty
    // entitlement list precisely so an operator's sidebar does not empty out.
    const operator = visibleNav({
      roles: ['super-admin'],
      entitlements: [],
      grants: [],
    });

    expect(labels(operator)).toContain('r10c:marketplaceAdmin.nav.products');
  });

  it('shows what a shop’s role grants a member of staff, and nothing else (ADR 0098)', () => {
    const staff = (grants: readonly string[]) =>
      labels(visibleNav(principal({ roles: ['staff'], grants })));
    expect(staff([])).not.toContain('r10c:marketplaceAdmin.nav.products');
    expect(staff(['product-configuration-management:*:read'])).toContain(
      'r10c:marketplaceAdmin.nav.products',
    );
  });

  it('applies both ceilings, not whichever one passes', () => {
    // Entitled to the catalog, but holding no grant over it.
    expect(labels(visibleNav(principal({ roles: ['nobody'] })))).not.toContain(
      'r10c:marketplaceAdmin.nav.products',
    );
  });

  it('drops a section once every item in it is filtered out', () => {
    const titles = visibleNav(principal({ roles: ['nobody'] })).map(
      section => section.title,
    );

    expect(titles).not.toContain('r10c:marketplaceAdmin.nav.catalog');
  });

  it('carries the screen type through the filter', () => {
    // ADR 0033's top tier. Nothing renders it yet (#113/#123), so a filter that
    // dropped it would break nothing here and everything downstream.
    const catalog = visibleNav(principal()).find(
      section => section.title === 'r10c:marketplaceAdmin.nav.catalog',
    );

    expect(catalog?.type).toBe('master');
  });

  it('refuses an entitlement-gated item that names no permission', () => {
    // There is no domain to read from, and both defaults read as a bug in
    // something else, so the declaration fails instead of guessing.
    expect(() =>
      isNavItemVisible(
        { label: 'shell:broken', href: '/broken', entitled: true },
        principal(),
      ),
    ).toThrow(/names no permission/);
  });
});

describe('navBreadcrumbLabels', () => {
  // Identity, so the spec compares keys: a crumb must resolve through the very
  // key its sidebar item renders with, or the two read differently (#531).
  const labels = navBreadcrumbLabels(key => key);

  it("labels every item's last segment with that item's own key", () => {
    for (const item of NAV.flatMap(section => section.items)) {
      const last = item.href.split('/').filter(Boolean).at(-1) as string;
      expect(labels[last], item.href).toBe(item.label);
    }
  });

  it("labels a section's shared first segment with its title", () => {
    expect(labels['stock']).toBe('r10c:stock.nav.stock');
    expect(labels['fulfilment']).toBe('r10c:fulfilment.nav.title');
    expect(labels['order']).toBe('r10c:order.nav.orders');
  });
});

describe('Sidebar item names', () => {
  /** A catalog key resolved against r10c's own copy, in one locale. */
  const translateIn =
    (locale: 'es' | 'en') =>
    (key: string): string => {
      const [namespace, path] = key.split(':') as [string, string];
      const catalog = (
        r10cCatalogs[locale] as unknown as Record<string, unknown>
      )[namespace];
      const value = path
        .split('.')
        .reduce<unknown>(
          (node, segment) =>
            (node as Record<string, unknown> | undefined)?.[segment],
          catalog,
        );
      return typeof value === 'string' ? value : key;
    };

  it.each(['es', 'en'] as const)(
    'never repeats its own section heading (%s)',
    locale => {
      // "Liquidaciones" under "Liquidaciones" told the reader nothing about
      // where the item goes (b0-18). A section that spans two tiers keeps its
      // name in both (ADR 0041); an item inside it needs one of its own.
      const repeats = itemsNamedLikeTheirSection(NAV, translateIn(locale));
      expect(repeats).toEqual([]);
    },
  );

  it('catches a planted item named like its section', () => {
    expect(
      itemsNamedLikeTheirSection(
        [
          {
            title: 'x:runs',
            items: [{ label: 'x:runs', href: '/runs', permission: 'a:b:read' }],
          },
        ],
        key => key,
      ),
    ).toEqual(['x:runs']);
  });
});

describe('copy by party role', () => {
  // A stand-in for i18next's `context`: the key with `_<context>` when one
  // exists, the plain key otherwise.
  const VARIANTS = new Set(['r10c:settlement.nav.payouts_vendor']);
  const translate = (key: string, params?: Record<string, unknown>) => {
    const variant = `${key}_${String(params?.['context'])}`;
    return params?.['context'] !== undefined && VARIANTS.has(variant)
      ? variant
      : key;
  };
  const labelsOf = (nav: ReturnType<typeof sidebarNav>) =>
    nav.flatMap(section => section.items).map(item => item.label);

  it("speaks to a vendor in the vendor's words, and only where a variant exists", () => {
    const labels = labelsOf(
      sidebarNav(
        principal({
          partyRole: 'vendor',
          entitlements: ['settlement-management'],
        }),
        translate,
      ),
    );

    expect(labels).toContain('r10c:settlement.nav.payouts_vendor');
    expect(labels).toContain('r10c:settlement.nav.runs');
  });

  it('keeps the plain copy for a reader with no party role', () => {
    const labels = labelsOf(
      sidebarNav(
        principal({ entitlements: ['settlement-management'] }),
        translate,
      ),
    );

    expect(labels).toContain('r10c:settlement.nav.payouts');
  });

  it('names a crumb as its sidebar item does', () => {
    expect(navBreadcrumbLabels(translate, 'vendor')['vendor-payout']).toBe(
      'r10c:settlement.nav.payouts_vendor',
    );
  });
});

/**
 * Every crumb is a link, so every section root a crumb names needs a page
 * (MVP pre-flight, #697: `/catalog`, `/settlement` and six more answered 404).
 */
describe('section crumbs', () => {
  const app = join(import.meta.dirname, '../src/app');
  const groups = readdirSync(app).filter(entry => entry.startsWith('('));
  const hasPage = (root: string) =>
    groups.some(group => existsSync(join(app, group, root, 'page.tsx')));

  it('has a page behind every section root a crumb links to', () => {
    expect(sectionRoots().filter(root => !hasPage(root))).toEqual([]);
  });

  it('names the roots nested items sit under, and no item of its own', () => {
    expect(sectionRoots()).toContain('catalog');
    expect(sectionRoots()).not.toContain('home');
  });

  it('lands on the first item under the section the caller may see', () => {
    expect(sectionLanding(principal(), 'catalog')).toMatch(/^\/catalog\//);
  });

  it('lands on the dashboard when the caller sees nothing there', () => {
    expect(
      sectionLanding(principal({ roles: [], entitlements: [] }), 'settlement'),
    ).toBe('/home');
  });
});
