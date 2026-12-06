# Frontend

Everything about the client side: the agnostic **design system** (UI kit, layout
primitives, tokens, Storybook), the **workspace tabs + client data layer** the
marketplace-admin app is built on, and the **server-first storefront** that is
built on almost none of it. Backend/domain architecture is in
[ARCHITECTURE.md](./ARCHITECTURE.md); the entity framework the UI renders is in
[ENTIFIX.md](./ENTIFIX.md).

---

# Part 1 — Design system

The agnostic UI kit and the conventions for extending it. Two homes:

- **`@entifix/react-controls`** (installed; `packages/react/controls` in the entifix repository) — every
  **entity-agnostic** component: `ui/atoms`, `ui/molecules`, `ui/layout`,
  `ui/organisms`. Knows nothing about any domain.
- **`implementation/<domain>/react`** — **entity-tight** components. Empty today:
  every organism it held (`ProductTable`, `ProductForm`, …) was a pass-through
  whose only non-generic token was a class name, and `makeEntityCrud` derives
  those from metadata now. The layer is reserved for a component that is
  genuinely specific to one domain and cannot be derived.

The two metadata-driven organisms are **`EntityTable`** and **`EntityForm`**: both
build themselves from `describeEntityColumns` (see [ENTIFIX.md](./ENTIFIX.md)), so
listing or editing a new entity needs no bespoke component. `EntityForm` toggles a
**read** mode (values as text via `CellValue`) and an **edit** mode (inputs via the
`FieldControl` atom, the type→input inverse of `CellValue`); a relation gets the
two-mode editor below when the form is handed a source for it, and stays read-only
otherwise (an `<EntityField>` slot still overrides either). Both are
presentational — draft, errors and actions arrive as props — so the same form hosts
on a plain route and inside a workspace tab.

### `makeEntityCrud` — the pages, generated

`makeEntityCrud(Ctor, options)` (`@entifix/next-shell`) builds the list page
and the single-record page for one entity, and returns them as a **named
descriptor** — `entityConstructor`, `entityKey`, `basePath`, `ListPage`,
`SingleViewPage` — so a nav entry and a workspace `TabKind` can be derived from
the same object rather than restated in a const map.

It **cannot live beside the hooks**: it needs `EntityTable`/`EntityForm` from
`@entifix/react-controls` and `useDataLoading`/`useEntityForm`/`useEntityRecord`/
`useEntityMutation`/`useEntityLinkSource` from `@entifix/react-integration`, and
those two are both tier `3` in entifix's composition contract, with no sideways
edge declared between them, so neither may import the other. The
shell layer is the lowest place that can reach both — and it is also where
`useLocaleHref` and the `TabRegistry` already are.

Six things it cannot derive, and so takes as options: `basePath`, `catalogKey`,
which adapter holds the record's repository, which holds configuration,
`hiddenFields`, and `links`. Everything else — columns, inputs, labels, the
validation rules, the submit rebuild — comes from the entity's own accessor
metadata.

Three details worth not rediscovering:

- **The catalog key is a derived union, not a `string`.** `EntityCatalogKey` maps
  over the `entity` catalog and keeps only the keys carrying both
  `form.editTitle` and `form.newTitle`, so the title stays checked by `useT` with
  no `useTranslateKey` escape hatch — and a new reference entity cannot call the
  factory until its copy exists in both locales. The factory additionally asserts
  the key is the entity's own `@entity({ key })`; a drifted one would title the
  form after a different entity.
- **`links` is frozen at factory time**, which is what lets the sources be built
  in a loop at all. `useEntityLinkSources` carries the codebase's single
  `react-hooks/rules-of-hooks` disable, with the reason: the array is the same
  object on every render, so the hook count is fixed — the invariant the rule
  protects and the one it cannot see.
- **A hidden member still round-trips.** `hiddenFields` drops a member from the
  rendered fields, not from the draft, so a value the create transaction assigned
  (`ProductBrand.code`) survives an update that never showed it.

Styling foundation lives in **`@entifix/style`** (installed from the registry,
CSS-only): `tokens.css` declares the Utopia fluid scales, the layout tokens, and
the semantic colour **contract**; `presets/*` and app-local `themes.css` override
the contract values per palette. See [[design-system-theme]] in memory and
[ENTIFIX.md](./ENTIFIX.md).

The presets have one consumer outside the browser. `tools/zitadel-seed.mjs`
copies **aurora**'s and **midnight**'s four semantic colours
(`--color-primary`, `--color-surface`, `--color-content`, `--color-danger`) into
Zitadel's instance label policy, because the hosted login takes colours over an
API and cannot take CSS. Nothing enforces that copy — this package ships no TS
export a Node script could import — so changing one of those four in a preset
means changing the seed with it, and bumping `ZITADEL_SEED_REVISION`.

## The screen taxonomy — what shape a new screen takes

Four types, and they are the sidebar's **top tier**, above the domain
([ADR 0033](./adr/0033-the-screen-taxonomy.md)):

| Rendered         | Identifier  | The record came from | Lifecycle | Verbs        | Examples                                       |
| ---------------- | ----------- | -------------------- | --------- | ------------ | ---------------------------------------------- |
| **Definiciones** | `master`    | _you_ authored it    | none      | CRUD         | brand, category, courier, tipo de DTE, channel |
| **Operaciones**  | `operation` | a _process_ made it  | yes       | domain verbs | order, payment, settlement run, reservation    |
| **Asistentes**   | `wizard`    | guided, multi-step   | ends      | next/finish  | vendor onboarding, publish an offering         |
| **Consultas**    | `report`    | nothing — aggregate  | n/a       | read only    | commission reports, settlement summaries       |

`makeEntityCrud` generates **a list plus a single-record page**, and that
floorplan is what bounds it — not the type. `master` and `operation` both come
out of it; a wizard and a report do not, and that is not a gap — SAP Fiori
reached the same split independently: every one of its floorplans is
metadata-generated except the wizard and the initial page.

What separates the two generated types is what the factory is handed. An
Operaciones screen passes a `metadataSource`, and the served descriptor is what
withholds Save: the stock surface has no `stock-management:stock-item:write` in
any grant and no route that writes an item, so the record renders read-only
because the **server says so**. Suppressing the inputs client-side instead would
hide the field and keep its validation rule, which is a form that refuses to
save and says nothing about why.

The rule that keeps the four from dissolving: **"publish" is an action on a
`master` screen, not a fifth type.** ADR 0026 gave every entity a way to declare
verbs, so treating a verb as grounds for promotion to `operation` promotes all of
them. A **worklist** ("orders awaiting me") is likewise not a type — it is an
`operation` screen with a default filter bound to the principal, and making it
one would put a record class in two nav places.

Three things worth not re-deriving:

- **The identifiers are English, the copy is Spanish, and three of the four
  differ.** `query` was unusable (RSQL, TanStack Query and `filterable` metadata
  all already mean something by it) and `assistant` reads as an AI agent, so the
  enum took `report` and `wizard`. `SCREEN_TYPE_LABEL_KEYS`, next to the enum in
  `@entifix/authz`, is the single place that reconciles them — the names are
  one vocabulary, and a second declaration site is the drift `nav.ts` was already
  merged once to stop.
- **`Definiciones`, not `Maestros`.** The ERP-standard word needs the ERP
  background to parse. `Catálogos` and `Referencias` are both out on collisions
  that already exist in this repo: "catálogo" is the product catalog, and
  `shell:storefront.product.reference` already renders "Referencia" for a
  product's code.
- **`type` is optional, and exactly one section may skip it.** The account
  surface is not a group of administrative screens, which is the same reason none
  of its items carries a permission. A second untyped section means the taxonomy
  is missing a case, not that the field is loose.

`GuardedNavSection` carries the type, so **every contributing shell declares its
own** — that interface is the only layer a `layer:shell` package and a `layer:app`
both reach, and adding the tier is not an edit in the host.

`SidebarNav` renders it: sections are grouped by `screenTypeRank`, the type's own
`shell:` label is resolved there rather than by the host, and an untyped section
sorts last with no heading
([ADR 0041](adr/0041-the-sidebar-renders-the-taxonomy.md)). Depth is capped in the
type — a `NavItem` has no children — and **collapsed mode does not nest**: the
icon column stays flat with a labelled rule per tier, because a flyout would
charge a click for labels the tooltip already gives, in the mode chosen for
speed. Group collapse is therefore an expanded-mode affordance.

Below 768px the sidebar is a `Drawer` instead
(`useViewportMode`; the primitive is Headless UI's `Dialog`, beside
`ConfirmDialog`). ⚠️ **Effective collapse is `stored || rail-width`, and the
forced value is never written back** — auto-collapse that wrote the preference
would let one visit at a narrow width silently rewrite a choice made on a
desktop.

## Action surfaces — where a declared verb appears

A `@useCase()` carries two independent axes, `binding` and `placement`
([ADR 0026](adr/0026-the-use-case-descriptor-and-served-entity-metadata.md)).
Their product is nine cells, and **every one is decided** in
`ui/actions/action-surfaces.ts` — mapped to a surface, or rejected with an error
that names the fix
([ADR 0035](adr/0035-entity-actions-selection-and-bulk.md)):

| binding      | placement             | surface                        |
| ------------ | --------------------- | ------------------------------ |
| `entity`     | `context-independent` | form header                    |
| `entity`     | `determining`         | form footer                    |
| `entity`     | `context-dependent`   | row overflow menu              |
| `collection` | `context-dependent`   | bulk bar                       |
| `collection` | `context-independent` | table toolbar                  |
| `collection` | `determining`         | **invalid — throws at render** |
| `unbound`    | any                   | command palette                |

