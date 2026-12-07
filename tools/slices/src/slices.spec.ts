import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { type Permission, permissionMatches } from '@entifix/authz';
import {
  MODULES,
  ROLE_PERMISSIONS,
  WILDCARD_ONLY_PERMISSIONS,
} from '@r10c/business-ts-authz-grants';
import { describe, expect, it } from 'vitest';

import { FLEET, matchesPattern } from './fleet.js';
import { SLICES } from './registry.js';
import {
  APPS_ROOT,
  barrelReaches,
  BUSINESS_ROOT,
  declaredEntityClasses,
  declaredEntityDomains,
  declaredEntityResources,
  declaredUseCases,
  sourceFiles,
  type UseCaseDeclaration,
} from './source-scan.js';
import {
  DEDUPE_STRATEGIES,
  type SliceDeclaration,
  SUBSCRIPTION_MODES,
} from './types.js';

const allStores = SLICES.flatMap(slice =>
  slice.stores.map(store => ({ slice, store })),
);

/**
 * Deliveries any one subscription may spend before its message is quarantined
 * (ADR 0064). Today's value on every queue, so holding to it forces no queue
 * to be redeclared — `x-delivery-limit` is immutable once a queue exists.
 */
const FLEET_DELIVERY_BUDGET = 5;

/** Subscriptions whose `maxAttempts` is not a whole number within the budget. */
const deliveryBudgetProblems = (
  slices: readonly SliceDeclaration[],
): string[] =>
  slices.flatMap(slice =>
    slice.subscriptions
      .filter(
        subscription =>
          !Number.isInteger(subscription.maxAttempts) ||
          subscription.maxAttempts < 1 ||
          subscription.maxAttempts > FLEET_DELIVERY_BUDGET,
      )
      .map(
        subscription =>
          `slice '${slice.name}' subscribes '${subscription.event}' with ` +
          `maxAttempts ${subscription.maxAttempts}; it is the queue's ` +
          '`x-delivery-limit` and must be a whole number of deliveries ' +
          `between 1 and ${FLEET_DELIVERY_BUDGET}.`,
      ),
  );

describe('ADR 0020 — the store register is complete', () => {
  // A regex that silently stops matching would make every test below pass while
  // asserting nothing. Pin the count so that failure is loud.
  it('finds the entity declarations it is meant to check', () => {
    const domains = declaredEntityDomains();
    const entityCount = [...domains.values()].flat().length;

    expect(domains.size).toBeGreaterThanOrEqual(11);
    expect(entityCount).toBeGreaterThanOrEqual(23);
  });

  it('declares a multi-domain store as a binding, with its cost', () => {
    for (const { store } of allStores) {
      if (store.hosts.length > 1) {
        expect(
          store.bindingReason,
          `store '${store.name}' hosts ${store.hosts.length} domains and must ` +
            'record why they are permanently co-deployed',
        ).toBeTruthy();
      }
    }
  });
});

describe("Invariant 1 — a domain's entities live in exactly one Store", () => {
  it('hosts every entity-owning domain in exactly one store', () => {
    const hostedIn = new Map<string, string[]>();
    for (const { store } of allStores) {
      for (const domain of store.hosts) {
        hostedIn.set(domain, [...(hostedIn.get(domain) ?? []), store.name]);
      }
    }

    for (const [domain, keys] of declaredEntityDomains()) {
      const stores = hostedIn.get(domain) ?? [];
      expect(
        stores,
        `domain '${domain}' owns ${keys.length} entities (${keys.join(', ')}) ` +
          `but is hosted by ${stores.length} stores: [${stores.join(', ')}]`,
      ).toHaveLength(1);
    }
  });

  it('hosts no domain that owns no entities', () => {
    const domains = declaredEntityDomains();

    for (const { store } of allStores) {
      for (const domain of store.hosts) {
        expect(
          domains.has(domain),
          `store '${store.name}' claims to host '${domain}', which declares no ` +
            '@entity() anywhere in packages/business',
        ).toBe(true);
      }
    }
  });
});

/**
 * Slices that keep two projections of one source store. A second projection of
 * the same source is a second consumer folding the same events into a second
 * shape, and the two can disagree about what the source said; one projection
 * per source, widened when a reader needs more, keeps a single answer.
 */
