# Entifix — entities and the Effect-agnostic use-case

> **Status (2026-11, entifix 0.23.4)** — `@entifix/core`, `@entifix/business`,
> `@entifix/rest`, `@entifix/mongo`, `@entifix/react-controls` and
> `@entifix/react-integration` are implemented and installed from the registry.
> The `load`, `get`, `save` and `delete` use-cases run end-to-end over both REST
> and Mongo. To-one links (`EntityLink`) are resolved on both
> web and backend; to-many (`EntityCollectionLink`) is modeled and deserialized
> but only served as foreign keys so far. The React side now renders through
> `EntityTable`, which builds its columns from the accessor metadata; its filter
> and sort panels are wired end-to-end into the load request over the **RSQL
> query protocol** (§6), from the browser to Mongo. Filtering on links is not
> supported yet. An authored record carries a `revision`, and a stale save
> answers `409` (§4).

Entifix is a small entity framework whose entire purpose is to let a **single
use-case** run in any environment. It reaches that goal by combining two ideas:
**decorator-described entities** (so any adapter can read/write an instance
generically) and **[Effect](https://effect.website) dependency injection** (so a
use-case declares what it needs without importing what provides it).

## 1. Entities describe themselves

An entity is a plain class decorated with `@entity()` and `@accessor()`
(`@entifix/core`). The decorators register metadata on `MetaEntity` /
`MetaAccessor` via the stage-3 `Symbol.metadata` protocol; free functions read it
back:

```ts
@entity({ domain: 'product-configuration-management', key: 'product' })
export class Product implements Entity {
  #id?: EntityId;
  #code!: string;
  #brand = new EntityLink(ProductBrand); // relation, pre-initialized

  @accessor({ type: 'id' }) get id() {
    return this.#id;
  }
  set id(v) {
    this.#id = v;
  }
  @accessor({ type: 'string', label: 'Code' })
  get code() {
    return this.#code;
  }
  set code(v) {
    this.#code = v;
  }
  @accessor({ type: 'link', label: 'Brand' })
  get brand() {
    return this.#brand;
  } // read-only link accessor
}

extractMetaEntity(Product).key; // → 'product'  (collection / route name)
extractMetaAccessors(Product); // → [{ name:'id', kind:'getter', ... }, ...]
```

This metadata is what makes an adapter **generic**: given only the constructor,
it derives the collection/endpoint name (`key ?? name`) and the field list
(`alias ?? name`, skipping `hidden`). No entity-specific adapter code is needed.

