# 84. A catalog import is a record, and a row is one unit

- Status: Accepted
- Date: 2026-11-25
- Revised: 2026-11-26 — a row whose SKU names an offering updates it (§8);
  the import is no longer create-only (§6)
- Revised: 2026-11-27 — an update keeps the sale terms a row left empty, and
  the store decides two sheets racing on one new SKU (§8)
- Revised: 2026-11-29 — a row the browser could not read reaches the
  record as a rejection (§2, #786)
- Revised: 2026-11-29 — a row sets a variant, a kit and suggestions by SKU
  (§9, #794)
- Revised: 2026-11-30 by [ADR 0014](0014-entity-specifications-and-the-characteristic-dictionary.md) —
  a `característica:<code>` column states a characteristic (§9, #799)
- Revised: 2026-12-03 — the reader, the row loop, the record's write and the
  wizard are entifix's sheet import (entifix ADR 0037), which the customer
  import (ADR 0088 §8, §10) runs on too; a row raced by another attempt at
  its sheet is read from its claim by the loop, not by each importer (§2, §4,
  §5, §7, #822)
- Area: business
- Read when: bulk-loading records — a row is one claimed unit
- Revised: 2026-12-08 — Accepted: built in full and rehearsed in the three verticals (#770, #792, #807, #825).

## Context

The first customers are small merchants: a hardware store, a phone-accessory
shop, a leather supplier (`verticals-research.md`). Each already has a
catalog of hundreds of products, kept in a spreadsheet. The back office offers
two ways to put one in: the product form, and the guided product setup
(ADR 0045). Both create one product at a time. A demo that starts with typing
three hundred products is a demo that does not happen. Discussion #615 asked
for a bulk import with a report of the rejected rows.

The fleet already has what one product needs, spread over four writes:

- the specification's create, which draws `code` from a per-organization
  counter in the same unit of work (ADR 0079 §1);
- the offering's save, whose `status`, `saleUnit` and stock source are
  server-owned (ADR 0047, ADR 0082 §3);
- the price's save, which carries stored tiers across and checks them
  (ADR 0082 §8);
- the release and publish verbs, each one conditional write, a publication
  announced from the outbox in the same transaction (ADR 0028, ADR 0068).

Calling those four once per row from a loop would leave a sheet half-written
the moment one call failed: a product with no offering, an offering with no
price. A retry would draw a second code for the row whose specification was
already written.

## Decision

1. **The browser parses the sheet, and the service receives rows.**
   `.csv` is read with `papaparse` (which detects the `;` a Spanish-locale
   spreadsheet writes) and `.xlsx` with `read-excel-file`, keeping numbers as
   the text the workbook holds. Both are in the back office's shell
   (`@r10c/shells-next-marketplace-admin`), the composition that picks a
   library, never in a cell or the business package. The file is not uploaded
   or stored. So unlike a payment receipt (ADR 0081 §8) it needs no store and
   no deletion date.

2. **Reading a sheet is one pure function, run on both sides.**
   `readImportSheet`, `toImportRows` and `importRowRefusal` in
   `@r10c/business-ts-product-configuration-management` read headers in
   either locale (accent- and case-blind, ADR 0044), scale money by the
   currency's minor unit as `Intl` knows it, scale quantities by the sale
   unit (ADR 0082 §1), and ask each row what a form save would ask: a
   sellable rule, a known `pricePer`, tiers that step down, `universal`
   alone, an `https` image. The wizard's preview runs them to show each row's
   problem before anything is sent. The use case runs `importRowRefusal`
   again on every row it receives and trusts nothing the browser said.
   Every row the browser could read is sent, importable or not, so the
   service refuses it itself; a row it could not read at all (a cell no unit
   or number is spelled by, a name that matches nothing) is sent apart, as its
   row number, column and one of those two codes, and the record counts it
   rejected (#786). It writes nothing, so it needs no second check.

   Since #822 the part of this that is not the catalog's is entifix's
   (entifix ADR 0037): `readSheet` reads a `SheetLayout` — headers, required
   columns, the codes a sheet is refused with, and an open column such as
   `característica:<code>` — and `currencyDigits` scales money. What stays
   here is what a catalog row means.

3. **A name is resolved in the browser, as the form's pickers resolve it.**
   A brand, category or phone model is matched by name against the active
   records of `catalog-reference`, which the back office already reads
   through `/api/marketplace`. The service receives ids and treats them as a
   form save does: as plain ids into another slice's store, which no write
   joins (ADR 0022). A name that matches nothing is that row's
   `importReferenceUnresolved`.

4. **A row is one unit of work, claimed by `<key>:<row>`.**
   `CatalogImportCommands.importRow` writes the specification, its offering
   and its price in one Mongo transaction. The code is drawn from the counter
   the create draws from. For a sheet put on sale, the version is released
   and the offering published in the same unit, with `catalog.published`
   emitted to the outbox. The unit claims `<Idempotency-Key>:<row number>` in
   `command_inbox` and replays the ids it wrote. A failed row leaves nothing
   behind and spends no code. A resubmitted sheet answers each row it already
   wrote and writes the rest.

   The loop is entifix's `runSheetImport`: it refuses a sheet past its cap
   before reading a row, counts the rows the browser could not read, and
   after any refusal reads the row's claim again, so a row another attempt at
   the same sheet wrote in the meantime is answered as written rather than
   refused (entifix ADR 0037).

   The code is part of the content a release hashes and a publication copies
   (ADR 0079 §1). So the domain hands the store a `seal`: it runs inside the
   unit after the code is drawn and answers what to announce. The domain
   decides, and the store numbers.

5. **The import is a record, and the record is the report.** `CatalogImport`
   lives in the `catalog` store. Its id is the request's `Idempotency-Key`,
   and it holds the file's name, the mode, the counts and a `rejections`
   composition of `{ rowNumber, code, column }`. Each `code` is an `errors`
   catalog key, so `@r10c/i18n-check` covers it. It is written once, claimed
   under `catalog-import:<id>` by entifix's `writeRecordOnce`, so two
   attempts racing on one sheet report one outcome, and a stored record that
   no longer revives is a protocol failure, never a second write. Its routes are reads, and `creatable: false` keeps "New" off its
   list. It is append-only, like a commission entry, so it carries no
   revision.

6. **A row creates unless its SKU names an offering; capped; synchronous.**
   A row with no SKU, or one the catalog does not hold, creates a product
   and keeps its SKU. Such a row is refused `importDuplicate` when its name
   repeats an earlier row without a SKU, or names a specification the catalog
   holds in design or on sale. Which of two same-named products a
   sheet means is not something to guess. The claim is read **before** the
   name check, so a retried sheet is not refused for the products its first
   attempt created. Two imports racing on one new name are not caught, exactly
   as two people creating it through the form are not. A sheet past
   `catalog.importMaxRows` (500, seeded) is refused `importTooLarge` whole,
   before any row is written. Every row is answered in the one request.

7. **The verb is `unbound`, opened by its wizard.**
   `POST /api/catalog-import/import` is the `import` use case on
   `CatalogImport`, `binding: 'unbound'`, with `form: 'catalog-import'`, so
   no generic surface offers it as a button. Its permission,
   `product-configuration-management:catalog-import:import`, is held by
   `admin`, beside `publish`. The wizard (ADR 0045: mode → file → review) is
   guarded by that permission rather than by `write`, because the verb is the
   only route behind it. Its draft holds the parsed rows and the key, never a
   `File` (ADR 0032), so a refreshed tab resumes the review and a resubmit
   resumes the import. The wizard is entifix's `SheetImportWizard`, given
   the mode as its one choice and the references it resolves names against
   before it reads the sheet.

8. **A row whose SKU names an offering updates it.** `ProductOffering.sku`
   is the vendor's own code, unique within the organization's catalog store
   (entifix ADR 0034). A row carrying a SKU the catalog holds changes that
   offering's name, step, minimum and price (amount, currency, price per,
   tiers), and nothing else:

   - **A sale-term cell left empty keeps what the offering has.** An empty
     unit, price per, step, minimum or tiers cell is read as its default for
     a new product, and the row says which it defaulted; an update keeps the
     stored value instead, so a sheet of SKUs and prices changes prices and
     nothing else. The terms that result are checked as a save checks them
     (`saleRuleInvalid`, `priceTiersInvalid`): a lower price under the tiers
     it keeps can leave a tier no cheaper than the base.
   - **The unit is never changed.** A row whose unit differs is refused
     `saleUnitFixed`: `set-sale-unit` owns it (ADR 0082 §8). An empty unit
     cell is the offering's unit; but the row's quantities were read in the
     default one, so a row that leaves the unit empty and states a step,
     minimum or tiers for an offering sold in another unit is refused
     `saleUnitFixed` too, rather than read in the wrong scale.
   - **The product's details are the specification's.** A description,
     brand, category, fit or picture cell left empty keeps what the product
     has, and one repeating it passes. One that differs is refused
     `importSpecificationChanged` with its column: a released version is
     changed by revising it (ADR 0079), never from a sheet.
   - **An offering on sale is republished in the same unit**, whatever the
     sheet's mode, checked as `publish` checks it: an active specification
     (`specificationNotActive`), a drawable base (`stockSourceInvalid`) and
     sellable components (`kitInvalid`). A draft stays a draft. The mode
     decides only what a created row becomes.
   - **One unit, claimed by the same key.** `CatalogImportCommands.updateRow`
     writes the offering and its price, each conditional on the revision it
     was read at, with the announcement. If either moved since, nothing is
     written or claimed, and the row is refused `staleRevision`. Its claim
     replays `change: 'update'`, so a resumed sheet counts as its first
     attempt did, in `updatedCount` beside `createdCount`.
   - **A SKU the sheet repeats** is refused `importDuplicate` on every row
     after the first. One row changes one product.

   The preview cannot tell an update from a create: only the catalog knows
   which SKUs it holds. It says how many rows carry one. Two imports creating
   one new SKU at once are caught by the store, as two forms are: the import
   cell ensures the offering's unique index before it writes
   (`ensureEntityIndexes`, entifix ADR 0034), and the row whose insert finds
   the SKU taken answers `skuTaken` and is refused `importDuplicate` on
   `sku`, unless its own sheet's other attempt claimed it.

### 9. A row names other products by SKU: a variant, a kit, suggestions

Three groups of columns name **other** products, each by SKU — one the
catalog holds, or an earlier row of the same sheet, which has committed by
then. A SKU that names neither is `importReferenceUnresolved` on its column.

- **`variantOf` and `color`, `size`, `finish`, `capacity`.** The axis cells
  make the row a variant ([ADR 0085](0085-variants-are-offerings.md)). With
  `variantOf` the row joins that offering's product: it **pins its
  specification** instead of creating one, so it states no merchandising of
  its own (`importSpecificationChanged` on the first such cell), and a
  publishing sheet needs that specification `active`
  (`specificationNotActive`). Without `variantOf`, the row is the first
  variant of a new product. A `variantOf` with no axis cell is unreadable.
- **`kit`** — `SKU × n; SKU`, a count of one when left out — makes the row a
  kit ([ADR 0086](0086-a-kit-sells-several-offerings-at-one-price.md)).
- **`suggests`** — `SKU; SKU` — names what to suggest beside it
  ([ADR 0087](0087-a-suggestion-is-authored-or-learned.md)).

**The verbs' own rules, asked by the same code.** `set-kit` and
`set-variant` ask theirs through `kitRefusalOf` and `variantSlotOf`, and the
import asks the same two before anything is written, refusing with the
verb's code (`kitInvalid`, `variantInvalid`, `suggestionsInvalid`) on the
column. The shapes — four suggestions, ten components, three axes, each
once — are `importRowRefusal`'s, so the preview shows them too.

**Still one unit.** A pinned row writes no specification and draws no code.
A variant's combination is claimed in the same transaction as its offering,
through the slot `set-variant` claims (`claimVariantSlot`), before anything
is sealed. Two rows or two sheets taking one colour leave one winner, and
the loser is refused `variantInvalid` with nothing written. A publishing row
announces what one kit takes from each component and the suggestions on
sale, exactly as `publish` would.

**An update row** may set or replace the kit and the suggestions; an empty
cell keeps what the offering has, as §8 keeps sale terms. Its variant cells
may only state what the offering already is: which product an offering
belongs to, and which variant of it, is `set-variant`'s to change
(`importSpecificationChanged`).

**A characteristic is a column of its own**, `característica:<code>` or
`characteristic:<code>`, the prefix read folded and the code kept as typed
(ADR 0014); a code that is not camelCase is an unknown column. The browser
resolves a code the dictionary holds to its term — label in the sheet's
language, type, values — and any other to the vendor's own text. A row that
creates its product declares those characteristics on its new specification
and states their values; a variant row, or a row naming a SKU, only states
values, checked against the version it pins, and an update keeps the values
its row leaves empty. A refusal is the save's own code
(`characteristicsInvalid`, `characteristicValuesInvalid`), and a publishing
row with a required characteristic empty is refused
`characteristicsIncomplete`, as `publish` refuses it.

## Consequences

- A merchant's spreadsheet becomes a catalog in one request, as drafts to
  review or on sale at once, and every refused row is listed with the column
  to fix.
- A retry is always safe: a row is all or nothing, and a key replays.
- The shell's bundle carries two parsers, loaded only on the import screen.
- A sheet of SKUs and prices is a price list: re-importing it reprices the
  catalog, and what is on sale is republished at once.
- A sheet builds a whole phone-accessory catalog — the colours of a case, the
  kit of a case and its protector, what to suggest beside each — without a
  form per product (§9).
- Remnants as inventory units (Discussion #614) would arrive as further
  columns once their model exists.

## Considered

- **Upload the file and parse it in the service.** That would mean a binary
  route, a parser in a cell, and a file to store and expire, for no gain: the
  preview needs the parse in the browser anyway, and the service re-checks
  every row regardless.
- **One flow per import on the durable engine (ADR 0066).** Rows do not
  depend on one another and touch one store, so there is no saga and no
  compensation. The per-row claim gives what the engine's journal would,
  without a coordinator.
- **One transaction for the whole sheet.** Five hundred products in one
  Mongo transaction exceeds what a transaction should hold, and one bad row
  would refuse the whole sheet. The vendor wants the opposite.

## Trigger

Promoted to Accepted on 2026-12-08 (#701). The record was written with its
build (#769, #770) and carried no trigger of its own; the catalog import, the
customer import and the price import all run on it (#807, #825), and it
passed the MVP-6 rehearsal (#792).