const duplicateProjections = (slices: readonly SliceDeclaration[]): string[] =>
  slices.flatMap(slice => {
    const bySource = new Map<string, string[]>();
    for (const store of slice.stores) {
      if (store.truth === 'system-of-record') continue;
      const source = store.truth.slice('projection-of:'.length);
      bySource.set(source, [...(bySource.get(source) ?? []), store.name]);
    }
    return Array.from(bySource)
      .filter(([, stores]) => stores.length > 1)
      .map(
        ([source, stores]) =>
          `slice '${slice.name}' projects '${source}' into [${stores.join(', ')}]`,
      );
  });

describe('Invariant 2 — a Store has exactly one writing Slice', () => {
  it('declares each store name under exactly one slice', () => {
    const owners = new Map<string, string[]>();
    for (const { slice, store } of allStores) {
      owners.set(store.name, [...(owners.get(store.name) ?? []), slice.name]);
    }

    for (const [store, slices] of owners) {
      expect(
        slices,
        `store '${store}' is declared by slices [${slices.join(', ')}]`,
      ).toHaveLength(1);
    }
  });

  it('gives a projection a store it is a projection of', () => {
    const names = new Set(allStores.map(({ store }) => store.name));

    for (const { store } of allStores) {
      if (store.truth === 'system-of-record') continue;
      const source = store.truth.slice('projection-of:'.length);
      expect(
        names.has(source),
        `store '${store.name}' projects '${source}', which is not declared`,
      ).toBe(true);
    }
  });

  it('keeps at most one projection of a source store per slice', () => {
    expect(duplicateProjections(SLICES)).toEqual([]);
  });

  it('catches a second projection of one source (planted)', () => {
    const base = SLICES[0] as SliceDeclaration;
    const projection = (name: string) => ({
      ...(base.stores[0] as SliceDeclaration['stores'][number]),
      name,
      truth: 'projection-of:catalog' as const,
    });
    const planted = {
      ...base,
      name: 'planted',
      stores: [projection('planted-one'), projection('planted-two')],
    };

    expect(duplicateProjections([...SLICES, planted])).toEqual([
      "slice 'planted' projects 'catalog' into [planted-one, planted-two]",
    ]);
  });
});

describe('Invariant 3 — a Slice writes only the Stores it owns', () => {
  /** Apps that bind a repository to a datastore, i.e. the `host:effect` set. */
  const datastoreApps = () =>
    readdirSync(APPS_ROOT, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !entry.name.endsWith('-e2e'))
      .filter(entry => {
        const src = join(APPS_ROOT, entry.name, 'src');
        try {
          if (!statSync(src).isDirectory()) return false;
        } catch {
          return false;
        }
        return sourceFiles(src).some(file =>
          /MongoClientLayer|MongoDatabaseLayer|makeSqlRepository|PgClient/.test(
            readFileSync(file, 'utf8'),
          ),
        );
      })
      .map(entry => entry.name);

  it('runs every datastore-bound app as a declared slice deployment', () => {
    const declared = new Set(SLICES.flatMap(slice => slice.deployments));

    for (const app of datastoreApps()) {
      expect(
        declared.has(app),
        `app '${app}' opens a datastore connection but no slice declares it as ` +
          'a deployment — it would be a writer nothing owns',
      ).toBe(true);
    }
  });

  it('declares no deployment that does not exist', () => {
    const apps = new Set(
      readdirSync(APPS_ROOT, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name),
    );

    for (const slice of SLICES) {
      for (const deployment of slice.deployments) {
        expect(
          apps.has(deployment),
          `slice '${slice.name}' declares deployment '${deployment}', which is ` +
            'not an app in this repository',
        ).toBe(true);
      }
    }
  });

  // The `host:next` / `runtime:datastore` boundary rule already fails the build
  // on a Next app importing a datastore client. This is the ownership half of
  // the same statement: a Next app owns no store, so it is in no slice.
  it('places no Next app in a slice', () => {
    const declared = new Set(SLICES.flatMap(slice => slice.deployments));

    for (const app of declared) {
      expect(
        app.endsWith('-app'),
        `'${app}' is a Next host and owns no store, so it belongs to no slice`,
      ).toBe(false);
    }
  });
});