The rules, each of them a defect that was live before it was one:

- **A cell no surface owns throws.** `EntityForm` used to filter to
  `binding === 'entity' && placement !== 'context-dependent'` and drop the rest
  in silence, which is the worst possible failure here: the verb is declared,
  granted, exported and passes every `@r10c/slices` invariant, so its author
  reads the absence as a permission bug and goes looking in `ROLE_PERMISSIONS`.
  The check runs on the first render of **any** surface, not only the one that
  would have shown the verb.
- **Four actions fit a row; twelve do not.** A surface renders its first four as
  buttons and folds the rest behind one overflow menu, in declaration order —
  the entity's author decided what matters by writing it first, and sorting by
  anything else reorders the row every time a verb is added.
- **Two select-alls, and they are different features.** "Select all on this
  page" is a list of ids; "select all 3.200 matching" is a filter the _server_
  evaluates. They are two members of a discriminated union, never one shape with
  a flag, and the escalation is a separate affordance carrying the count. The
  wire form is **arrays**: a `Set` serializes to `{}`, silently, and a selection
  whose exclusions evaporate acts on rows the operator removed on purpose.
- **A bulk result is per row.** Forty selected, three fail: one notice lies
  either way. Both counts are stated, every failure is named with an error
  **code** the `errors` catalog resolves, a retry re-runs only the failures, and
  the selection survives the action until cleared.
- **Clone is metadata, not a verb.** `@accessor({ resetOnClone: true })` names
  the members a copy drops; the id is always dropped, and **without consulting
  the descriptors** — `describeEntityColumns` skips `hidden` members, and every
  generated form hides its id, so a descriptor-driven sweep would leave it in
  place on exactly the forms a Clone button appears on.
- **A picker and a multi-selection are mutually exclusive**, and wiring both
  throws: a picker chooses one value for a field that holds one reference.

`EntityActions` is the slot for what metadata cannot describe, so a page never
has to render its action outside the card. Everything metadata _can_ describe
should be a `@useCase()` — that is what makes it permission-filtered,
translatable, and reachable from the command palette.

## The command palette — the one surface that reaches everything

⌘K or ⌘⇧P, or the trigger in the top bar
([ADR 0044](adr/0044-the-command-palette.md)). Five sources, in this order:
Comandos (create routes), Acciones (`unbound` verbs served by `$metadata`),
Navegación (`visibleNav`), Pestañas abiertas (`useTabsState`), Registros
(`GET /api/search`).

The parts, and where each lives:

| Piece                                                  | Where                                                     |
| ------------------------------------------------------ | --------------------------------------------------------- |
| `CommandSource` / `CommandPage`, matching, the grammar | `@entifix/core` — framework-free, like `EntityLinkSource` |
| `CommandPalette`, `useHotkey`                          | `@entifix/react-controls` — presentational, no router     |
| the five source hooks, recency, `CommandPaletteHost`   | `@entifix/next-shell`                                     |
| `GuardedCommand` fragments                             | each domain shell; the host concatenates and filters      |

Five rules that are easy to get wrong:

- **No client-side index, ever.** Records come back per keystroke from a guarded
  endpoint. A prefetched index is the shape that leaks another organization's
  record the first time a session's scope moves; ADR 0040 forecloses it.
- **The sources filter, the control renders.** A record group is already
  filtered by the service that answered it, so filtering again in the component
  would silently empty a group that answered a _different_ term instead of
  showing it as stale.
- **A degraded source is named, with two severities.** `scope` (forbidden, no
  active organization) is the _normal_ state for an operator and renders muted;
  `reachability` (timeout, network) renders as a warning. Conflating them
  teaches people to ignore the one that matters.
- **Matching is accent-folded**, because the default locale is Spanish and
  `categoria` must find `Categoría`. It is subsequence and unscored: group order
  is the ranking, and recency only reorders _within_ a group — never a record
  group, whose ids are primary keys.
- **Depth is a page stack, not a prefix.** `>` and `#` narrow at entry;
  "Nuevo…" pushes a page. A declared verb with no registered handler **throws**
  at first render, because a command that appears and does nothing reads as a
  broken feature.

## The wizard — the one screen type that is not generated

`makeEntityCrud` builds `master` and only `master`, so an **Asistente** is
hand-built by design — Fiori reached the same split, every floorplan generated
except the wizard and the initial page
([ADR 0045](adr/0045-the-wizard-a-step-graph-and-a-submit-that-hands-off.md)).
What is shared is the control and the state machine; what each wizard writes is
its own definition.

The parts, and where each lives:

| Piece                                                   | Where                                                  |
| ------------------------------------------------------- | ------------------------------------------------------ |
| the step graph, `WizardState`, `assertWizardDefinition` | `@entifix/core` — framework-free, like `CommandSource` |
| `Wizard` (stepper, step slot, recap, footer)            | `@entifix/react-controls` — presentational, no router  |
| `useWizard`, `WizardDraftStore`                         | `@entifix/react-integration`                           |
| `useWizardDraft`, the step-URL sync, `wizardTabKind`    | `@entifix/next-shell`                                  |
| a wizard's own definition and steps                     | the domain shell that owns the records it writes       |

Seven rules that are easy to get wrong:

- **Steps are a graph, and Back pops a history stack.** `next(state) => stepId`
  is forward-computable; there is deliberately no `previous(state)`, because a
  branch's inverse is ambiguous the moment an earlier answer changes, and a
  computed one walks the user back through a path they were never on.
- **The draft lives above the forms.** A form step is its own component calling
  `useEntityForm` (React's hook count must stay fixed, so N steps cannot be N
  hook calls), and it unmounts when inactive. `draftStoreFor(stepId)` hands it
  an `EntityDraftStore` view onto the wizard's state, so Back never wipes an
  earlier step. ⚠️ That `save` must be **referentially stable per step id**, or
  every render becomes an IndexedDB write.
- **Step values are a discriminated union, and `EntityDraft` is not widened** —
  a form step drafts strings, a table step holds ids. Widening the entity draft
  would put a recursive type back under TanStack Form's field-path derivation,
  which is what ADR 0038 avoided. ⚠️ A selection step stores a `readonly
string[]`, never a `Set`: a `Set` serializes to `{}` silently.
- **"Siguiente" is the step's own submit.** `revalidateLogic` keeps a pristine
  step quiet until then, which is exactly the behaviour a wizard wants —
  `useEntityForm`'s `submit()` resolves `true` iff validation passed.
- **A summary step is required, and the definition throws at load** — on a
  terminal step that is not the summary, an unknown `next` target, or an
  unreachable step. Load time, not step time: the failure of a long flow must
  not arrive at the end of it.
- **A stepper is not a tablist.** `<ol>`/`<li>` with `aria-current="step"`, and
  focus to the step heading on advance. `TabStrip` is `role="tablist"` and is
  the wrong precedent — a tablist says the panels are siblings you may choose
  between, and a wizard's steps are ordered and gated.
- **The submit hands off, and does not resolve.** `onFinish` returns before the
  write is terminal; the pending-flow store and the push settlement carry it
  (ADR 0073). That is the shape that does not change when one command becomes
  a flow.

A wizard is reached from its **Asistentes** nav item, from the palette (free —
the nav source produces a command per visible nav item), and from a toolbar
affordance on the list it starts from. It is **not** a `@useCase()` verb: every
one of ADR 0035's nine cells resolves to an action on records, and a launcher
acts on none.

## Foundations: two scales, one contract

Spacing (`--spacing-3xs…3xl`) and type (`--text-step-xs…4`) keep **one set of
names** and take **different values per app** — the mechanism `--color-*`
already used, extended to measurement. It works because Tailwind emits these
utilities by reference (`.p-s { padding: var(--spacing-s) }`), so redefining the
custom property re-scales every existing call site and no component learns which
app it is in.

| Scale                            | Who             | Shape                                                                                  |
| -------------------------------- | --------------- | -------------------------------------------------------------------------------------- |
| fluid, `tokens.css` (default)    | marketplace-app | Utopia `clamp()` at an 18–20px prose base; interpolates with the viewport              |
| fixed, `presets/fixed-scale.css` | back-office-app | 4 / 8 / 12 / 16 / 24 / 32 / 48px; type fixed at 11 / 12 / **14** / 16 / 20 / 24 / 32px |

The preset changes nothing when imported — every rule is keyed to an attribute,
exactly like a palette is keyed to `[data-theme]`. An app opts in once:

```html
<html data-theme="ocean" data-scale="fixed" data-density="compact"></html>
```

