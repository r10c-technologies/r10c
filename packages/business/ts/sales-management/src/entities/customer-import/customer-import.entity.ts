import {
  type SheetImportStatus,
  SheetImportStatuses,
  SheetImportStatusTones,
} from '@entifix/business';
import type { Entity, EntityId } from '@entifix/core';
import { accessor, entity } from '@entifix/core';

import {
  type CustomerImportSheet,
  CustomerImportSheets,
} from '../../values/customer-import-sheet-kind';
import {
  type CustomerImportRejection,
  CustomerImportRejectionRow,
} from './customer-import-rejection-row';

/**
 * One bulk load of a vendor's customers from a sheet — who they are, how much
 * credit each one has and what each one already owed — and what became of
 * each row ([ADR 0088 §8](../../../../../../../docs/adr/0088-a-vendors-customer-a-price-list-and-a-credit-account.md)).
 *
 * **A record, not a response**, exactly as a catalog import is (ADR 0084 §5):
 * the rows it refused are the vendor's to-do list. Its id is the import's own
 * `Idempotency-Key`, so a resubmitted sheet finds this record instead of
 * writing a second. Append-only, so it carries no revision.
 *
 * Nothing here is authored: the import verb writes every member and the
 * entity's routes are reads — so no member is `required` (a hidden rule still
 * runs) and none is `readonly`, which would drop it from serialization.
 *
 * Tenant plane, `sales` store. The sheet itself is never stored.
 */
@entity({
  labelMember: 'fileName',
  domain: 'sales-management',
  key: 'customer-import',
  labelKey: 'entity:customer-import.label',
  pluralKey: 'entity:customer-import.plural',
  // Only the import verb writes one: no list of it offers "New".
  creatable: false,
})
export class CustomerImport implements Entity {
  // #region properties
  #id?: EntityId;
  #fileName: string;
  #sheet: CustomerImportSheet = 'customers';
  #status: SheetImportStatus = 'completed';
  #importedAt?: Date;
  #rowCount = 0;
  #createdCount = 0;
  #updatedCount = 0;
  #rejectedCount = 0;
  #rejections?: readonly CustomerImportRejection[];
  // #endregion

  constructor(fileName = '') {
    this.#fileName = fileName;
  }

  // #region accessors
  @accessor({ type: 'id', labelKey: 'entity:customer-import.fields.id' })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:customer-import.fields.fileName',
    sortable: true,
    filterable: true,
  })
  get fileName(): string {
    return this.#fileName;
  }
  set fileName(value: string) {
    this.#fileName = value;
  }

  @accessor({
    type: 'enum',
    labelKey: 'entity:customer-import.fields.sheet',
    enumValues: CustomerImportSheets,
    enumLabelKey: 'entity:customer-import.values.sheet',
    filterable: true,
  })
  get sheet(): CustomerImportSheet {
    return this.#sheet;
  }
  set sheet(value: CustomerImportSheet) {
    this.#sheet = value;
  }

  @accessor({
    type: 'enum',
    labelKey: 'entity:customer-import.fields.status',
    enumValues: SheetImportStatuses,
    enumTones: SheetImportStatusTones,
    enumLabelKey: 'entity:customer-import.values.status',
    filterable: true,
  })
  get status(): SheetImportStatus {
    return this.#status;
  }
  set status(value: SheetImportStatus) {
    this.#status = value;
  }

  @accessor({
    type: 'date',
    labelKey: 'entity:customer-import.fields.importedAt',
    sortable: true,
    filterable: true,
  })
  get importedAt(): Date | undefined {
    return this.#importedAt;
  }
  set importedAt(value: Date | undefined) {
    this.#importedAt = value;
  }

  @accessor({
    type: 'number',
    labelKey: 'entity:customer-import.fields.rowCount',
    sortable: true,
  })
  get rowCount(): number {
    return this.#rowCount;
  }
  set rowCount(value: number) {
    this.#rowCount = value;
  }

  @accessor({
    type: 'number',
    labelKey: 'entity:customer-import.fields.createdCount',
    sortable: true,
  })
  get createdCount(): number {
    return this.#createdCount;
  }
  set createdCount(value: number) {
    this.#createdCount = value;
  }

  /** Rows whose tax id named a customer the vendor already had. */
  @accessor({
    type: 'number',
    labelKey: 'entity:customer-import.fields.updatedCount',
    sortable: true,
  })
  get updatedCount(): number {
    return this.#updatedCount;
  }
  set updatedCount(value: number) {
    this.#updatedCount = value;
  }

  @accessor({
    type: 'number',
    labelKey: 'entity:customer-import.fields.rejectedCount',
    sortable: true,
  })
  get rejectedCount(): number {
    return this.#rejectedCount;
  }
  set rejectedCount(value: number) {
    this.#rejectedCount = value;
  }

  /** Absent, never `[]`, when every row was written. */
  @accessor({
    type: 'composition',
    childType: () => CustomerImportRejectionRow,
    labelKey: 'entity:customer-import.fields.rejections',
    countLabelKey: 'entity:customer-import.counts.rejections',
  })
  get rejections(): readonly CustomerImportRejection[] | undefined {
    return this.#rejections;
  }
  set rejections(value: readonly CustomerImportRejection[] | undefined) {
    this.#rejections = value;
  }
  // #endregion
}