describe('Co-deployment is recorded, and is symmetric', () => {
  it('records co-deployment on both slices sharing a process', () => {
    const byDeployment = new Map<string, string[]>();
    for (const slice of SLICES) {
      for (const deployment of slice.deployments) {
        byDeployment.set(deployment, [
          ...(byDeployment.get(deployment) ?? []),
          slice.name,
        ]);
      }
    }

    for (const [deployment, slices] of byDeployment) {
      if (slices.length < 2) continue;
      for (const name of slices) {
        const slice = SLICES.find(candidate => candidate.name === name);
        const others = slices.filter(other => other !== name);
        expect(
          [...(slice?.coDeployedWith ?? [])].sort(),
          `slices [${slices.join(', ')}] share deployment '${deployment}', so ` +
            `'${name}' must record the others in coDeployedWith`,
        ).toEqual(others.sort());
      }
    }
  });

  it('names a real slice in every coDeployedWith', () => {
    const names = new Set(SLICES.map(slice => slice.name));

    for (const slice of SLICES) {
      for (const other of slice.coDeployedWith) {
        expect(
          names.has(other),
          `slice '${slice.name}' is co-deployed with '${other}', which is not a ` +
            'declared slice',
        ).toBe(true);
      }
    }
  });
});

describe('A planned slice owns stores but runs nothing', () => {
  // Ownership can be recorded before a process exists — the invariants above
  // apply either way, which is the point. What a planned slice must not do is
  // claim a deployment: a database handle opened for a store nothing writes is
  // a persistence boundary with no contents, which is exactly what ADR 0020
  // struck `marketplace_admin` from the register for.
  it('gives every active slice at least one deployment', () => {
    for (const slice of SLICES) {
      if (slice.status !== 'active') continue;
      expect(
        slice.deployments.length,
        `slice '${slice.name}' is active but declares no deployment — either ` +
          'it runs somewhere and should say where, or it is planned',
      ).toBeGreaterThan(0);
    }
  });

  it('gives every planned slice none', () => {
    for (const slice of SLICES) {
      if (slice.status !== 'planned') continue;
      expect(
        slice.deployments,
        `slice '${slice.name}' is planned but claims deployment(s) ` +
          `[${slice.deployments.join(', ')}] — promote it to active instead`,
      ).toEqual([]);
    }
  });

  it('co-deploys nothing that does not run', () => {
    for (const slice of SLICES) {
      if (slice.status === 'active') continue;
      expect(
        slice.coDeployedWith,
        `slice '${slice.name}' is planned, so it shares no process with ` +
          `[${slice.coDeployedWith.join(', ')}]`,
      ).toEqual([]);
    }
  });
});

describe('Every business domain package is claimed by a slice', () => {
  /**
   * The domain names declared as `*_DOMAIN` constants under
   * `packages/business/ts`.
   *
   * This complements Invariant 1 rather than repeating it. That one starts from
   * `@entity()` declarations, so it cannot see a domain package that owns no
   * entities *yet* — which is exactly the state every skeleton package was in,
   * and exactly when a boundary gets decided by whoever writes the first entity.
   * This starts from the package instead.
   *
   * Not every domain package has a `domain.ts` (`authn`, `configuration` and
   * `product-configuration-management` predate the convention), so this checks
   * the ones that do rather than requiring the file.
   */
  const declaredDomainConstants = (): Map<string, string> => {
    const found = new Map<string, string>();
    for (const entry of readdirSync(BUSINESS_ROOT, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = join(BUSINESS_ROOT, entry.name, 'src', 'domain.ts');
      let text: string;
      try {
        text = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      const match = /export const [A-Z_]+ = '([^']+)'/.exec(text);
      if (match) found.set(match[1], entry.name);
    }
    return found;
  };

  it('finds the domain constants it is meant to check', () => {
    // Same guard as the entity scan: a regex that silently stops matching
    // would make the assertion below pass while checking nothing.
    expect(declaredDomainConstants().size).toBeGreaterThanOrEqual(6);
  });

  it('claims every declared domain in exactly one slice', () => {
    const claimedBy = new Map<string, string[]>();
    for (const slice of SLICES) {
      for (const domain of slice.domains) {
        claimedBy.set(domain, [...(claimedBy.get(domain) ?? []), slice.name]);
      }
    }

    for (const [domain, packageName] of declaredDomainConstants()) {
      const slices = claimedBy.get(domain) ?? [];
      expect(
        slices,
        `packages/business/ts/${packageName} declares domain '${domain}', ` +
          `which ${slices.length} slices claim: [${slices.join(', ')}]. A ` +
          'domain package with no slice is a boundary nobody has decided.',
      ).toHaveLength(1);
    }
  });

  it('claims no domain that no package declares', () => {
    const declared = new Set(declaredDomainConstants().keys());
    // Domains whose package predates the `domain.ts` convention. Invariant 1
    // still covers them, because each owns entities.
    const withoutConstant = new Set([
      'authn',
      'config',
      'product-configuration-management',
    ]);

    for (const slice of SLICES) {
      for (const domain of slice.domains) {
        if (withoutConstant.has(domain)) continue;
        expect(
          declared.has(domain),
          `slice '${slice.name}' claims domain '${domain}', which no package ` +
            'under packages/business/ts declares',
        ).toBe(true);
      }
    }
  });
});

