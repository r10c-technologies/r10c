import type { EntityRepositoryTag } from '@entifix/business';
import type {
  EntityMetadataSource,
  EntityUseCaseRunner,
  EntityWriter,
} from '@entifix/core';
import type {
  ImportCustomerPricesPayload,
  ImportCustomersPayload,
} from '@r10c/business-ts-sales-management';
import type { SheetTable } from '@r10c/utils-ts-sheet';
import type { Context } from 'effect/Context';

/** What became of a submitted customer import: its record, or the refusal's code. */
export type CustomerImportOutcome =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly code: string };

/** The customer import's browser half (ADR 0088 §8). */
export interface CustomerImportPort {
  /** A picked sheet's cells, the header row first. */
  readTable(file: File): Promise<SheetTable>;
  /** Run the import under `key`, the import's id and every row's claim root. */
  submit(
    key: string,
    payload: ImportCustomersPayload,
  ): Promise<CustomerImportOutcome>;
  /** Run a price sheet's import under `key` (ADR 0088 §10). */
  submitPrices(
    key: string,
    payload: ImportCustomerPricesPayload,
  ): Promise<CustomerImportOutcome>;
}

/** One customer's statement as sales-service states it (ADR 0088 §6). */
export interface CustomerStatement {
  readonly balance: number;
  readonly creditLimit: number;
  readonly available: number;
  /** `''` while the account was never opened. */
  readonly currency: string;
  readonly aging: Readonly<
    Record<'current' | 'days31to60' | 'days61to90' | 'over90', number>
  >;
  /** Past its due date by the customer's terms (ADR 0091 §2). */
  readonly overdue: number;
  readonly termDays: number;
  /** Interest charged and not yet waived (ADR 0091 §4). */
  readonly interestOpen: number;
  readonly movements: readonly {
    readonly id: string;
    readonly kind: string;
    readonly amount: number;
    readonly currency: string;
    readonly orderNumber?: string;
    readonly reference?: string;
    readonly recordedAt: string;
  }[];
}

export interface SalesAdapters {
  salesChannelWriter: EntityWriter;
  salesChannelRest: Context<EntityRepositoryTag>;
  /**
   * The published projection the till prices from, read through the host's
   * marketplace proxy. It is a *different backend* from the one above, which is
   * the whole reason it is a second adapter rather than a second entity on the
   * first: a counter sale sells what the storefront sells, at the price the
   * storefront shows.
   */
  publishedOfferingRest: Context<EntityRepositoryTag>;
  /**
   * What buyers bought with an offering, as marketplace-service learned it from
   * orders (ADR 0087 §5): ids only, most often first, and none when it cannot
   * answer — a till suggestion is a hint, never a step the sale waits on.
   */
  companionsOf: (offeringId: string) => Promise<readonly string[]>;
  /** The served affordance document, through the host's same-origin proxy. */
  metadata: EntityMetadataSource;
  /** A vendor's own customers (ADR 0088), and their verbs. */
  customerRest: Context<EntityRepositoryTag>;
  customerWriter: EntityWriter;
  customerUseCases: EntityUseCaseRunner;
  /**
   * One customer's statement, or `undefined` when it cannot be read — a
   * region that cannot load says so and offers a retry.
   */
  statementOf: (customerId: string) => Promise<CustomerStatement | undefined>;
  /** What each customer import did, read-only (ADR 0088 §8). */
  customerImportRest: Context<EntityRepositoryTag>;
  customerImport: CustomerImportPort;
}