In the back office `data-theme` and `data-density` are the reader's, not the
app's: the account menu offers `ocean` and `midnight` — the two palettes the
screen gate measures — and comfortable or compact, and the root layout reads the
stored choice with `readThemeCookies` (`apps/back-office-app/src/app/theme-choices.ts`)
so the page is rendered in it and nothing changes after load. Because `ocean` is
a runtime palette, the layout also renders its rules in a `<style>` with the
page; `ThemeProvider` alone would inject them only after hydration (#530).

**Density compacts spacing, never type.** `[data-density]` is a property of the
work, not of the viewport, which is why it is an attribute and not a media query
— it does not breach the no-media-query rule below. `2xl`/`3xl` are untouched
(page rhythm, not row density), and `[data-density-exclude]` opts a subtree out:
alerts, help panels and date pickers do not compact.

Each type step carries its own line-height and letter-spacing via Tailwind's
`--text-*--line-height` / `--text-*--letter-spacing`, so a size utility brings
its whole typographic setting with it.

Two layout tokens back the primitives:

- `--measure` — max line length (readability cap for `Center`).
- `--grid-min` — minimum card-column width for `Grid`.

**Typeface.** Inter (UI) and JetBrains Mono (ids, code, keys), loaded with
`next/font/google` in each app and exposed as `--font-inter` /
`--font-jetbrains-mono` at the front of `--font-sans` / `--font-mono`. The fonts
module is duplicated per app on purpose: `next/font/google` is a compiler macro,
and a workspace library ships as prebuilt `dist`, so the call would reach the
runtime unprocessed. **Three weights** — 400 / 500 / 600; `bold` is not in the
`Text` API. Tabular figures are not on the face (prose needs proportional ones);
`CellValue` applies `tabular-nums` for `number` and `date` members.

**Elevation is four named rungs** — `shadow-edge` ‹ `shadow-raised` ‹
`shadow-card` ‹ `shadow-overlay` — declared as plain custom properties with
hand-written utilities, **not** in `@theme`. Tailwind parses a themed shadow at
build time and inlines its color, so a palette redefining `--shadow-*` did
nothing (which is what every palette here was doing, in dead CSS); and a custom
`@utility` loses to a theme-generated one, so the size names could not be
reused. A palette now re-tints in one line with `--shadow-tint` /
`--shadow-strength`.

**One focus utility.** `focus-ring` on every interactive control — an `outline`,
so it follows `border-radius`, survives an ancestor's `overflow: hidden`, and
costs no layout. It matches `:focus-visible` **and** `[data-focus]`, because
HeadlessUI drives some controls with the attribute rather than native focus.
`--color-focus-ring` is its own token per palette, each measured against the 3:1
non-text contrast minimum.

**Every palette is held to a pair table.** entifix ADR 0025 lists every
foreground/background pair a control paints — text at 4.5:1, a control's
boundary (`--color-border-control`, not the decorative `--color-border`), the
focus ring and a selection marker (`--color-selected`) at 3:1 — and
`tools/conventions/src/palettes.spec.ts` asserts it over the storefront's
`themes.css` blocks and the back office's runtime `ocean`
(`apps/back-office-app/src/app/ocean.palette.json`), each merged over the
defaults in `tokens.css`. A runtime `ThemePalette` must state `focus-ring`,
`border-control` and `selected`; a dark palette states its own tones, because
the defaults are tuned for a light ground.

Components **never** use raw colours or pixel gaps: they reference token
utilities (`bg-surface`, `text-content`, `gap-s`, `p-m`, `text-step-1`).
Tailwind is v4 **CSS-first** — no config file; tokens are declared via `@theme`
in `tokens.css`. The full specimen is Storybook → Foundations → Typography and
Tokens. See [ADR 0027](adr/0027-two-scales-a-density-mode-and-the-type-system.md).

## Layout: flex-first + one grid escape

Layout primitives follow [Every Layout](https://every-layout.dev): they lay
themselves out **intrinsically** with `flex-wrap` / `flex-basis` / `gap` — **no
media queries**. There is exactly **one** CSS-Grid escape hatch, `Grid`, for card
grids. Primitives live in `ui/layout/`:

| Primitive  | Purpose                                            | Key props                                                                     |
| ---------- | -------------------------------------------------- | ----------------------------------------------------------------------------- |
| `Box`      | Padded, themed container                           | `padding`                                                                     |
| `Center`   | Centre + cap to a readable measure                 | `measure`, `gutters`, `intrinsic`                                             |
| `Cluster`  | Horizontal group that wraps                        | `gap`, `justify`, `align`                                                     |
| `Sidebar`  | Fixed side + fluid main, wraps when cramped        | `side`, `gap` (+`'none'`); `Sidebar.Side{width}` / `Sidebar.Main{contentMin}` |
| `Switcher` | Equal columns → stack below a threshold            | `threshold`, `gap`                                                            |
| `Cover`    | Vertical, centred principal + pinned header/footer | `minHeight`, `gap`; `Cover.Header/Main/Footer`                                |
| `Grid`     | The CSS-Grid escape hatch (auto-fill cards)        | `min`, `gap`                                                                  |

`Stack` (vertical rhythm) is the sibling of `Cluster`; it predates this folder and
lives under `ui/molecules/stack`.

**Page shells are compositions of primitives** and belong in the Next shells, not
here — e.g. the back-office shell (`@entifix/next-shell`,
`src/lib/back-office/`) is `Sidebar( nav , Stack( Cluster(topbar+breadcrumbs) ,
content ) )`, with the Next coupling (routing, breadcrumbs, persisted collapse)
living in the shell because primitives stay framework- and domain-free.

## Authoring conventions

Two idioms, both merging the caller's `className` **last** via `cn(...)` and
spreading `...props`:

1. **cva** — multi-axis variant components (see `ui/atoms/button`).
2. **Static `Record<Union, string>` lookup + `cn`** — token-driven components
   (see `ui/molecules/stack`, all `ui/layout/*`). Tailwind class strings must be
   **static literals** so the scanner sees them — hence lookup records keyed by
   union types, never interpolated class names.

More rules (locked; see [[layout-primitives-decision]] in memory):

- **Polymorphism**: accept `as?: ElementType`, destructure as `as: Tag = 'div'`,
  so a primitive emits the right semantic element (`Sidebar.Side as="aside"`,
  `Cluster as="nav"`).
- **Spacing**: gap/padding are **token-key unions** mapped to `--spacing-*`; never
  a raw length.
- **Dynamic dimensions** (widths, thresholds — values Tailwind can't express as a
  static class): set an inline CSS custom property
  (`style={{ '--_side-width': width } as CSSProperties}`) consumed by a **static**
  arbitrary-value class with a token fallback
  (`basis-[var(--_side-width,20rem)]`). Private vars are prefixed `--_`.
- **Region primitives** (Sidebar, Cover) expose **compound** subcomponents via
  `Object.assign(Root, { Side, Main })`; flow primitives take children.
- **Exports are flat named** (`import { Sidebar } from '@entifix/react-controls'`).
- Add `'use client'` only to interactive/stateful components; pure presentational
  ones omit it. The directive is **per file and it survives the build**: React
  libraries compile per-file with `@nx/js:swc`, so each module keeps (or omits)
  its own. That is why no library may be bundled — merging modules drops every
  directive and leaves only an all-or-nothing bundle banner, which cannot describe
  a package that mixes client and server modules. See
  [DEVELOPING.md → How a library is built](./DEVELOPING.md#how-a-library-is-built).

## Storybook

Agnostic-only Storybook (Storybook 10 + React-Vite) hosted **in the controls
package** — which now lives in the entifix repository, so it runs there (or in
this checkout's `.entifix/` clone, see
[DEVELOPING.md → Working on entifix from r10c](./DEVELOPING.md#working-on-entifix-from-r10c)). It reproduces the app runtime — the Tailwind v4 pipeline
(`.storybook/preview.css` + `postcss.config.cjs`) and the `@r10c/source`
resolution condition (`.storybook/main.ts`) — and a theme toolbar
(`withThemeByDataAttribute`) flips `data-theme` across the shipped presets.

```sh
# from an entifix checkout (e.g. .entifix/)
pnpm nx run @entifix/react-controls:storybook        # dev server on :6006
pnpm nx run @entifix/react-controls:build-storybook  # static build
pnpm nx run @entifix/react-controls:test-a11y        # every story in Chromium, axe in five cells
```

Stories are co-located (`*.stories.tsx`) with `tags: ['autodocs']`; MDX pages
(`Introduction.mdx`, `ui/layout/Layout.mdx`) carry the prose. Story material
(`*.stories.tsx`, `_demo.tsx`) is excluded from the coverage gate in
`vitest.config.mts`. Stories **may** instantiate decorated entities, and the
entity-aware organisms have to — `EntityTable` and `EntityForm` build themselves
from metadata, so there is no way to show one without an entity. Vite 8's
transform leaves stage-3 decorators raw, so the Storybook build runs the same
SWC pass as Vitest; before it did, all 22 entity stories rendered blank while
the build stayed green.

Stories are in **no tsconfig project** (`tsconfig.lib.json` excludes them,
`tsconfig.spec.json` does not include them), so `nx typecheck` cannot see a type
error in a story and the unit Vitest projects never load one. entifix's CI
builds the Storybook and runs `test-a11y`, which renders every story in
Chromium and audits it with axe against WCAG 2.2 AA (entifix ADR 0024).

### The storefront's Storybook

The storefront has a Storybook of its own, `apps/storefront-storybook`. It runs
on the same Storybook 10 and React-Vite setup, with marketplace-app's palettes.

```sh
pnpm nx run @r10c/storefront-storybook:storybook        # dev server on :6006
pnpm nx run @r10c/storefront-storybook:build-storybook  # static build, a CI job
pnpm nx run @r10c/storefront-storybook:test-a11y        # every story in Chromium under axe, a CI job
```

`test-a11y` renders every story in both palettes and fails on a story that
throws, renders nothing or raises a WCAG 2.2 AA violation
([ADR 0075](adr/0075-accessible-by-default-the-screen-gate-and-heuristics-per-surface.md)).
A story with a known violation is listed in `a11y-todo.json` against the issue
that removes it; it is still audited and reported. The list only shrinks: a
listed title that no longer violates anything fails the run, and a daily
workflow fails once a listed issue has closed.

It shows two kinds of story:

- **The generic controls** in `@r10c/utils-react-ui` (`packages/utils/react/ui`,
  `layer:utils`, `tech:react`), with literal props only. The package is in the
  utils layer, so it cannot import an entity.
- **Its own stories,** which render those controls over the shared catalog
  fixtures (`@r10c/testing-catalog-fixtures`, read through `@entifix/static`).
  The host is `type:storybook` and `scope:marketplace` with no layer, so it may
  import both. They bind through the catalog cell
  (`@r10c/implementation-marketplace-catalog-next`), the way the storefront does:
  `offeringCard` maps an offering onto the card's roles, and `offeringFacets`
  derives the facet panel, so a story shows the shipped binding rather than a
  copy of it. It also holds the control-set design page,
  _Storefront/Control set_.

That split departs from #332, which asked for Storybook to be hosted on the
UI package itself. Hosting it there would have meant either a utils package
importing entities or a story importing a `type:testing` package from source.
The boundary rule refuses both, and a separate host needs no exception.

Three traps, each measured:

- ⚠️ **Workspace packages resolve to their `dist`, not their source.** Vite 8's
  transform leaves stage-3 decorators in place. With the `@r10c/source`
  condition on, the bundle carried a raw `@entity()` that the browser cannot
  parse, and the build passed while the catalog story rendered nothing.
  `build-storybook` depends on `^build`, which is where swc lowers the
  decorators. Run `storybook` beside `watch-libs` for edits to show.
- ⚠️ **The fonts are imported from `preview.ts`, not `preview.css`.** Tailwind
  inlines a CSS `@import` without rebasing its `url(./files/…)`, so no font file
  was emitted and every face 404'd.
- **The MDX lives in the host.** It imports `@storybook/addon-docs`, which the UI
  package does not depend on, and an unresolvable import fails the build.

## Adding a new component — checklist

1. Pick the layer: agnostic → `controls/src/ui/{atoms|molecules|layout|organisms}/<name>/`;
   entity-tight → `implementation/<domain>/react`. Before writing an entity-tight
   one, check it is not a `makeEntityCrud` call — a table or form that varies only
   by class name is generated, not written.
2. `<name>.tsx` following an idiom above (`as`, token unions, `cn` last,
   `'use client'` only if stateful).
3. `index.ts` in the folder (`export * from './<name>'`) and a line in the
   package barrel `src/index.ts` (keep it alphabetical within its group).
4. **No copy in the component.** Every user-facing string comes from `useT()`
   and lives in the `controls` namespace
   (`packages/react/controls/src/i18n/catalog/{es,en}.ts` in the entifix repository);
   `react/jsx-no-literals` fails the build otherwise. Dates and numbers go
   through `useFormatters()`, never a bare `toLocaleString()`. See
   [I18N.md](I18N.md).
5. `<name>.spec.tsx` — RTL, class-list / behaviour assertions, `it.each` over the
   token unions. Assertions are in **Spanish**, the default locale.
   **The package is gated at 100% coverage.**
6. `<name>.stories.tsx` with `tags: ['autodocs']` (+ an MDX page for a whole new
   family). The Storybook toolbar has a locale switch — flip it, since that is
   where a caption that outgrew its button gets noticed.
   **If the component takes `isLoading`** it must also take
   `skeleton?: boolean | ReactNode`, its default must mirror its own resolved
   geometry, and it must export a `Loading` story — the loading-contract spec
   fails the build otherwise. See
   [the loading contract](#the-loading-contract).
7. If an app renders it and it ships classes as source, add its `src` to the
   app's `global.css` `@source` list.
8. `pnpm nx run-many -t lint test typecheck build --projects=<pkg>` green.

---

# Part 2 — Workspace tabs & the client data layer

Status: **design locked; core landed** (persistent tab workspace + TanStack data
layer merged), later tab kinds in progress.

The marketplace-admin app is a back-office tool for operators who work all day across
parallel contexts (multiple catalogs today; operations and wizards later). Historically
it renders one page at a time — navigating replaces the current view and drops any
in-progress edit. The **tab workspace** lets an operator keep several work contexts
open at once, each persisted across a browser refresh and each autosaving its edit
state, plus the **client data layer** (TanStack Query over the Entifix use-cases)
that makes the workspace optimistic-first and ready for the reactive stream.

## Goals

- **Browser-like tabs** in the admin main section: clicking a catalog opens (or focuses) a
  tab. The set of tab _kinds_ is open and grows over time (catalogs → operations → wizards).
- **Persistence**: the open tab set survives refresh (IndexedDB), and each tab continuously
  autosaves its draft until the operator hits the real Save.
- **Deep links**: any tab is addressable by URL and shareable across browsers.
- **Both a route and a tab**: an existing page keeps working as a standalone route _and_
  renders inside a workspace tab — one encapsulated view, two hosts.
- **Optimistic, low-spinner UX**, ready to reconcile against server-pushed events.

## 1. Dual-host pages

Page content is a pure `PageView({ addr })` — it does **not** read `useParams` /
`usePathname` / the router. It renders the domain organism from a resolved **address**. Two
hosts mount the same view:

- **Route host** — the existing Next path (e.g. `/catalog/product/[slug]`) maps its params to
  an `addr` and renders `<PageView addr>`.
- **Workspace tab host** — the tab registry's `render(addr)` renders the same `<PageView addr>`.

Existing `/catalog/*` routes keep working; a page can ship standalone before it is ever
tabbed. The three **list** client pages are already prop-free and route-agnostic, so they
host in a tab unchanged; the **single-view** pages read `useParams`/`useRouter` today and get
their `slug`/nav threaded as props during the extraction.

## 2. The `TabKind` registry — the single mapper

A path is tab-able only if a registered `TabKind` matches it. The registry is the single
source of truth for URL ⇄ address ⇄ view, so route files become thin adapters that call the
same registry entry (no drift), and adding a catalog/operation/wizard is one registration —
the router never changes.

```ts
interface TabKind<TAddr> {
  kind: string; // open set: 'catalog' | 'entity' | 'operation' | 'wizard' | …
  match(paramValue: string): TAddr | null; // URL param → address (deep-link parse)
  toPath(addr: TAddr): string; // address → URL (deep-link build)
  title(addr: TAddr): string;
  render(addr: TAddr): ReactNode;
  singleton?(addr: TAddr): string; // dedupe key: focus existing vs open new
}
```

## 3. URL scheme

The workspace is a single fixed route with the **active** tab encoded in the query:

```
/workspace?tab=<kind>:<args>
    ?tab=catalog:product-specification        # a product list tab
    ?tab=entity:product-specification:123     # a product editor tab
    ?tab=operation:price-import               # future
```

Invariant: **`?tab=` present ⇒ it is a tab**; any other real path is a normal page (login,
settings, 404) that the workspace ignores. This enforces "not every path is a tab" by URL
shape rather than a match-list. The URL projects the **active** tab only; the full tab _set_
lives in IndexedDB. Any `?tab=` the registry cannot resolve — an unknown `<kind>`, or a
known kind whose payload names nothing — renders a "can't open this tab" fallback instead of
crashing. Sharing a whole workspace (multiple tabs in one link) is deferred.

**An address is `<screenType>:<key>[:<id>]`** — `master:product-brand` for the list,
`master:product-brand:abc123` for one record
([ADR 0042](adr/0042-the-workspace-address-is-the-taxonomy-serialized.md)). One grammar,
built and parsed only by `screenAddress`/`parseScreenPayload` in `@entifix/authz`; the
key is the same string `@entity({ key })` derives and the sidebar's `workspace:` address
carries, and both now come from the same surface declaration — `CatalogSurface` in the
catalog shell, `StockSurface` in the stock one, one per contributing shell. The registry
parses them with `entityTabKind(type, …)`, instantiated once per screen type: `master:` and
`operation:` are the same parser over different descriptor lists, because the list and the
record are the same screen with and without an id whatever produced the record. A mismatch used to be invisible
by construction — the address resolved to nothing, so the control did nothing at all. That
is why an unresolvable address is still answered rather than ignored: the fallback wins over
the tab that happens to be open, and the write-back below is suspended so the bad address
stays in the bar instead of being replaced by an unrelated tab. Recovery is any deliberate
tab interaction. `back-office-app`'s `specs/workspace-registry.spec.tsx` still walks every
nav address through the registry, because a host composes fragments from three shells and
can gain one addressing a screen it does not offer.

The two directions of that projection — URL → store and store → URL — run as separate
effects, and **the write-back reads the committed store (`useTabsState.getState()`), never
this render's `activeParam`**. Following a link to a second tab changes the URL one commit
before the store catches up, so the render snapshot still names the _previous_ tab; writing
that back undoes the navigation, the URL → store effect re-opens the URL's tab, and the two
trade the address bar forever — a visible flicker between the two entities. A router double
whose `replace` actually writes `?tab=` back (`workspace-shell-url-sync.spec.tsx`) is what
holds this: a spy that swallows the write cannot see the loop at all.

## 4. State & persistence

Client state splits from server state. Three things are persisted in the browser,
and they do **not** share a contract — see
[ADR 0032](adr/0032-what-may-live-in-an-autosaved-draft.md).

- **Zustand + IndexedDB**, through the hand-rolled `makeIndexedDbStateStorage`
  (`@entifix/next-shell/lib/workspace/`), which keys several stores into one
  object store by the `persist` `name`. There is no `zustand-indexeddb` package.
  - `useTabsState` — `{ tabs, activeParam }` + `open` / `close` / `activate`.
    A tab's dirtiness is **derived** — `WorkspaceShell` asks whether the drafts
    map holds that address — never stored twice.
  - `useDraftsState` — keyed by **address**
    (`entity:product-specification:123`). Autosave is **workspace-host only**; a
    plain route stays ephemeral. Keying by address means a tab and a route view
    of the same entity converge on one draft.
- **`UiPreferencesState`** (column layout, sidebar collapse) is the Effect port,
  backed by `makeIndexedDbUiPreferencesState` + `IndexedDbUiPreferencesLayer`
  at the provider. `useUiPreference` already handles async reads, so consumers
  are unchanged.

**The autosave seam is a port on `useEntityForm`, not per-page plumbing.**
`UseEntityFormOptions.draft` takes an `EntityDraftStore`
(`draft` / `save` / `clear`), the hook writes to it from an effect whenever the
values differ from their seed, and `useEntityDraft(address)` in
`@entifix/next-shell` is the workspace's implementation. It is a port because
`useDraft` lives in a shell and `useEntityForm` in `@entifix/react-integration`,
which is published below every shell — the hook cannot import the store. Handing a store to a form is the **whole** opt-in, so a
plain route stays ephemeral by omission rather than by a flag, and every entity
a `makeEntityCrud` catalog generates autosaves without its page knowing.

The port declares `clear` but the hook never calls it: a draft is spent when the
write _commits_, and `useEntityForm` neither fetches nor saves. `SingleViewPage`
clears it on a successful save or delete, and deliberately keeps it on a failed
one — the edit is still the user's only copy of what they typed.

Four rules govern a draft, and each one is enforced somewhere rather than
asserted here:

- **A draft is JSON round-trippable, period.** It is written through
  `createJSONStorage`, so a class instance, an `EntityLink` or a `Date` does not
  degrade — it comes back as something else, silently. `JsonValue` (in
  `@entifix/core`) is the compile-time half; `mergeDrafts` running `isJsonValue`
  per entry at restore is the runtime half. `UiPreferencesState` is deliberately
  **not** held to this: structured clone keeps a `Date`, and the two contracts
  must not be conflated. Declare a draft type as a `type`, never an `interface` —
  TypeScript gives an interface no implicit index signature, so it can never
  satisfy the constraint.
- **Relations are ids in the draft and instances beside it.** The sidecar
  (`EntityLinkSelection`) is not persisted; it is refilled from the id by
  `EntityLinkSource.selected.entity` → `useEntityForm`'s `hydrateLink`, which
  writes the sidecar without touching the draft or the dirty flag. An `embedded`
  member reaching `applyEntityLinks` with an id and no instance **throws**, and
  `EntityForm` holds Save back while any source is still resolving.
- **A version mismatch discards.** `DRAFTS_VERSION` / `TABS_VERSION` with an
  explicit `migrate` to the empty state. That covers the envelope only; member
  drift is `restoreEntityDraft`, which layers a restored draft **over** a freshly
  seeded one so the entity decides the keys and the draft decides the values.
- **Drafts are scoped by user and active organization.** `WorkspaceShell` takes a
  required `scope` prop, resolved server-side from the session (the cookies are
  httpOnly), and applies it with `persist.setOptions` **before** rehydrating.
  Without it, two accounts on one browser profile share tabs and drafts — and a
  record id is tenant-scoped, so a draft carried across an organization switch
  would be submitted into the wrong tenant. It is a separation mechanism, not a
  confidentiality boundary: whoever can read that object store already holds the
  session cookie.

## 5. The client data layer — TanStack Query **wraps** Entifix (never replaces it)

Server state (list rows, entities, menu data) is cached by **TanStack Query**. The Entifix
use-case/adapter pattern is fully intact: Effect UCs remain the fetch function; TanStack is a
client-only cache/orchestration jacket over `Effect.runPromise`.

- **Placement**: `@entifix/react-integration` (may import business + TanStack; core/business
  import neither, so layering holds). `QueryClientProvider` mounts at the shell root.
- **The seam**: `queryFn`/`mutationFn` run the UC exactly as before —
  `Effect.runPromise(Effect.provide(uc, ctx.pipe(Context.add(EntityLoadRequestTag, loadRequest))))`.
  Every `Context.Service` DI (adapter, `EntityLoadRequestTag`, `EntityLinkResolverTag`) is provided
  as it is today. `EntifixError` surfaces through the promise rejection into `onError`.
- **Query keys** reuse the RSQL codec:
  `entityQueryKey(Ctor, req) = [envelopeEntityName(Ctor), serializeLoadRequestParams(req).toString()]`.
- **`useDataLoading` keeps its public `{ uc, ctx }` shape** — only its guts move onto `useQuery`,
  so the domain organisms (`EntityTable`, `ProductTable`, …) are unchanged.
- **`useEntityForm`** is the write-side companion that feeds `EntityForm`: it owns the string
  draft (`Record<string, string>`, seeded from the record or a persisted draft) and reports
  validation. **TanStack Form** backs it, under `revalidateLogic()` — nothing validates until the
  first submit, then every keystroke revalidates. That is an implementation detail: the hook
  returns the plain `values`/`errors`/`formError`/`setField`/`submit`/`isDirty` facade, so
  `EntityForm` renders native inputs and stays library-agnostic. Fields are therefore never
  registered via `form.Field`; a form-level validator returning `{ fields }` reaches them anyway,
  because `FormApi` creates meta for any field an error names. Saving stays on the Entifix
  mutation UCs.
- **Validation composes in three layers**, later winning on conflict: metadata rules
  (`required`/type/`enum`) → the entity's **Standard Schema** → the caller's `validate` callback.
  A schema is authored **against the string draft**, so it coerces (`z.coerce.number()`) rather
  than expecting typed values. Its messages are **catalog keys**, never sentences
  (`validation.minLength`, or a namespaced `entity:product.validation.…`), resolved with the
  literal as fallback — a rule written in one language would otherwise reach the user
  untranslated. `field` is the only interpolation parameter available, because a Standard Schema
  issue carries a message and a path and nothing else. An issue with no path becomes `formError`,
  which `EntityForm` renders above the actions. Schemas are synchronous; an async one throws, so
  asynchronous checks (a uniqueness lookup) go in `validate`.
- **Mutations** (`save`/`delete` UCs and verbs) go through `useOptimisticMutation`, a TanStack
  `useMutation` underneath: `apply` on mutate, `rollback` when the write fails. A `202` hands the
  write to a flow, which settles **out of band** — on a `flow.*` push that may arrive seconds
  later or in another tab — so its settlement is the pending-flow store's, not the mutation's
  promise. See §7 and [ADR 0073](adr/0073-the-optimistic-contract-settles-by-push-and-catches-up-from-flow-status.md).

### Editing a relation

A relation is set two ways, because the question differs: **quick** ("I know roughly
what it is called") is a debounced type-ahead over the target entity, filtered on
its `linkSearchProperty` with `like`; **browse** ("I need to filter the catalog") is
the target's own `EntityTable` — filters, sorting, paging and all — inside a dialog,
with `onSelect` replacing row navigation.

The split that makes it work is a boundary constraint, not taste:
`@entifix/react-controls` and `@entifix/react-integration` are both tier `3` in
entifix's composition contract, with no sideways edge declared between them, so
neither may import the other. They meet at **`EntityLinkSource`**, a
framework-free port in `@entifix/core` (plain data + callbacks: `quick`,
`browse`, `selected`, `labelOf`).

- **`EntityLinkInput`** / **`EntityLinkPicker`** (controls) are presentational: every
  option, flag and error arrives through the source, and a pick is only _reported_ —
  the input never decides how the relation is written back.
- **`useEntityLinkSource(config, { descriptor, selectedId, selectedEntity })`**
  (integration) produces one. Three requests, each held back until it means
  something: the quick search runs a small page on a debounced term, the browse list
  does not fetch until the dialog opens (`useDataLoading`'s new `enabled`), and the
  label is looked up only when there is an id but no instance — a draft restored from
  IndexedDB. It throws `EntifixLogicError` on a search property the target does not
  declare `filterable`, because the service would answer `400` and the user would
  read it as "there are no brands".
- **What may be picked** is never the UI's call: `config.loadUc` is the seam (a domain
  use-case can restrict the set), with `baseFiltering` as the lighter version — ANDed
  into every request and never shown in the filter panel.
- **`EntityForm` takes `linkSources` keyed by accessor name**, so an entity that
  declares a `link` gets an editor for free, plus `onLinkChange` → `useEntityForm`'s
  `setLink`, which writes the id into the draft and remembers the instance in `links`.
  Submit reconstructs with `applyEntityLinks` (see
  [ENTIFIX.md](./ENTIFIX.md#writing-a-relation-back-applyentitylinks)), so a relation
  travels embedded or as a key because _the entity_ says so — the form wrapper no
  longer knows the difference.
- **A `string` member gets the same editor**, and that is not a special case bolted
  on. When the target lives in **another slice's store** a typed `EntityLink` is both
  an illegal import and a cross-store join, so the member is a bare foreign key
  ([ADR 0022](./adr/0022-v1-marketplace-module-boundaries.md); `ProductSpecification`
  holds `brandId`/`categoryId` into `catalog-reference`). Nothing about the editor
  changes — `EntityLinkInput` writes `String(target.id)` into the draft either way,
  and `applyEntityLinks` skips a non-`link` descriptor, so the id simply stays the
  truth. The one type test lives in `EntityForm`'s `PICKABLE_TYPES` (`link`,
  `string`); a source aimed at anything else throws rather than being dropped,
  because a dropped source is indistinguishable from a read-only field.
  The label/search members come from the descriptor, and a scalar id's `@accessor()`
  cannot name them (it may not import the target), so the entity-tight wrapper states
  them at the `useEntityLinkSource` call. The same `links` entry is what a list
  cell resolves the id through, so the cell shows the target's name — or an em
  dash when unset — and never the id (entifix 0.20.0).
- **The target must declare its search member `filterable`.** That metadata is also
  the server-side RSQL allowlist, so losing it fails silently at both ends: the
  service answers `400` and the picker renders it as an empty suggestion list.

One `useEntityLinkSource` call per relation, in the entity-tight wrapper: React's
hook count must stay fixed, and a generic per-field host would have to live in
controls, which cannot call an integration hook.

**Deferred**: `linkCollection` (chips + checkbox rows) — the port and
`applyEntityLinks` are shaped for it, but a to-many relation still renders read-only.

### Editing an owned collection

A `composition` is the rows a record **owns** — an order and its lines. They have
no life outside the master, they save in the same write, and they are edited in
place by **`EntityDetailGrid`**, which `EntityForm` mounts by itself for any
`composition` carrying a `childType`. An entity that declares owned rows gets an
editor with no per-entity component, so a generated catalog page needs no change.
The full reasoning is [ADR 0038](./adr/0038-master-detail-the-rows-a-record-owns.md).

- **Form above, table below, and it is a partition.** Every grid renders after
  every field, whatever `order` the member declared — a grid between two labelled
  inputs reads as a field, and it is a second record list.
- **The draft holds two shapes.** `EntityDraft` is
  `Record<string, string | EntityRowDraft[]>`. Scalars are unchanged; read one
  with `readDraftString`, never by assuming the value is a string.
- **A row carries `$key`**, minted `row-N` when the record supplied it and as a
  UUID when the user added it. A child declaring a member of that name throws.
- **Errors are keyed `items[2].quantity`**, by index, because that is the only
  path a Standard Schema issue can carry. Rows are keyed by `$key` because a
  React key cannot be recomputed on every validation.
- **`required` reads two ways**: per row on a child member, "at least one row" on
  the collection member.
- **The keyboard is the point.** `Tab` walks a row and crosses into the next;
  `Enter` anywhere in the last row appends one and lands in its first cell. That
  works because `EntityForm` is a `<Card>` with a `<button onClick>` Save —
  ⚠️ **wrapping it in a `<form>` element would hand `Enter` back to the browser
  and break it.**
- **One live region.** A failing cell carries `aria-invalid` and points at its
  message; the grid carries a single `role="alert"` summary, so a row scrolled
  out of view is still findable and a screen reader is not read the whole grid on
  every keystroke.
- **Totals are a `footer` slot**, never derived: summing an amount in minor units
  across currencies is wrong, and summing a quantity across offerings is
  meaningless.

**Deferred**: reorder (nothing in the metadata says whether a child's order
carries meaning), nested composition, and SQL persistence — a composition
persists in Mongo only.

Effect ships its own `Cache`/`Query`, but TanStack wins on React optimistic ergonomics,
devtools, and the push-invalidation story — and since the fetch stays Effect, we keep both.

## 6. Loading model — server skeletons, then hydrate, then data

Three-phase paint, tuned to kill spinners:

1. **Server RSC (instant, zero fetch)** renders the static chrome skeleton — Sidebar frame, the
   new **TopBar** (user menu from the session cookie, no skeleton needed), the tab-strip frame,
   and the **active tab's** kind-specific skeleton (the active address is known server-side from
   `?tab=`).
2. **Client hydrate** — Zustand reads IndexedDB, the real tab strip fills, the active tab
   reconciles, drafts rehydrate. (The strip has a brief reconciliation settle: server renders the
   active-tab skeleton confidently and the rest as shimmer until hydrate.)
3. **Data load** via `useDataLoading` → skeleton → content. **Skeleton only on first load**;
   thereafter stale-while-revalidate keeps the last data visible and refetches in the background —
   no spinner.

### The loading contract

One question decides the shape: are users waiting for an **action to complete**,
or for **content to appear**? An action keeps its text — `form.saving`,
`auth.sessions.revoking`, and the combobox placeholder while a held link
resolves. Content gets a **skeleton**. Never both in one region: one signal per
region, or the user is being told the same thing twice.

Four rules follow, and each of them is a defect that was actually shipped:

- **A placeholder replaces the content, never stacks above it.** `EntityForm`
  used to render its shimmer _beside_ the field rows, so a loading form was
  twice the height it settled at.
- **The default mirrors the control's own resolved geometry**, which the control
  already holds while loading — `visibleColumns` for `EntityTable`,
  `resolveEntityFormFields` for `EntityForm`, both derived from class metadata
  rather than from the record. So the table draws one shimmer cell per column and
  the form one label+control pair per field, and the swap shifts nothing. A
  single full-width blob spanning the table is what this replaced.
- **First load only.** The gate is `isLoading && items.length === 0`. A refetch
  that already has rows keeps them and dims, with `aria-busy` on the container;
  replacing populated rows with shimmer on every pagination click is a grey
  flash, not a loading state.
- **Skeletons stay `aria-hidden`; the container takes `aria-busy`.** The catalog
  key is not deleted — it moves from visible text to a single `role="status"`
  announcement. Single, because both the grid and the card pivot are always in
  the DOM (CSS picks one), so a live region inside each announced twice. Never
  put `role="alert"` on a skeleton.

Every control taking `isLoading` also takes `skeleton?: boolean | ReactNode` —
`true`/omitted for the built-in default, a node to override, `false` for none.
`EntityLinkInput` and `EntityLinkPicker` are the deliberate exceptions: they take
no `isLoading` prop, reading it off the `EntityLinkSource` port instead, and the
picker's loading state simply _is_ the `EntityTable` it wraps.

For a streaming RSC route the equivalent is a `<Suspense fallback>` built from
the same `Skeleton` atoms — `ProductGridSkeleton`
(`shells/next/marketplace/src/lib/catalog/product-grid.tsx`) is the reference:
same `Grid`, same aspect ratio, so the shell does not reflow. `LoadingBoundary`
is the wrong tool there; it gates on an `isLoading` prop, which a Suspense
boundary does not have.

**Enforcement.** A lint rule for "supports a skeleton" is not writable. What is:
`src/ui/loading-contract.spec.ts` scans the source for components whose props
type declares `isLoading` and fails the build unless each ships a `Loading`
Storybook story — and `test-a11y` proves that story renders, in the entifix
repository's CI.

## 7. Reactive updates and the optimistic contract

A tab opens **one** push stream, and every write settles through **one** mutation API.
The decisions are [ADR 0072](adr/0072-the-realtime-slice-flow-status-and-the-edge.md) (where
the stream lives and who hears what) and
[ADR 0073](adr/0073-the-optimistic-contract-settles-by-push-and-catches-up-from-flow-status.md)
(how a write settles); the mechanism is entifix's `PushChannel` and `useOptimisticMutation`
([entifix ADR 0022](https://github.com/r10c-technologies/entifix/blob/v0.23.14/docs/adr/0022-two-settle-modes-and-the-pending-flow-store.md)).

> **Built by #475–#478.** The back office mounts all of it in `apps/back-office-app/src/app/providers.tsx`:
> the `ToastProvider` and its `ToastRegion`, one module-level push channel, `PendingFlowsProvider`
> reading flow-status through `buildFlowStatusReader`, and one `useReactiveCache` over the topics
> each domain shell exports (`CATALOG_PUSH_TOPICS`, `ORDER_PUSH_TOPICS`). Every generated form with
> a save writes through `buildEntityRestAdapterWrite`, so a `202` keeps it open. Writes that run on
> the flow engine answer `202` — the till's `sell`, a vendor's `dispatch` and a cancellation — and
> `PendingFlowsProvider` is the only pending provider mounted; `PendingTransactionsProvider` is gone.
> The `202` path is also proven in `back-office-app-e2e` with the stream's frames stubbed.

**The stream.** `makeEventSourcePushChannel` opens one `EventSource` per tab at
`/api/realtime/stream`, through the edge to realtime-service. Topics — `entity:<key>`,
`record:<key>:<id>`, `flow:<flowId>` — travel in the URL; a change of interest reopens the
stream with `Last-Event-ID`. The server closes with `event: reauth` before the token expires and
the browser refreshes before reopening, because a reconnect answered `401` kills an
`EventSource` for good. `useReactiveCache` turns a snapshot into a version-guarded
`setQueryData` and a hint into `invalidateQueries`. What a connection may hear is decided
server-side, per connection, and an event with no audience reaches nobody.

**Two settle modes, chosen by the server.**

```
save / delete / verb ─▶ 200 + entity     ─▶ settled   (apply on mutate, rollback on failure)
                     └▶ 202 flowAccepted ─▶ pending   ─▶ flow.completed ─▶ confirmed
                                                       ├▶ flow.waiting   ─▶ confirmed (parked past its commit point)
                                                       └▶ flow.failed    ─▶ failed + rollback + one toast
                         stream was down / resync     ─▶ re-read GET /api/realtime/flow/:id
```

- `makeEntityCrud` routes saves, deletes and verbs through `useOptimisticMutation`, so a
  generated screen never branches on a status code.
- ⚠️ **The money rule:** a pending result never renders as captured, paid or placed. The status
  set is `pending`/`confirmed`/`failed` and nothing finer.
- Pending flows live in `PendingFlowsProvider`, over IndexedDB, keyed by the workspace scope —
  JSON only, an id and an intent, never an instance (ADR 0032). The storefront's scope is
  anonymous and keeps flow ids only.
- ⚠️ A reopened stream is sent `resync` for every topic, flow topics included, and the browser
  re-reads each pending flow from flow-status. The server never replays a flow's state onto the
  stream: the push adapter's resume hook is not told who is listening (ADR 0072, revised).
- ⚠️ A flow that parks **past its commit point** settles there, not at its end: a vendor's
  `dispatch` confirms when the delivery flow waits on the courier (`flow.waiting`, or a catch-up
  reading `waiting` with `committed`), so the report's own verbs are free while it waits days.
  A wait before the commit point stays pending (ADR 0073, revised).
- ⚠️ A `404` from flow-status means _not projected yet_, never _failed_. The flow stays pending up
  to `PENDING_FLOW_MAX_AGE_MS` (30 min), then is dropped silently.
- A failure arrives with a `code` that is its `errors` key and is toasted through
  `useErrorMessage`; the toast stays until dismissed.
- ⚠️ A pending create **stays on its form** until it settles, and keeps its input on failure. It
  is never patched into a list: the list refetches on mount and the row vanishes (measured in
  ADR 0043, kept by 0073).

## 8. Design-system fit

The workspace chrome stays inside the locked token contract (`@entifix/style`: semantic
`--color-*`, Utopia spacing/type steps, radius/shadow/motion tokens) and the flex-first layout
primitives. The **signature** element is the tab strip: the active tab dissolves its lower edge
into the workspace surface, and each tab carries a live **autosave pulse** — the chrome makes
"your parallel work is saved" visible, the one thing this product does that a browser's tabs do
not. `Skeleton`, `TopBar`, and `Menu` are new **agnostic** controls (in `@entifix/react-controls`,
with Storybook stories); the stateful wiring (stores, registry, nav host) lives in the Next
shells, per the design-system rule.

## Component / package map

| Concern                                                                                                                                                                                           | Package                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| TanStack wrapper, `entityQueryKey`, `ReactiveChannel` port, `useDataLoading`/mutation guts, `useEntityForm`, `useEntityLinkSource`                                                                | `@entifix/react-integration`          |
| Agnostic UI: `EntityTable`/`EntityForm` (+`FieldControl`, `EntityLinkInput`/`EntityLinkPicker`), `Skeleton`, `TopBar`, `Menu`, `TabStrip`                                                         | `@entifix/react-controls`             |
| `TabKind` registry, `tabsStore`/`draftsStore`, `EntityNavHost`, workspace shell chrome                                                                                                            | `@entifix/next-shell`                 |
| `PageView({addr})` pages, registrations, adapters                                                                                                                                                 | `@r10c/shells-next-marketplace-admin` |
| `(back-office)` user management over `EntityTable`/`EntityForm`, account surface, sign-in                                                                                                         | `@r10c/shells-next-auth`              |
| The stock surface: items, the movement form and the read-only ledger — the first **Operaciones** screens                                                                                          | `@r10c/shells-next-stock`             |
| The order screens: a vendor's orders, read-only, with the `cancel` verb that starts a cancellation                                                                                                | `@r10c/shells-next-order`             |
| The dispatch worklist: shipments opening on `awaiting-dispatch`, with `dispatch` (which starts the delivery flow) and the courier's reports                                                       | `@r10c/shells-next-fulfilment`        |
| Selling channels and the till                                                                                                                                                                     | `@r10c/shells-next-sales`             |
| A vendor's agreement, commission ledger, settlement runs and payouts                                                                                                                              | `@r10c/shells-next-settlement`        |
| `/workspace` route, `QueryClientProvider`, "Open in workspace" nav, `lib/nav` (the one nav definition, annotated with permissions and entitlements), the three route groups, proxy route handlers | `back-office-app`                     |
| Storefront pages, chrome, `StoreLink`, the catalog read side + cookie cart — all server components                                                                                                | `@r10c/shells-next-marketplace`       |
| `app/[locale]` route tree, `loading.tsx`, cart route                                                                                                                                              | `marketplace-app`                     |

**Navigation is filtered server-side, under two ceilings.** One definition per
app (`lib/nav`) carries a `permission` per item, and the sidebar layout is its
only consumer — a second projection served at `/api/menu` was deleted rather than
kept in step, because nothing had ever fetched it
([ADR 0037](./adr/0037-entitlement-aware-navigation.md)). The first ceiling is
what the roles grant (`can`); the second is what the **organization was
provisioned for**, which an item opts into with `entitled: true` and which reads
the domain segment of that item's own `permission`. Most items omit it: nobody is
provisioned for `catalog-reference`, `config` or `authn`, so gating those would
hide the platform's own vocabulary from every vendor. A session with no
organization skips the second ceiling entirely — an operator is outside it, not
refused by it. Filtering is presentation — the service refuses the request
regardless — which is why the claims behind it may be read from the cookie
unverified. See
[ARCHITECTURE → Authorization](./ARCHITECTURE.md#authorization-role-aspects--permissions).

---

# Part 3 — The storefront (marketplace-app)

The back-office renders in the browser: a client page mounts `EntityTable`,
TanStack fetches, the UI assembles itself. **The storefront inverts that.** It is
public, read-heavy, and the first thing a visitor sees is the product — so the
default is a React Server Component and client code is the exception that has to
justify itself.

## What that costs, and what it buys

|                   | Back-office                         | Storefront                                 |
| ----------------- | ----------------------------------- | ------------------------------------------ |
| Default component | client                              | **server**                                 |
| Locale            | `x-entifix-locale` header → dynamic | `[locale]` route param → **prerenderable** |
| Data              | TanStack over REST, in the browser  | use-case run on the server, in the page    |
| Links             | `LocaleLink` (client)               | `StoreLink` (**server**)                   |
| CTA               | `Button`                            | `ButtonLink` where the click navigates     |
| Mutations         | mutation hooks                      | `<form action={serverAction}>`             |

**The storefront runs on Cache Components** (`cacheComponents: true`, #346):
every route is a static shell prerendered per locale — header, headings,
skeletons — with what reads the catalog, a cookie or the query streamed into
it. The catalog is read in `'use cache'` components and functions on the
shell's `CATALOG_CACHE` (fresh for 60s, dropped after 240s), and that short
`expire` is deliberate: Next leaves it out of every prerender, so nothing from
the catalog is baked in at build time (below), and past the first request each
entry is reused. A cache entry may hold only plain data or rendered output,
never an entity instance, which is why the cached pieces are components and
functions returning plain values (`findCategory`, `isPublished`) rather than
the cells' reads themselves. `/search`, `/cart` and `/order/status/[flowId]` read
the query or a cookie behind their own `loading.tsx`.

⚠️ **A status is sent with the first byte, so no page decides a `404`.** The
static shell goes out before the page runs. The proxy resolves `/p/<id>` and
`/c/<code>` through the same cells first (`catalogSlugExists`, memoized for the
catalog's lifetime, never remembering a failed read) and rewrites a miss onto
`/[locale]/missing`, a static page whose only content is `notFound()`. A failed
read passes through: an outage must not read as a missing product.

⚠️ **A read of one person's data waits for the request** (#827). Reading a
cookie does not end the prerender: a page that reads one is still prerendered
at runtime. Node's `fetch` reads the clock when a response body ends, so an
uncached read that finished inside that stage showed as an unstable
`Date.now()`, intermittently, at sign-in. Every render-time read of a session,
a receipt or a buyer's accounts goes through the shell's `requestFetch`, which
awaits `connection()` first. `request-fetch.spec.ts` fails a module that writes
`cache: 'no-store'` anywhere else; a `'use server'` module is exempt, because
an action already runs at request time.

⚠️ **A page navigated away from stays in the DOM**, hidden by React's
`<Activity>`. A Playwright `getByText` finds the hidden copy too, so e2e looks
text up inside a role query (`getByRole('main')`), which skips what is
hidden.

**Search and every category page are one listing** (`OfferingListing` in the
shell): a facet panel, a count, the sort, a page of cards and entifix's server
`PaginationLinks`, all read from one address through the catalog cell's search
codec and all written back as links. A category page is that listing with the
category set in advance, so its facets, sort and pager are the search page's.
The header's search box is a plain `GET` form carrying only the term, because a
new question starts with no facets.

**The facets count, and the counts are disjunctive** (#350). Beside the page the
listing reads `GET /api/published-offering/$facets` — entifix's facet counter,
[entifix ADR 0012](https://github.com/r10c-technologies/entifix/blob/v0.23.14/docs/adr/0012-facet-counts-are-a-port-of-their-own.md)
— in parallel, through the same `runRead`, so a failed count renders the panel
without numbers and never the page without products. Each facet is counted under
the search **minus its own choice** (`offeringFacetQueries`), so choosing one
brand leaves every other brand its number. The category facet is counted per
node and offered per root, each root summing its subtree (`rollUpFacet`). Only
the checkbox facets count; a value nothing holds shows `0` rather than vanishing.

**On a phone the panel folds away** (#417). Below `sm` the two columns stack, and
an open panel put twenty lines of filters above the first product, so
`FacetPanel`'s `collapsible` mode renders it inside a native `<details>` whose
summary counts the filters in force ("Filtrar (2)"). From `sm` up it is forced
open through `::details-content` and the summary is hidden — both behind
`supports-[selector(::details-content)]`, so a browser without that selector
shows the summary on every screen and a desktop panel that starts closed but
opens, rather than one hidden for good. No script either way.

**Search ignores accents** (#379): `cafe` finds `Café`, `jarron` finds
`Jarrón`, because entifix's `like` folds accents and case in every engine
([entifix ADR 0011](https://github.com/r10c-technologies/entifix/blob/v0.23.14/docs/adr/0011-like-ignores-accents.md)).
Ranking by relevance is not part of it (#441). A card's "Añadir al carrito" is a form posting to the
same Server Action as the product page, with a plain `<button>` wearing
entifix's `button` recipe: `Button` is `'use client'`, and one per tile would be
a client boundary per tile. The cart's quantities are a form per line, so they
change with no script either.

**Every route states its own metadata** through the shell's `*Metadata`
functions, which the app's `generateMetadata` calls and adds nothing to: a title
(the layout's template appends the store's name), a canonical URL and every
locale as an `hreflang` alternate, with `x-default` on the default locale. The
canonical is the path without its query, so a filtered or paged listing does not
split into as many pages as it has filter combinations; the cart is `noindex`.
Each one is resolved against `metadataBase`, read from `STOREFRONT_URL` (the dev
port when unset). A product page also inlines schema.org `Product` JSON-LD,
whose `<` is escaped because every string in it was authored by a vendor. Its
reads are React-`cache`d (`readProduct`), so the page and its metadata share
one request. The shell's own `src` is in the app's
`global.css` `@source` list: before it was, every class only the shell used —
the page frame's `max-w-7xl`, the product page's two columns — was silently
never generated.

**A product picture is fetched at the size it is shown** (#571). Cards and the
product gallery render entifix's `MediaImage` with a `sizes` for their column
and a loader that sends the vendor's URL through Next's image optimizer
(`/_next/image`), which runs inside the storefront. The optimizer fetches only
from `STOREFRONT_IMAGE_HOSTS`, comma-separated exact hostnames (none when
unset), read by both `next.config.js` and the shell's
`media/image-hosts.ts` — a spec holds the two to each other. A picture on any
other host renders as it is, with no `srcset`, so it never disappears. Every
host on the list is a fetch the storefront makes on a stranger's behalf, which
is why the list is never a wildcard.

**The sample stores' pictures are the platform's own** (#676). Each seeded
product has one SVG drawing, generated from the seed data by
`pnpm nx run @r10c/sample-media:generate` into `public/samples/` of both the
storefront and the back office, and committed, so each origin serves its own
copy and a lab fetches no picture from anybody else's host. A specification may
name one as `/samples/<store>/<product>.svg`, the single root-relative URL the
media check accepts (ADR 0061). It is drawn as a plain `src`: the optimizer
only fetches remote hosts.

⚠️ **Nothing from the catalog is generated at build time**, and that is
deliberate rather than an omission: the content comes from marketplace-service,
a build machine has no fleet, and a page prerendered from data the builder could
not read is an _empty catalog_ with a TTL rather than a warm cache. The layout's
`generateStaticParams` lists only the locales, which need no fetch, and the
catalog's short cache lifetime keeps every read out of the prerender. The build
still _runs_ those reads once per locale — they fail soft and log, then are
discarded — so a `could not read` line in the build log is expected
([ADR 0051](adr/0051-the-storefront-reads-the-projection.md)).

## Two rules that are easy to get wrong

**Import from `@entifix/react-controls/primitives`, not the barrel.** The
main entry is one flat re-export, and a bundler cannot drop what the module graph
reaches: importing `Card` from `.` pulled `EntityTable`, `FilterBuilder`, the
column/sort builders and the whole Effect runtime (via the UI-preferences store)
into the storefront's client bundle — 541 KB of back-office UI plus Effect,
shipped to someone looking at a lamp. The `/primitives` entry is the
presentational, entity-free half; the main barrel still re-exports all of it, so
no existing import breaks.

**Anything a server component calls ships from `/server`.** `@r10c/shells-next-marketplace`
splits its surface exactly like `@entifix/next-shell`: `/server` for pages, Server
Actions and `next/headers` readers, `.` for the client islands — and for
`storePaths`, plain data the client not-found page builds its links from. A module that
mixes the two — as `cart-cookie` first did, holding both the pure wire format and
a `cookies()` reader — drags a server-only API into the browser bundle and Next
refuses to build it.

## The cart, and where static-first actually breaks

Cart state lives in a **cookie**, not `localStorage`, so `/cart` renders the
visitor's items in the first response instead of flashing "empty" and correcting
itself after hydration.

The header badge is the one place the model genuinely strains: it sits inside
prerendered pages, which by definition cannot know a count. It ships countless in
the static HTML and fills in client-side via `useSyncExternalStore` — whose
separate server snapshot is what makes the two renders legitimately differ
instead of being a hydration mismatch. Two consequences worth knowing:

- `document.cookie` returns the value **percent-encoded**. The server never sees
  this because Next's `cookies()` decodes for you, so a missing
  `decodeURIComponent` is invisible to every server-side test and shows up only
  as a badge stuck at zero.
- The island reads the cookie on mount, and a Server Action leaves it mounted —
  so add-to-cart **redirects** to the cart. The navigation is the feedback;
  without it the click looks like it did nothing.

## At 320 pixels

The storefront reflows to 320 CSS pixels with no sideways scroll, and what a buyer
came for starts on the first screen of a 320×640 phone (WCAG 1.4.10, #529).
`reflow.mock.spec.ts` measures both. What it took:

- **What a buyer sets once lives in the footer** — the theme switcher.
- **Lists of links fold below `sm`.** `NarrowDisclosure` (`@r10c/utils-react-ui`)
  is a native `<details>` that is forced open, its summary hidden, from `sm` up.
  It folds the masthead's categories, a listing's filters and its sort, so it
  needs no script and no media query in a primitive.
- **The markup is in the order it is painted.** The home page lists products
  before category tiles, and the product page puts the buy column before the
  gallery, which is the right column from `sm` up. Reordering with CSS `order`
  would move the eye and leave Tab behind (2.4.3).
- **The primary touch targets hit at 44px** — add to cart, quantity, checkout,
  the cart link — through the `touch-target` utility in `global.css`, which
  raises `--target-min` rather than writing a size (ADR 0075).

## Proving it, which the mock profile cannot

The fixtures are gone — `fixture-repository.ts`, its spec and `fixtures.ts` all
deleted — and that deletion is only safe because there is now a suite that would
have noticed if the storefront had gone on reading nothing.

⚠️ **The `mock` profile cannot see it.** Every storefront read happens in a
server component, so `page.route()` never sees the traffic and the profile fakes
marketplace-service **inside the Next process** instead
(`apps/marketplace-app-e2e/src/support/server-mocks.mjs`). That is exactly right
for a hermetic run and exactly blind to the question "does this app read a real
backend at all" — a storefront wired to nothing would pass all seventeen mock
specs, before and after the fixtures were removed.

So `storefront.live.spec.ts` walks the same journeys against a seeded fleet, and
begins by asking marketplace-service **directly** whether `published-catalog`
holds the seed's publications. That question is the point: `loadPage` never
rejects, so a fleet whose announcements never arrived renders the storefront's
own "nothing here yet" copy and looks _finished and quiet_. Without the
precondition every journey below it would pass against an empty store.

Two things it needs, neither obvious:

- **marketplace-admin-service must be running**, which is why
  `marketplace-app:dev` now starts it alongside marketplace-service. The
  storefront reads only marketplace-service — but what _fills_ the projection on
  a fresh lab is ADR 0050's rebuild walk, and that runs in the admin service. A
  storefront fleet without it serves an empty catalog forever.
- **The expectations restate the fleet seed rather than importing it**
  (`src/support/live-seed.ts`), the convention `back-office-app-e2e` already
  follows: an e2e project reaching into an app's source couples two runtimes, and
  a seed change nobody mirrored should fail here rather than be absorbed.

```sh
pnpm run mp:dev:reset          # a drifted lab fails the counts, and should
E2E_PROFILE=live MARKETPLACE_SERVICE_URL=http://localhost:3100 \
  pnpm nx e2e marketplace-app-e2e
```

⚠️ One assertion is deliberately weaker than it looks: an unpublished offering's
address is checked for the **absence of the product**, not for a `404`.
`notFound()` raised inside a `layer:shell` package renders the not-found UI
without carrying its status (see ADR 0051's consequences) — asserting `200` would
pin that defect in place, and asserting `404` would fail a page behaving exactly
as recorded.

## The first-load budget

Every storefront build is held to `apps/marketplace-app/bundle-budget.json`
by `pnpm nx run @r10c/marketplace-app:bundle-budget`, which CI's app build runs
beside `build` (#566). It reads the build's own
`.next/diagnostics/route-bundle-stats.json`, gzips each route's first-load
chunks, and fails on a route over its budget, a route that ships `effect`
without saying so, a route with no budget, or a budget whose route is gone.
Budgets sit about 5% over what was measured; one moves only in the commit that
says why.

Two rules keep a route light, and the gate is what notices when one slips:

- **A route imports its own entry**, `@r10c/shells-next-marketplace/routes/<route>`,
  never the `/server` barrel. A server module ships every `'use client'` module
  it reaches as a client reference with its page, rendered or not — through one
  barrel of every page, the home page shipped the order-status island and the
  `effect` runtime behind it.
- **The browser takes entifix's lean entries** — `@entifix/react-controls/primitives`,
  `/i18next`, `/catalogs`, `@entifix/core/i18n`, `@entifix/next-shell/confirm-action`
  — never a package root, which reaches the back office's screens and `effect`
  (entifix ADR 0038). The push channel and the pending-flow store are mounted
  by the order-status route alone (ADR 0073), the one route budgeted with
  `effect: true`.

## Deferred

Product imagery beyond fixed aspect-ratio placeholders. The checkout (`checkout-review-page.tsx`) and Partial Prerendering
(`cacheComponents: true` in `marketplace-app`) are built.

---

# Deferred (workspace)

Making a create **addressable** — `master:<key>:new`, or re-addressing the tab to
`master:<key>:<id>` once it has an id — which is what would give a create an autosaved
draft and let the tab strip finally write `TabState`'s `'saving'` and `'error'`
([ADR 0073](adr/0073-the-optimistic-contract-settles-by-push-and-catches-up-from-flow-status.md));
cross-browser-tab collision sync (BroadcastChannel vs last-write-wins);
stale-draft-vs-server conflict resolution on Save; whole-workspace share link; operations/wizards
tab kinds; server-side TanStack dehydration/prefetch; the to-many link editor
(`linkCollection`) and an ABAC `canLink` policy behind the picker's use-case seam.