describe('ADR 0096 — a module is an entitled domain its slice deploys', () => {
  it.each(MODULES)(
    '$domain is owned by an active slice deploying $deployment',
    ({ domain, deployment }) => {
      const owners = SLICES.filter(slice => slice.domains.includes(domain));

      expect(owners.map(slice => slice.status)).toEqual(['active']);
      expect(owners[0]?.deployments).toContain(deployment);
    },
  );

  it('lists every domain a tenant-plane store hosts', () => {
    const tenantDomains = SLICES.filter(slice => slice.status === 'active')
      .flatMap(slice => slice.stores)
      .filter(store => store.plane === 'tenant')
      .flatMap(store => store.hosts);
    const modules = MODULES.map(module => module.domain);

    expect(tenantDomains.filter(domain => !modules.includes(domain))).toEqual(
      [],
    );
  });
});

/**
 * ADR 0026 opened the action segment of a permission to per-entity verbs. That
 * removed the only thing narrowing it, so nothing but this file now connects a
 * declared verb to the grant that allows it and the class that implements it.
 *
 * Everything here reads source rather than metadata, and for a sharper reason
 * than the entity scans above: a `@useCase()` registers itself onto its entity
 * when its module evaluates, so a class nothing imports leaves the entity
 * looking as though it had no actions. A metadata-based check cannot see that
 * at all.
 */
describe('ADR 0026 — declared use cases, their grants and their implementations', () => {
  /** Verb segments that are the CRUD triple or a wildcard, not use cases. */
  const NOT_A_VERB = new Set(['read', 'write', 'delete', '*']);

  /**
   * The action segment of every permission in the grant table.
   *
   * Read from source because the grants are the one place a verb is written as
   * a literal: `business:policy` may depend only on `business:vocabulary`/`layer:utils`,
   * so `role-permissions.ts` cannot import the constant a use case derives.
   */
  // A verb is reached by a role's grant or, for the few a service makes on a
  // person's behalf — "find my order", whose caller is the storefront
  // (ADR 0076 §6) — by a line in the crossing allowlist. Either is somebody;
  // only the role table is held to naming nothing but declared verbs, since
  // most crossing lines name routes rather than verbs.
  const grantedActions = (
    { withCrossings } = { withCrossings: false },
  ): Map<string, string[]> => {
    const text = [
      'role-permissions.ts',
      ...(withCrossings
        ? ['service-crossing-permissions.ts', 'wildcard-only-permissions.ts']
        : []),
    ]
      .map(name =>
        readFileSync(
          join(BUSINESS_ROOT, 'authz-grants', 'src', 'values', name),
          'utf8',
        ),
      )
      .join('\n');
    const found = new Map<string, string[]>();
    for (const match of text.matchAll(
      /[`']\$?\{?[A-Za-z_]*\}?[^`':]*:[^`':]+:([A-Za-z*-]+)[`']/g,
    )) {
      const action = match[1];
      found.set(action, [...(found.get(action) ?? []), match[0]]);
    }
    return found;
  };

  it('finds the declarations it is meant to check', () => {
    // Same guard as every other scan here: a regex that silently stops matching
    // would make the assertions below pass while checking nothing.
    expect(declaredUseCases().length).toBeGreaterThanOrEqual(2);
    expect(grantedActions().size).toBeGreaterThanOrEqual(4);
  });

  it('declares every use case against an entity that exists', () => {
    const classes = declaredEntityClasses();
    for (const useCase of declaredUseCases()) {
      expect(
        classes.has(useCase.entity),
        `${useCase.className} declares '${useCase.key}' against ` +
          `${useCase.entity}, which is not an @entity() class under ` +
          'packages/business/ts',
      ).toBe(true);
    }
  });

  it('gives each entity at most one implementation per verb', () => {
    const byVerb = new Map<string, string[]>();
    for (const useCase of declaredUseCases()) {
      const id = `${useCase.entity}:${useCase.key}`;
      byVerb.set(id, [...(byVerb.get(id) ?? []), useCase.className]);
    }

    for (const [id, classNames] of byVerb) {
      expect(
        classNames,
        `${classNames.length} use cases implement '${id}': ` +
          `[${classNames.join(', ')}]. A verb is the third segment of one ` +
          'permission, so two implementations are one permission with two ' +
          'meanings.',
      ).toHaveLength(1);
    }
  });

  it('grants every declared verb to somebody', () => {
    const granted = grantedActions({ withCrossings: true });
    for (const useCase of declaredUseCases()) {
      expect(
        granted.has(useCase.key),
        `${useCase.className} declares the verb '${useCase.key}', which no ` +
          'ROLE_PERMISSIONS grant or crossing permission names. Nobody but ' +
          'super-admin can reach it, ' +
          'and super-admin only because *:*:* covers everything.',
      ).toBe(true);
    }
  });

  it('names on no role a verb it keeps for the wildcard alone', () => {
    const named = new Set<string>(
      Object.values(ROLE_PERMISSIONS).flatMap(grants => [...grants]),
    );
    for (const permission of Object.keys(WILDCARD_ONLY_PERMISSIONS)) {
      expect(
        named.has(permission),
        `${permission} is kept for super-admin's wildcard, and a role names ` +
          'it too: either the role should not hold it, or the line goes.',
      ).toBe(false);
    }
  });

  it('grants no verb that nothing declares', () => {
    const declared = new Set(declaredUseCases().map(useCase => useCase.key));
    for (const [action, grants] of grantedActions()) {
      if (NOT_A_VERB.has(action)) continue;
      expect(
        declared.has(action),
        `ROLE_PERMISSIONS grants '${action}' (${grants.join(', ')}), which no ` +
          '@useCase() declares. A grant for a verb that does not exist is ' +
          'either a typo or a permission left behind by a rename.',
      ).toBe(true);
    }
  });

  it('exports every use case from its package barrel', () => {
    for (const useCase of declaredUseCases()) {
      expect(
        barrelReaches(useCase.packageName, useCase.file),
        `${useCase.className} is not reachable from ` +
          `packages/business/ts/${useCase.packageName}/src/index.ts. A ` +
          '@useCase() registers itself onto its entity when its module ' +
          'evaluates, so a class no importer can reach makes the entity serve ' +
          'an empty action list — a 200 that reads as "no actions here".',
      ).toBe(true);
    }
  });
});