**An entity only a flow writes says so: `@entity({ creatable: false })`.** A list
offers "New" when the entity is creatable _and_ the caller's served actions
include `write` — and `super-admin`'s `*:*:*` includes every `write`, so an
order, a payment, a shipment, a hold or a settlement line would otherwise open a
form for a record nobody types in. It is presentation only; the route's own
guard is still what refuses the write
([entifix 0026](https://github.com/r10c-technologies/entifix/blob/v0.22.2/docs/adr/0026-actions-hierarchy-overflow-and-destructive-verbs.md)).

**Authorization reads the same metadata.** A permission is
`` `<domain>:<entityKey>:<action>` ``, so `permissionForEntity(Product, 'read')`
(`@entifix/authz`) resolves to
`product-configuration-management:product:read` from the `@entity()` options
alone. Making a new entity guardable therefore needs no new vocabulary anywhere —
the same trick as `filterable`/`sortable` doubling as the server-side query
allowlist. See
[ARCHITECTURE.md → Authorization](./ARCHITECTURE.md#authorization-role-aspects--permissions).

### Presentation metadata

`@accessor()` also carries what generic UI needs to render a member without
knowing the entity: `type` (`MetaAccessorType`: `string | number | boolean | date
| enum | id | link | linkCollection | composition | scalarCollection`), `label`,
`sortable`, `filterable`,
`order`, `enumValues`, `linkLabelProperty`, `linkSearchProperty`,
`linkSerialization`, `childType`, `readonly`, and `required`. All are
optional — annotate what the UI should not have to guess. `required` and
`readonly` are what a form reads: `required` blocks submit while the field is
empty, `readonly` disables its input (the member still shows). On a relation,
`required` means "a key must be held" — the format of a foreign key is the
service's business, not the form's.

⚠️ **A server-owned but client-visible member must not be
`@accessor({ readonly })`.** The flag drops the member from serialization
**and** deserialization, so a read-only audit stamp would never reach the UI
either. Leave it writable, have the handler overwrite it from the verified
principal (as a save owns the id), and hide the input with an
`<EntityField … hidden />` slot. The same applies to `required`: `hiddenFields`
hides the input and **not its validation rule**, so a hidden required member
fails validation with no field to show it on, and Save does nothing and says
nothing.

**Where a member is drawn is `display`, never `hidden`** (entifix 0.23.20,
#783). `display: 'none'` keeps the member travelling both ways and draws it
nowhere — no form field, no column, no detail-grid cell: a storage key, a
digest, an id another member already names. `display: 'whenSet'` draws it once
it holds a value and leaves it out of a record being read until then: a
courier, a payment's confirmation, a fiscal document. A list view's
`hiddenColumns` may not name a `none` member, which is no column to hide.
`unit: 'percent' | 'byte'` prints a `number` beside its unit, honouring a fixed
`scaled` scale: a rate in basis points is `{ scaled: { scale: 2 }, unit:
'percent' }`.

The three `link*` options are what make a relation editable without bespoke code:
`linkLabelProperty` (default `name`) is what a target reads as,
`linkSearchProperty` (default: the label one) is what a picker filters on — it
must be `filterable` on the **target** entity, since that metadata is also the
server-side allowlist — and `linkSerialization` (`'id'` by default, or
`'embedded'`) is the shape the relation writes back as. That last one belongs on
the entity because the serializer inlines whatever link `isLoaded`: without a
declaration, the wire shape would depend on whether the UI happened to hold the
target.

`describeEntityColumns(Ctor, sample?)` resolves them into `EntityFieldDescriptor[]`
— the contract generic UI builds itself from: a table's columns (`EntityTable`)
and now a form's fields (`EntityForm`). It keeps getter-kind, non-`hidden`
accessors (unlike serialization it _keeps_ `readonly` ones: a read-only member is
still displayable, and the descriptor surfaces `readonly`/`required` for the
form), fills a label by humanizing the name, defaults `sortable`/`filterable` on
for scalars and off for `id`/links, and infers an undeclared `type` from the
optional sample row (`EntityLink` → `link`, `Date` → `date`, `typeof` →
number/boolean, else `string`). Declared always beats inferred.

### Serialization is shared and transport-agnostic

`@entifix/core` owns the (de)serializer, so REST and Mongo round-trip the
identical wire shape:

- `deserializeSingleEntity(Ctor, plain)` — `new Ctor()`, then for each writable
  getter assign the raw value; link accessors are populated in place.
- `serializeEntity(Ctor, instance)` — the inverse: walk the getters, emit
  `alias ?? name`, collapse links (see below), omit `undefined`.

Because both live in core, a document written by the Mongo `save` adapter reads
back through the same code the REST client uses on the browser.

## 2. Links model relations two ways

A raw payload can express a relation as a **foreign key** (just the id) or as
**embedded data** (the full object inline). `EntityLink<T>` /
`EntityCollectionLink<T>` capture both and resolve lazily:

- deserialize: an object → deserialized instance (`isLoaded`); a scalar → stored
  as the link id.
- serialize: `isLoaded` → embedded object; otherwise → the scalar id.

Resolution is itself an Effect, and the resolver is **injected** so links stay
environment-agnostic. Because `core` may not depend on `business`, `EntityLink.reload`
takes the resolver as an argument (a core interface) rather than reading a tag:

```ts
export interface EntityLinkResolver {
  resolve<T extends Entity>(Ctor: EntityConstructor<T>, id: EntityId): Effect<T, EntifixError>;
}
link.reload(resolver); // fetches + caches the target
```

### Writing a relation back: `applyEntityLinks`

The inverse of resolution. A form's draft is `Record<string, string>` — it has to
stay JSON, because a workspace tab autosaves it — so a relation is held as its
foreign key, and an id alone cannot express the embedded shape. Two pieces close
that gap, both pure and in `core`:

- **`applyEntityLinks(instance, descriptors, values, selection?)`** writes every
  `link` member of a freshly built entity, following each one's declared
  `linkSerialization`: `embedded` gets the picked instance (`setValue`, so the
  serializer inlines it), `id` gets only the key (`setId`) **even when the instance
  is at hand**. An empty draft value clears the link.
- **`selection`** (`EntityLinkSelection`, keyed by accessor name) is the sidecar
  holding those instances — seeded from a record's already-materialized links by
  `seedEntityLinkSelection`, extended by each pick, and refilled from an id by
  `useEntityForm`'s `hydrateLink`. It is a _cache_ and it is **not persisted**, so
  a restored draft arrives holding ids and nothing else.

An `embedded` member reaching `applyEntityLinks` with an id and no instance
**throws** rather than falling back to the `id` shape. That fallback is what made
two saves of one unchanged form put different things on the wire either side of a
refresh; the wire shape is metadata, not a function of what the UI happens to
hold. The caller resolves the id first — `EntityLinkSource.selected.entity`
carries the whole target out of the lookup that was already running for the label
— and `EntityForm` disables Save while any source is still resolving, so the
throw is a developer-facing contract rather than something a user can reach. See
[ADR 0032](./adr/0032-what-may-live-in-an-autosaved-draft.md).

`linkCollection` members are left untouched — the to-many editor is a follow-up,
and that is the branch where `setIds`/`setValues` will land.

The browser half of this (the two-mode picker, the source port) is in
[FRONTEND.md → Editing a relation](./FRONTEND.md#editing-a-relation).

### The third shape: a member that _owns_ its collection

A `link` and a `linkCollection` are **association** — the target exists on its
own, is picked from records that are already there, and saves as a second write.
`composition` is the other relation UML names: rows that have no life outside
the record holding them and go out in the **same** write. An order's lines, an
invoice's items ([ADR 0034](./adr/0034-composition-metadata.md)).

```ts
@accessor({ type: 'composition', childType: () => OrderItem })
get items(): readonly OrderItem[] { … }
```

Four things that follow, none of them obvious.

**A child is described by its accessors, not by being an `Entity`.**
`@accessor()` writes to its own class's metadata bag with no help from
`@entity()`, so a child needs neither a domain, a key nor an `id` —
`OrderItem` is a value class, and `describeEntityColumns` walks it with the
same code that walks an entity. `childType` is a **thunk** so the two modules'
evaluation order stays irrelevant.

**The serializer flattens each row through the child's own accessors**, in both
directions. It has to: a child's state lives in its private fields, so passing
the array through untouched would write `[{}, {}]` and the rows would silently
never persist. A child's `alias` is its storage column exactly as an entity's is
— so `quantity` can persist as `qty` and there is still no mapping layer — and
serialization reads a plain object as happily as an instance, which keeps a
fixture or a hand-built command payload producing the same document.

**A collection is never sortable or filterable, and declaring otherwise
throws.** `describeEntityColumns` raises `EntifixBuildError` rather than
clamping, because this descriptor is also the server-side RSQL allowlist and an
array compared as a scalar does not fail — it matches nothing, so the symptom
would be an empty result page. `scalarCollection` (a bare `string[]`,
`Membership.roleIds`) is held to the same rule; what makes it a separate type is
that it has a **lossless string form**, so it round-trips through the string
draft as a comma list while a composition has no string form at all.

**Detail is same-store, same-slice.** One write means one transaction, and
[planes](./_shared/planes.md) sends a cross-domain write through a flow and
never through one transaction. A child in another store is not a master-detail
form, it is a flow. The metadata cannot check this — `childType` names a class,
not a store — so it is a review rule.

The editor is not built: a composition member renders read-only in a form and as
a row count in a table, deliberately, because a disabled text box holding
`[object Object]` is worse than an honest absence.

### Rebuilding the whole entity: `reconstructEntity`

`applyEntityLinks` writes the relations; **`reconstructEntity(Ctor, values,
{ existing?, selection? })`** writes everything and calls it for the relation
half. It is the last hand-written part of an entity form, derived from the same
metadata as the fields:

```ts
onSubmit: values => onSave(reconstructEntity(ProductBrand, values, { existing: entity }));
```

Four things it decides, none of them obvious:

- **Construction is zero-argument** — `new Ctor()`, then assignment through the
  setters, the shape `buildEntityInstance` already uses to rebuild a record off
  the wire. Entities default their constructor parameters and a required member
  is filled by its setter a moment later, so required-ness stays one fact (the
  `@accessor({ required })` flag) instead of a second list of argument names that
  nothing verifies. Constructing first also hands `describeEntityColumns` a
  sample, which is how an undeclared relation is still recognized as one.
- **`existing` supplies the id and nothing else.** Every other member comes from
  the draft, which was seeded from the record — so the create/update distinction
  lives here once rather than as a `target.id = entity?.id` line per form.
- **The coercion is the exact inverse of the form layer's `seedFieldValue`**, and
  the two must agree or a member seeded from a record and submitted untouched
  comes back changed. `''` reads as `undefined`, except that `boolean` is decided
  first (`raw === 'true'`) because a cleared checkbox drafts as `''` and means
  `false`, and `number` checks empty first because `Number('')` is `0`. Both
  disagreements survive validation and reach the service, so the round trip is
  pinned by a fixed-point spec in `@entifix/react-integration` — the only package
  that can import both halves.
- **Read-only members are skipped**, unlike the column list: a form still shows
  one, it just cannot write it back.

A form that genuinely needs a custom rebuild simply does not call it.

## 3. Effect makes the use-case agnostic

This is the crux. A use-case never receives a repository or a resolver as an
argument or an import — it **yields a `Context.Service`**, and Effect tracks that
requirement in the type. `@entifix/business` defines the tags
(`EntityRepositoryTag`, `EntityLoadRequestTag`, `EntityIdTag`,
`EntityLinkResolverTag`) and the factories:

```ts
export const loadProductsUCFactory = () =>
  Effect.gen(function* () {
    const repository = yield* EntityRepositoryTag; // ← required, not imported
    const loadRequest = yield* EntityLoadRequestTag;
    const resolver = yield* EntityLinkResolverTag;

    const page = yield* repository.load<Product>(loadRequest);
    yield* Effect.forEach(page.items, product => (product.brand.isLoaded ? Effect.void : product.brand.reload(resolver)), { concurrency: 'unbounded', discard: true });
    return page;
  });
```

The type of this Effect is
`Effect<EntityPage<Product>, EntifixError, EntityRepositoryTag | EntityLoadRequestTag | EntityLinkResolverTag>`.
That `R` channel is a **compile-time contract**: the program will not typecheck
until every tag is provided. There is no reflection, no runtime container, no
"cannot resolve dependency" at startup — a missing adapter is a red squiggle.

### Providing the tags at the edge

Only the composition root knows the environment, and it discharges the tags:

```ts
// Web (a Next page)
loadProductsUCFactory().pipe(
  Effect.provideService(EntityLoadRequestTag, { page, pageSize }),
  Effect.provide(productRestContext),                       // EntityRepositoryTag ← REST
  Effect.provide(useEntityLinkResolver(cfg, [[ProductBrand, brandRest], ...])),
);

// Backend (marketplace-admin-service route)
loadProductsUCFactory().pipe(
  Effect.provideService(EntityLoadRequestTag, { page, pageSize }),
  Effect.provideService(EntityRepositoryTag, makeMongoRepository(db, Product)),
  Effect.provide(makeMongoLinkResolver(db, [ProductBrand, ProductCategory])),
);
```

Same use-case, same links, same serializer — **only the four lines at the edge
change**. Swapping REST for Mongo (or later a cache) is a composition-root edit;
the business logic is untouched. That is the whole point of entifix.

### A named verb is a class: `@useCase()`

The factories above are anonymous — they carry no key, no label and no
permission of their own, which is why entifix generated UI from entities alone.
A verb beyond the `read`/`write`/`delete` triple is declared instead as a
**class**, because stage-3 decorators apply to classes, methods, fields and
accessors and never to a standalone function
([ADR 0026](adr/0026-the-use-case-descriptor-and-served-entity-metadata.md)):

```ts
@useCase({
  entity: UserIdentity,
  key: 'revoke-sessions',
  binding: 'entity',                     // 'entity' | 'collection' | 'unbound'
  placement: 'context-independent',      // where a surface puts it
  labelKey: 'entity:user-identity.useCases.revokeSessions',
  confirm: { tone: 'destructive', messageKey: '…revokeSessionsConfirm' },
  reversible: 'confirm',                 // or 'undo' with `inverse: '<verb>'`
})
export class RevokeUserSessionsUC {
  static run() {
    return Effect.gen(function* () { … });  // tags, exactly as above
  }
}

export const REVOKE_SESSIONS = permissionForUseCase(RevokeUserSessionsUC);
```

Five things follow, and each has bitten:

- **A destructive verb states how it is taken back.** A destructive `confirm`
  without `reversible` throws when the module loads, so a missing one stops a
  service at boot. `undo` acts at once and puts Undo on the toast,
  which runs `inverse` over the same selection (retire → restore, unpublish →
  publish); `confirm` asks first, for what nothing reverses (a refund, a revoked
  session). `@r10c/slices` fails an `inverse` the entity does not declare, or one
  a role holding the verb is not granted — an Undo that answers 403 is a one-click
  destructive act.

- **`placement` is not derivable from `binding`.** An entity-bound action can be
  determining (a footer "Publish" that finalizes the page) or
  context-independent (a toolbar action available whenever a record is open).
- **Every human-readable member is a catalog key**, never copy —
  `react/jsx-no-literals` fails the build on a string written into JSX, so a
  descriptor carrying a sentence could not be rendered. `keywordsKey` is a key
  rather than a `string[]` so an English term reaches a Spanish command.
- **Write the descriptor inline.** `@useCase({ ...DESCRIPTOR })` compiles and
  makes the source scan in `@r10c/slices` stop seeing the declaration, which
  turns every invariant below into a vacuous pass.
- **Export the class from its package barrel.** A `@useCase()` registers itself
  onto its entity when its module evaluates, so a class nothing can import
  leaves `describeEntityUseCases` returning `[]` — an entity that silently reads
  as having no actions. `@r10c/slices` fails the build on it, along with a verb
  no `ROLE_PERMISSIONS` grant names, a grant naming a verb nothing declares, and
  two implementations of one verb.

`saveUCFactory`, `deleteUCFactory`, `getUCFactory` and `loadUCFactory` stay plain
functions. They are not use cases in this sense — they _are_ the CRUD triple.

`permissionForUseCase` has a second, two-argument form
(`permissionForUseCase(UserIdentity, 'revoke-sessions')`) for a caller holding
only the entity. Prefer the one-argument form: it is what keeps the verb string
written once. The grant table is the exception and has no choice —
`business:policy` may not import a domain package, so it repeats the literal and
the source scan is what keeps the two in step.

## 4. Adapter contract, precisely

```ts
interface EntityRepository {
  get<T extends Entity>(id: EntityId): Effect<T, EntifixError, ConfigurationRepositoryTag>;
  load<T extends Entity>(req: EntityLoadRequest<T>): Effect<EntityPage<T>, EntifixError, ConfigurationRepositoryTag>;
  save<T extends Entity>(entity: T): Effect<T, EntifixError, ConfigurationRepositoryTag>;
  delete<T extends Entity>(idOrEntity: EntityId | T): Effect<void, EntifixError, ConfigurationRepositoryTag>;
}
```

- **REST adapter** builds the endpoint from `key`, fetches, deserializes; it
  reads its base URL from the `ConfigurationRepositoryTag` store.
- **Mongo adapter** — `makeMongoRepository(db, Ctor)` closes over the connected
  `Db` and the constructor, so each method's Effect requires _nothing_ (`R = never`,
  assignable to the interface). It translates `EntityFiltering`/`EntitySorting`/
  pagination to a Mongo query (`filter-translator`), then reuses the shared
  (de)serializer. `MongoDatabaseLayer` provides the connection as a scoped Layer
  (closed on shutdown); `makeMongoLinkResolver` builds an `EntityLinkResolver`
  from the same adapters.
- **SQL adapter** — `makeSqlRepository(sql, Ctor)` (`@entifix/sql`)
  is the relational mirror, and it is short for the same reason the Mongo one is:
  `serializeEntity` already emits a **flat record keyed by `alias ?? name`**, which
  for a scalar entity _is_ a table row. **So an accessor's `alias` is the column
  mapping** — there is no table/column mapping layer, and none is needed. Table
  name follows the same `key ?? class name` rule. v1 handles flat scalar entities:
  embedded links and `linkCollection` have no single-column form.

  `sql-filter-translator` mirrors `filter-translator` but emits **parameterized**
  `effect/sql` fragments — column identifiers go through `sql(name)`, which the
  compiler quotes, and are validated against the entity's own
  `filterable`/`sortable` allowlist (`allowedDescriptors`) **before** interpolation.
  Two dialect assumptions, stated so a future MySQL/SQLite adapter knows what to
  override: `ILIKE` over `translate(column, …)` for matching that ignores case
  and accents, and `COUNT(*)::int` for the total.
  The client must not be configured with `transformResultNames` — `alias` is
  already the mapping and a second one would fight it.

  Its unit suite asserts on **compiled SQL** (`[sql, params]`) through a fake
  driver. The shared `describeEntityRepositoryContract` needs a real engine, so it
  runs against real Postgres rather than in the unit gate — the same treatment the
  driver connection Layers get.

**Counting is a port beside the repository, never a method on it.**
`EntityFacetCounter.count(queries)` answers how many records hold each value of a
member, each member under its own filtering, so a disjunctive filter panel is one
call; `EntityFacetCounterFactoryTag` opens it per request as the repository
factory does, and `makeEntityFacetRoutes` mounts `GET <entity>/$facets` only on a
host that binds it. Only a `filterable` member may be counted. r10c's single-Mongo
fleet layer binds the factory beside the repository factory, so any such service
can count what it can load
([entifix ADR 0012](https://github.com/r10c-technologies/entifix/blob/v0.23.14/docs/adr/0012-facet-counts-are-a-port-of-their-own.md)).

Failures are typed values with a family, a category and a registered `code`
([entifix ADR 0013](https://github.com/r10c-technologies/entifix/blob/v0.23.14/docs/adr/0013-failures-are-typed-values-decided-at-the-shell.md)):
match them with `Failure.isCategory` / `isFamily` / `isTag`, never `instanceof`.
The old `EntifixError` tree — `EntifixConnError`, `EntifixBuildError`,
`EntifixLogicError` — still exists while entifix #126 removes it, and an
`EntifixError` reaching a consumer is classified transient.

### A save names the revision it read

An entity a person edits declares `@accessor({ type: 'revision' })` on a member
named `revision`, and the generic `save` becomes a conditional write on it
([ADR 0079](./adr/0079-a-published-specification-is-versioned-and-a-save-names-the-revision-it-read.md) §4,
[entifix ADR 0032](https://github.com/r10c-technologies/entifix/blob/v0.23.14/docs/adr/0032-a-save-names-the-revision-it-read.md)):

- **The check.** An update carries the `revision` it read; the store writes only
  where the stored value still equals it, and increments it. A mismatch is
  `StaleRevision` — `409`, code `staleRevision`, carrying the `current` record.
  An update with no `revision` is `400 invalid` at `/data/revision`, never a
  silent overwrite. `save` is no longer an upsert. The member is optional and
  may not be `required`, `sortable`, `filterable`, `hidden` or `readonly`.
- **Retries.** Generic create and update are idempotent `'edge'`, so a service
  serving them binds `IdempotencyStoreTag` and a client sends `Idempotency-Key`;
  a save that landed but lost its answer replays instead of answering `409` to
  itself. config-service is the SQL case: its own idempotency table, retained
  for `idempotency.retentionMs`.
- **A verb moves the revision too.** A hand-written write — the offering's
  publish transition in `catalog/mongo`'s `offering-catalog.ts` — uses
  `$set` with `bumpRevision.mongo` (or `bumpRevision.sql`), so an open form on
  that record goes stale rather than overwriting the move.
- **Seeds start at `revision: 1`** through `revised()` in
  `@r10c/shells-effect-service`'s `seed-collection.ts`; a stored record with no
  revision could never be updated. A SQL table needs `revision integer NOT NULL`.
- **The form.** `makeEntityCrud` wires the conflict alert — the typed input is
  kept, with _keep mine_ (retry at `current`'s revision) and _load current_. A
  host rendering `EntityForm` directly passes `onKeepMine` and `onLoadCurrent`
  itself, as the agreement and configuration forms do.
- **Which records.** `tools/slices/src/revision.spec.ts` lists every `@entity()`
  as authored (declares a revision) or excluded with its reason — quantities and
  ledgers (ADR 0010), status moves that keep one conditional write, and the
  auth, party and access records sign-in and provisioning write. A new entity in
  neither list fails the build.

### The envelope is the message

Every message on the wire is an `EntifixEnvelope`: `{ meta, data }`, built in
`@entifix/core` (`src/envelope/make-envelope.ts`) and therefore transport-free —
the same shape goes over HTTP, over the bus, and into a test double.

`meta.type` names a registered message — `entity`, `entityCollection`,
`entityPage`, `event`, `entityMetadata`, `flowAccepted` and the rest of the open
registry — and `meta.entity` is the
**routing label**: `key ?? class name`, resolved by `envelopeEntityName` — the
identical resolution the REST adapter uses to build an endpoint and the Mongo
adapter uses to pick a collection. One rule, three consumers, so a renamed `key`
cannot move the endpoint without moving the envelope with it.

`meta.entity` is **optional**, and only bus messages leave it out: a message
about a settlement _run_ has no entity to name, and what a message _is_ lives in
`meta.event.name` instead (ADR 0029).

Six builders wrap the shared serializer, which is why a route never hand-rolls a
payload:

| Builder                        | `meta.type`        | `data`                        |
| ------------------------------ | ------------------ | ----------------------------- |
| `makeEntityEnvelope`           | `entity`           | one serialized entity         |
| `makeEntityCollectionEnvelope` | `entityCollection` | serialized entities           |
| `makeEntityPageEnvelope`       | `entityPage`       | `{ items, total, request }`   |
| `makeEntityMetadataEnvelope`   | `entityMetadata`   | `{ actions, useCases }`       |
| `makeEventEnvelope`            | `event`            | a bus message's payload       |
| `makeEnvelope`                 | any                | a caller-defined `data` shape |

`makeEntityMetadataEnvelope` is the odd one: it serializes nothing, because its
`data` describes the **class** rather than any instance of it. That document is
what `GET /api/<entity>/$metadata` answers — the CRUD actions and the declared
use-case verbs this caller holds, already filtered against the verified
principal, so a UI renders it without re-deciding anything (ADR 0026).

`makeEnvelope` is the escape hatch for payloads that are **not** serialized
entities — a `command` carries a shape the transactions layer defines, so it
cannot go through the entity builders. It still takes an `entity` label, because
routing does not stop applying just because the body is not an entity.

`makeEventEnvelope` is the bus's builder, and it is the one that splits
differently. Everything about the **message** goes to `meta.event` — `name`
(also the AMQP routing key), `id` (the deduplication key), `source` (the emitting
slice), `at`, and an optional `correlationId`; everything about the
**occurrence** stays in `data`. So a consumer never digs into metadata to find
its own domain object, and never digs into the payload to find the routing key.
`decodeEnvelope` validates that block rather than defaulting it: a message
with no `name` cannot be routed and one with no `id` cannot be deduplicated, so
both fail loudly the way a half-populated entity does. It also decodes `data`
against the Schema its contracts package registered for that name, so a
consumer reads a typed payload rather than casting one
([ADR 0068](adr/0068-one-outbox-ordered-per-aggregate.md)).

Two envelope arms, one contract. The HTTP arm is unchanged by any of this. It
used to carry a wart — one `transactionEvent` discriminant over the `202` body,
the transaction record and the event type — and #176 split it into
`transactionAccepted` and `transactionRecord`. `readEnvelope` validates the
discriminant and then **casts**, so a name meaning three shapes asserted nothing:
the browser's accept-shape check on the `202` passed on any of them.

`event.id` being the deduplication key is what makes a consumer-side **inbox**
the symmetric half of the outbox: the consumer claims that id in the same
storage transaction as its side effect, exactly as the producer writes its
outbox entry in the same transaction as the entity. Delivery is at-least-once in
both directions, so each end owns one unique index. The inbox is decided and not
yet built ([ADR 0030](adr/0030-failure-retry-and-quarantine-on-the-bus.md),
#178); until it exists, every consumer on the bus has to be naturally
idempotent, which both of today's are.

Optional `meta.links` carry `EntifixEnvelopeLink`s, which is how a `202` points
at the transaction it started.

## 5. The React side

`@entifix/react-integration` runs a use-case against an adapter context inside a
component: `useDataLoading({ uc, ctx })` executes the Effect and exposes
loading/data/error; `useEntityLinkResolver(configStore, registrations)` builds the
resolver context at the page level. The page is the composition root; the organism
and the use-case never learn the transport.

`@entifix/react-controls` provides the UI, split in two: entity-agnostic
primitives (`Table`/`TableRow`/`TableCell`, `Button`, `Select`, `Pagination`, …)
and the **`EntityTable`** organism built on them.

`EntityTable` takes an `entityConstructor` and derives everything else from
`describeEntityColumns`: which columns exist, their labels, and how each value
renders (`CellValue` formats by `type` — a `date` localizes, a `link` reads as
its target's label or its foreign key). Listing a new entity is one tag.

Three things layer on top of that default:

- **Personalization** — column order and visibility, read/written through the
  `UiPreferencesState` port (`read`/`write`/`remove`, all Effect-returning). The
  shipped adapter is `makeLocalStorageUiPreferencesState(namespace)`; the port is
  async-capable on purpose, so a server-backed per-user store is a drop-in swap at
  `UiPreferencesProvider`. Keys are `<namespace>:<component>:<scope>`, e.g.
  `entifix-ui:entity-table:product`. A stored layout degrades rather than breaks:
  stale names are dropped and columns added to the entity later append at the end.
- **Responsiveness** — rows pivot into label/value cards when the table's own
  container is narrower than the sum of its columns' `minWidth`s (a container
  query, so a narrow workspace pane pivots on a wide screen); `pivotBreakpoint`
  overrides it. Both layouts are rendered and CSS picks one, driven by the same
  resolved columns; a JS breakpoint hook would have to guess during SSR and
  correct after mount, which is a hydration mismatch on every load.
- **Slots** — children are configuration expressed as JSX, matched by component
  identity (not `displayName`, which minifiers rewrite):

  ```tsx
  <EntityTable entityConstructor={Product} {...pager}>
    <EntityColumn<Product> field="brand" label="Maker" render={p => <b>{p.brand.value?.name}</b>} />
    <EntityTableHeader render={columns => <tr>…</tr>} />
    <EntityTableRow render={(item, columns) => <tr>…</tr>} />
    <EntityTableToolbar>
      <Button>Export</Button>
    </EntityTableToolbar>
  </EntityTable>
  ```

  An `<EntityColumn>` naming a member the entity does not have becomes a computed
  column. Unmatched children render below the table.

The toolbar's filter and sort panels are also metadata-driven: the member list is
the `filterable`/`sortable` descriptors, the operators offered come from the
member's `type` (the const arrays in `EntityFiltering.ts` — no substring matching
on a number), and the value control follows suit. They emit `FilterGroup<T>` /
`EntitySorting<T>` through `onFilteringChange`/`onSortingChange`.

Both panels **commit** rather than stream: editing is local draft state and the
callback fires only on **Apply** (or **Clear**, which applies the emptied form).
The value feeds a load request, so emitting per keystroke would put one HTTP
request on the wire per character typed.

`useDataLoading` holds the applied filtering/sorting and puts them in the load
request, resetting to page 1 on every change — page 3 of the old result is
usually past the end of the narrowed one. The fetch effect keys on the
**serialized** query rather than on object identity: callers rebuild these
objects on every render, so keying on identity would refetch forever (the same
trap the `uc`/`ctx` refs in that hook exist to avoid).

## 6. The RSQL query protocol

Filtering and sorting travel from the REST client to the service as query
parameters, and the codec for them lives in `@entifix/core` (`src/rsql/`) —
the one package both the browser adapter and an Effect service already depend
on. **RSQL** is the standard for the filtering half; sorting gets a companion
`sort` parameter, since RSQL standardizes no sort grammar.

```
GET /api/product-brand?rsql=name%3Dlike%3DAcme%3Bstock%3Dgt%3D10&sort=%2Bname%2C-code&page=1&pageSize=10
                decoded   rsql=name=like=Acme;stock=gt=10        sort=+name,-code
```

| entifix | RSQL   | entifix     | RSQL            |
| ------- | ------ | ----------- | --------------- |
| `eq`    | `==`   | `in`        | `=in=(a,b)`     |
| `ne`    | `!=`   | `nin`       | `=out=(a,b)`    |
| `gt`    | `=gt=` | `between`   | `=btn=(a,b)`    |
| `gte`   | `=ge=` | `nbetween`  | `=nbtn=(a,b)`   |
| `lt`    | `=lt=` | `like`      | `=like=`        |
| `lte`   | `=le=` | `nlike`     | `=nlike=`       |
|         |        | `isNull`    | `=isnull=true`  |
|         |        | `isNotNull` | `=isnull=false` |

**`like` and `nlike` ignore accents as well as case**, in every engine, by one
rule (NFD, drop the combining marks, lowercase — so `ñ` is `n`):
[entifix ADR 0011](https://github.com/r10c-technologies/entifix/blob/v0.23.14/docs/adr/0011-like-ignores-accents.md).

`;` is and, `,` is or (and binds tighter), `(…)` groups. The first six plus
`=in=`/`=out=` are standard RSQL; the rest are entifix extensions written in the
same `=word=` shape so a generic tokenizer still splits them. `isNull` and
`isNotNull` share one token because RSQL has no unary comparison, and are told
apart by the boolean argument.

**Values go out untyped.** Numbers and booleans are written bare, everything else
single-quoted (`\'` and `\\` escaped), dates as ISO-8601. The parser therefore
returns strings and a separate step re-types them — so the URL stays readable and
the server never trusts a type the client declared.

`sort=+name,-code`: the sign is the direction, the list position is the
`EntitySorting` numeric priority.

### The trust boundary

`coerceFiltering(Ctor, parsed)` / `parseSort(Ctor, param)` are where an inbound
query stops being a string a client chose. Both resolve every property against
`describeEntityColumns(Ctor)` and reject — as `EntifixBuildError`, which services
map to a `400` — anything that is not a member the entity declared `filterable`
(resp. `sortable`). That is what stops a client filtering on a `hidden` member or
an unindexed field. Values are coerced to the member's declared type and rejected
if they do not fit; the property is rewritten to the descriptor's `key`, which is
also the stored field name. The parser additionally caps nesting depth and node
count, so a crafted URL cannot exhaust the stack or become an enormous query.

### The round trip

```
FilterBuilder ──emit on Apply──▶ useDataLoading (applied state, page → 1)
     │
     ├─ serializeLoadRequestParams ──▶ ?rsql=…&sort=…&page=…&pageSize=…
     │        (buildEntityRestAdapterLoad)
     ▼
  service: parseLoadRequestParams(Ctor, search)
     = parseRsql → coerceFiltering (allowlist + typing)
     + parseSort (allowlist)
     ▼
  loadUCFactory → makeMongoRepository
     = translateFiltering / translateSorting → Mongo find + countDocuments
```

Both ends of the URL are the _same_ module, so what the client composes is by
construction what the service parses.

**Adding an operator touches four places, or it half-works**: the const arrays in
`core/types/EntityFiltering.ts`, the token map in `core/src/rsql/rsql-operators.ts`,
`mongo-client`'s `filter-translator.ts`, and `sql-client`'s
`sql-filter-translator.ts`. Both translators keep an exhaustiveness guard
(`const _never: never = node`), so a missed one is a compile error rather than a
silent match-all; the core round-trip spec (`serialize → parse → coerce`
deep-equals the original) is what catches the rest of a half-done addition.

**Not supported yet**: filtering or sorting on a link (`EntityLink` descriptors
default to `filterable: false`; Mongo would need a join or a denormalized field),
and free-text search across members.

---

**Layering note.** `core` cannot import `business` or `shells`. That constraint is
why the resolver is a core interface passed into `reload`, and why the tags live
in `business`. When bundling a service that imports entity _values_, every entity
package must carry a stage-3 `.swcrc` and `tslib` must be externalized — see
`CLAUDE.md` and the project memory `node-service-consuming-entifix-libs`.