/**
 * An `undo` verb acts at once and puts an Undo on the toast, which runs its
 * `inverse` over the same selection (entifix ADR 0026). entifix checks at load
 * that an `undo` names an inverse; it cannot check that the inverse exists on
 * the entity or that whoever may run the verb may also run the way back, and an
 * Undo that answers 403 is a destructive act with no confirmation and no return.
 */
const undoGaps = (
  useCases: readonly UseCaseDeclaration[],
  resources: ReadonlyMap<string, string>,
  grants: Readonly<Record<string, readonly Permission[]>>,
): string[] => {
  const gaps: string[] = [];
  for (const useCase of useCases) {
    if (useCase.reversible !== 'undo') continue;
    const inverse = useCase.inverse ?? '';
    const declared = useCases.some(
      other => other.entity === useCase.entity && other.key === inverse,
    );
    if (!declared) {
      gaps.push(
        `${useCase.className} undoes '${useCase.key}' with '${inverse}', ` +
          `which ${useCase.entity} does not declare`,
      );
      continue;
    }
    const resource = resources.get(useCase.entity);
    const verb = `${resource}:${useCase.key}` as Permission;
    const back = `${resource}:${inverse}` as Permission;
    for (const [role, held] of Object.entries(grants)) {
      const may = (required: Permission) =>
        held.some(granted => permissionMatches(granted, required));
      if (may(verb) && !may(back)) {
        gaps.push(`'${role}' may ${verb} but not undo it with ${back}`);
      }
    }
  }
  return gaps;
};

describe('entifix ADR 0026 — an Undo is a verb its runner may also run', () => {
  it('finds the undo verbs it is meant to check', () => {
    // Retire/restore brand and category, unpublish/publish an offering.
    expect(
      declaredUseCases().filter(useCase => useCase.reversible === 'undo')
        .length,
    ).toBeGreaterThanOrEqual(3);
  });

  it('resolves every undo to a declared inverse its runners are granted', () => {
    expect(
      undoGaps(declaredUseCases(), declaredEntityResources(), ROLE_PERMISSIONS),
    ).toEqual([]);
  });

  it('catches an inverse the entity does not declare (planted)', () => {
    const planted: UseCaseDeclaration = {
      className: 'PlantedUC',
      entity: 'ProductBrand',
      key: 'retire',
      catalogKeys: [],
      reversible: 'undo',
      inverse: 'unretire',
      file: 'planted.ts',
      packageName: 'planted',
    };

    expect(
      undoGaps([planted], declaredEntityResources(), ROLE_PERMISSIONS),
    ).toEqual([
      "PlantedUC undoes 'retire' with 'unretire', which ProductBrand does not declare",
    ]);
  });

  it('catches a role granted the verb but not its inverse (planted)', () => {
    const useCases = declaredUseCases().filter(
      useCase => useCase.entity === 'ProductBrand',
    );

    expect(
      undoGaps(useCases, declaredEntityResources(), {
        planted: ['catalog-reference:product-brand:retire'],
      }),
    ).toEqual([
      "'planted' may catalog-reference:product-brand:retire but not undo it " +
        'with catalog-reference:product-brand:restore',
    ]);
  });
});

describe('ADR 0029 — declared events have a publisher and a legal name', () => {
  /**
   * AMQP topic semantics: `*` matches exactly one dot-separated word, `#` zero
   * or more.
   *
   * Duplicated from `matchesEventPattern` in `@entifix/core` on purpose:
   * this tool is outside the workspace's package graph and importing a library
   * from it would make the register check depend on a build — a dependency that
   * must not exist rather than one nobody got around to.
   *
   * It used to cite `SalesChannelType` as the same shape. That one was a
   * *domain* vocabulary two packages both needed, and it had a legal home once
   * somebody built it: a `business:policy` package they may both depend on
   * (#96, ADR 0056). This is not that — no package edge would make a tool
   * outside the graph able to import from inside it.
   */
  const matches = (pattern: string, name: string): boolean => {
    const walk = (
      patternWords: readonly string[],
      nameWords: readonly string[],
    ): boolean => {
      if (patternWords.length === 0) return nameWords.length === 0;
      const [head, ...rest] = patternWords;
      if (head === '#') {
        return (
          walk(rest, nameWords) ||
          (nameWords.length > 0 && walk(patternWords, nameWords.slice(1)))
        );
      }
      if (nameWords.length === 0) return false;
      return (
        (head === '*' || head === nameWords[0]) &&
        walk(rest, nameWords.slice(1))
      );
    };
    return walk(pattern.split('.'), name.split('.'));
  };

  /**
   * `<domain>.<thing>[.<state>]`, lowercase, with `*`/`#` allowed as whole
   * words. The name is the AMQP routing key verbatim, so a name a broker cannot
   * route is a subscription that silently receives nothing.
   */
  const LEGAL_NAME = /^([a-z0-9-]+|\*|#)(\.([a-z0-9-]+|\*|#))+$/;

  const allDeclared = SLICES.flatMap(slice => [
    ...slice.publishedEvents.map(name => ({ slice, name, side: 'published' })),
    ...slice.subscriptions.map(subscription => ({
      slice,
      name: subscription.event,
      side: 'subscribed',
    })),
  ]);

  it('finds the event declarations it is meant to check', () => {
    // The same guard the entity and domain scans carry: an empty register would
    // make every assertion below pass while checking nothing.
    expect(allDeclared.length).toBeGreaterThanOrEqual(10);
  });

  it('names every event in the routing grammar', () => {
    for (const { slice, name, side } of allDeclared) {
      expect(
        LEGAL_NAME.test(name),
        `slice '${slice.name}' declares ${side} event '${name}', which is not ` +
          'a lowercase dotted name. The name is used verbatim as the AMQP ' +
          'routing key, so one the broker cannot route binds a queue that ' +
          'never receives anything — and nothing errors.',
      ).toBe(true);
    }
  });

  /**
   * A subscriber with no publisher is the failure this check exists for: the
   * binding succeeds, the queue stays empty, and the consumer looks healthy
   * forever. Planned slices count, because ownership is declared before the
   * process exists (ADR 0022) — what must be on file is *who will publish it*,
   * not that something already does.
   */
  it('gives every subscribed event a slice that declares it published', () => {
    for (const slice of SLICES) {
      for (const { event: wanted } of slice.subscriptions) {
        const publishers = SLICES.filter(candidate =>
          candidate.publishedEvents.some(
            offered => matches(offered, wanted) || matches(wanted, offered),
          ),
        );

        expect(
          publishers.length,
          `slice '${slice.name}' subscribes to '${wanted}', which no slice ` +
            'declares in publishedEvents. A binding with no publisher is a ' +
            'queue that stays empty while every probe stays green.',
        ).toBeGreaterThan(0);
      }
    }
  });

  /**
   * The other direction (ADR 0068): an event published with no subscriber is
   * written, relayed and delivered to no queue — work the fleet does for
   * nobody, and a contract nobody holds the publisher to.
   */
  const unsubscribed = (slices: readonly SliceDeclaration[]) =>
    slices.flatMap(slice =>
      slice.publishedEvents
        .filter(
          offered =>
            !slices.some(candidate =>
              candidate.subscriptions.some(
                ({ event: wanted }) =>
                  matches(offered, wanted) || matches(wanted, offered),
              ),
            ),
        )
        .map(offered => `${slice.name} publishes ${offered}`),
    );

  it('gives every published event a slice that subscribes to it', () => {
    expect(unsubscribed(SLICES)).toEqual([]);
  });

  it('catches a publication nobody subscribes to (planted)', () => {
    const planted = {
      ...(SLICES[0] as SliceDeclaration),
      name: 'planted',
      publishedEvents: ['planted.unheard'],
      subscriptions: [],
    };

    expect(unsubscribed([...SLICES, planted])).toEqual([
      'planted publishes planted.unheard',
    ]);
  });

  it('subscribes no slice to its own events', () => {
    for (const slice of SLICES) {
      for (const { event: wanted } of slice.subscriptions) {
        const own = slice.publishedEvents.some(
          offered => matches(offered, wanted) || matches(wanted, offered),
        );
        // `transaction` consuming marketplace-admin's `transaction.*` is the
        // shape to protect: a slice that both publishes and consumes a name is
        // usually a copy-paste, and it makes the register unable to say which
        // way an event actually flows.
        expect(
          own,
          `slice '${slice.name}' both publishes and subscribes '${wanted}'. ` +
            'The register then cannot say which slice a consumer depends on.',
        ).toBe(false);
      }
    }
  });

  /**
   * The half of a subscription that is not "what do I want" but "what happens
   * when I cannot have it". Delivery policy is declared here rather than left
   * to the adapter's defaults, because a consumer that silently discards a
   * failed message looks identical to one that never received it
   * (ADR 0030).
   *
   * `maxAttempts` is bounded on both sides on purpose: 0 would dead-letter a
   * message the broker has not yet tried, and the ceiling is the **fleet
   * delivery budget** (ADR 0064). A consumer handler never retries in process
   * — redelivery is its only retry — so attempts × deliveries is the delivery
   * limit itself, and no subscription may spend more than the budget.
   */
  it('gives every subscription a delivery policy', () => {
    for (const slice of SLICES) {
      for (const subscription of slice.subscriptions) {
        expect(
          SUBSCRIPTION_MODES.includes(subscription.mode),
          `slice '${slice.name}' subscribes '${subscription.event}' in mode ` +
            `'${subscription.mode}', which is not one of ` +
            `${SUBSCRIPTION_MODES.join(' | ')}.`,
        ).toBe(true);
      }
    }
    expect(deliveryBudgetProblems(SLICES)).toEqual([]);
  });

  it('refuses a subscription over the fleet delivery budget, or under one delivery', () => {
    const planted = (maxAttempts: number) =>
      ({
        name: 'planted',
        subscriptions: [{ event: 'order.placed', maxAttempts }],
      }) as unknown as SliceDeclaration;

    expect(
      deliveryBudgetProblems([planted(6), planted(0), planted(2.5)]),
    ).toHaveLength(3);
    expect(
      deliveryBudgetProblems([planted(FLEET_DELIVERY_BUDGET), planted(1)]),
    ).toEqual([]);
  });

  // ADR 0030 built the vocabulary and withheld the field until #178 gave it a
  // mechanism. The check is the point of the field: an idempotency assumption
  // that lives only in a reviewer's head is the one the third consumer inherits
  // without knowing it was ever made.
  it('makes every subscription answer how it survives a redelivery', () => {
    for (const slice of SLICES) {
      for (const subscription of slice.subscriptions) {
        expect(
          DEDUPE_STRATEGIES.includes(subscription.dedupe),
          `slice '${slice.name}' subscribes '${subscription.event}' with ` +
            `dedupe '${subscription.dedupe}', which is not one of ` +
            `${DEDUPE_STRATEGIES.join(' | ')}. Delivery is at-least-once, so ` +
            'every consumer has an answer to a redelivery.',
        ).toBe(true);
      }
    }
  });

  it('makes a `natural` consumer state why it is idempotent', () => {
    for (const slice of SLICES) {
      for (const subscription of slice.subscriptions) {
        if (subscription.dedupe !== 'natural') continue;

        expect(
          (subscription.dedupeReason ?? '').trim().length > 0,
          `slice '${slice.name}' subscribes '${subscription.event}' with ` +
            'dedupe `natural` and no reason. Natural idempotency is a property ' +
            'of the handler that nothing else checks, and the next edit to it ' +
            'can remove the property without touching this declaration — so ' +
            'the claim has to be written down where it can be re-read.',
        ).toBe(true);
      }
    }
  });

  // A broadcast queue is anonymous and exclusive: its name is server-generated
  // and changes on every reconnect, so there is no durable consumer identity to
  // key a claim on. A claim scoped to a name that will not exist next boot
  // dedupes nothing while reading as though it does.
  it('keeps `inbox` off a broadcast subscription', () => {
    for (const slice of SLICES) {
      for (const subscription of slice.subscriptions) {
        if (subscription.dedupe !== 'inbox') continue;

        expect(
          subscription.mode,
          `slice '${slice.name}' subscribes '${subscription.event}' in mode ` +
            "'broadcast' with dedupe 'inbox'. A broadcast queue is anonymous " +
            'and dies with its connection, so it has no durable name to claim ' +
            'against — and every replica is *meant* to process the event.',
        ).toBe('work');
      }
    }
  });
});

/**
 * ADR 0031 — the reader that makes `GET /api/$service` worth serving.
 *
 * `tools/fleet-map.mjs` needs an address per deployment, and an address is not
 * something a `SliceDeclaration` carries. That table is therefore a second place
 * a deployment is named, so it is checked here rather than trusted: a slice
 * promoted to `active` whose process is missing from it would simply never be
 * walked, and the diff would pass by looking at nothing.
 */
describe('ADR 0031 — every running deployment has an address to describe itself', () => {
  it('finds the fleet table it is meant to check', () => {
    expect(FLEET.length).toBeGreaterThan(0);
  });

  it('gives every active slice deployment an entry in the fleet table', () => {
    const known = new Set(FLEET.map(entry => entry.project));

    for (const slice of SLICES) {
      if (slice.status !== 'active') continue;
      for (const deployment of slice.deployments) {
        expect(
          known.has(deployment),
          `slice '${slice.name}' runs as '${deployment}', which is not in ` +
            "`tools/slices/src/fleet.ts`'s FLEET table. " +
            '`pnpm run dev-infra:map` ' +
            'would never walk it, so the declared-vs-observed diff would pass ' +
            'by never asking that process anything.',
        ).toBe(true);
      }
    }
  });

  it('lists no fleet entry that no active slice deploys', () => {
    const deployed = new Set(
      SLICES.filter(slice => slice.status === 'active').flatMap(
        slice => slice.deployments,
      ),
    );

    for (const entry of FLEET) {
      expect(
        deployed.has(entry.project),
        `\`tools/slices/src/fleet.ts\` walks '${entry.project}' on ` +
          `:${entry.port}, ` +
          'but no active slice declares it as a deployment.',
      ).toBe(true);
    }
  });

  it('binds each fleet entry to its own port', () => {
    const ports = FLEET.map(entry => entry.port);

    expect(
      new Set(ports).size,
      `two fleet entries share a port: ${ports.join(', ')}`,
    ).toBe(ports.length);
  });

  /**
   * The matcher the diff compares a declaration against an observation with.
   * A declaration carries `transaction.*`; what a process emits is
   * `transaction.completed`, so a string comparison would report every wildcard
   * publisher as undeclared and the check would be noise from the first run.
   */
  it('matches an observed event name against a declared pattern', () => {
    expect(matchesPattern('transaction.*', 'transaction.completed')).toBe(true);
    expect(matchesPattern('transaction.*', 'transaction.a.b')).toBe(false);
    expect(matchesPattern('catalog.published', 'catalog.published')).toBe(true);
    expect(matchesPattern('catalog.published', 'catalog.retired')).toBe(false);
    expect(matchesPattern('catalog.#', 'catalog.a.b')).toBe(true);
  });
});
