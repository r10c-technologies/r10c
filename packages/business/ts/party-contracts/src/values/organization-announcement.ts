import {
  type AggregateRef,
  type DomainEvent,
  type EntifixFailure,
  Invalid,
  openStruct,
  registerEvent,
} from '@entifix/core';
import { Effect, Schema } from 'effect';

/**
 * A payload this process cannot read, as a typed `invalid` failure. Business
 * family, so the bus quarantines it at once rather than redelivering a message
 * no retry will fix (ADR 0030, ADR 0064).
 */
const invalidPayload = (detail: string) =>
  new Invalid({ errors: [{ pointer: '/data', detail, code: 'malformed' }] });

/**
 * An organization's public face changed, or is being re-stated. Routing key
 * and register name.
 *
 * One name for a create, a rename and a rebuild alike: the consumer replaces
 * what it holds with what it is told, so "first time" and "again" are the same
 * operation, ordered by {@link OrganizationAnnouncement.announcedAt}.
 */
export const ORGANIZATION_ANNOUNCED = 'organization.announced';

/** What one announcement says about one organization. */
export interface OrganizationAnnouncement {
  /** `Organization.id`, which is the `vendorId` a publication carries. */
  readonly organizationId: string;
  /** The name a buyer sees on a seller line. `Organization.name` today. */
  readonly displayName: string;
  /**
   * ISO-8601. When the organization was last written, and therefore the
   * **ordering key** the projector's write guard compares.
   *
   * ⚠️ **The moment of the write, never the moment of the announcement.** A
   * rebuild walk re-announces every organization at its stored stamp, so an
   * old name re-stated during a rebuild cannot outrank a rename that landed
   * while the walk ran (ADR 0061, the same rule ADR 0050 gives a publication).
   */
  readonly announcedAt: string;
  /**
   * Whether the organization ships cash on delivery — whether it is provisioned
   * for `shipping-order-management`. Public, because the storefront offers cash
   * on delivery per seller from it; never authoritative, because payment's own
   * `cod-eligible` check is what a checkout is refused by (ADR 0070).
   */
  readonly acceptsCod: boolean;
  /**
   * Whether the organization is provisioned for `stock-management` — whether a
   * checkout may hold its stock. What the coordinator verifies a vendor's
   * segment against, rather than trusting what the caller said (ADR 0066).
   */
  readonly holdsStock: boolean;
  /**
   * Whether the organization takes payment links — paid through its own
   * acquirer and confirmed by its staff (ADR 0081 §1). Authored by the
   * organization's `admin` rather than provisioned: it names a tender, not a
   * domain. Public, because the storefront offers it per seller; never
   * authoritative, because the coordinator refuses a link to a seller whose
   * published record says otherwise.
   */
  readonly acceptsLink: boolean;
  /**
   * The WhatsApp number buyers may write to, as E.164, or `''` for none
   * (#671). Public by its nature: the seller states it for buyers to use.
   */
  readonly whatsappNumber: string;
  /**
   * Whether the seller is one of the lab's sample stores, whose prices are
   * illustrative (#676). Public, because the storefront says so beside every
   * product and on the seller's page.
   */
  readonly sampleStore: boolean;
  /**
   * Whether the operator suspended the seller (ADR 0097). Public, because the
   * storefront stops showing what a suspended seller sells; never the whole
   * check, because the coordinator refuses a suspended seller's segment from
   * this same record and sign-in refuses its members from the store itself.
   */
  readonly suspended: boolean;
  /**
   * The seller's fiscal identity, which the checkout copies onto every order
   * it writes for this seller (ADR 0078 §6). **Required**: an order placed
   * without it is a fact that cannot be recovered later, so an announcement
   * missing it is refused rather than read as blank (ADR 0049 as revised by
   * ADR 0078). A seller's NIT is printed on every document they issue, which
   * is why a projection any storefront visitor may read can carry it.
   */
  readonly fiscal: SellerFiscalIdentity;
}

/** What a seller's documents are issued under. */
export interface SellerFiscalIdentity {
  readonly taxId: string;
  readonly legalName: string;
  /**
   * `tax-policy`'s `TaxRegime`, carried as a string: a contract package is
   * `business:policy` and may not import another, so the consumer narrows it
   * with `isTaxRegime` where it applies a rule.
   */
  readonly taxRegime: string;
  readonly establishmentCode: string;
}

/** The schema of {@link SellerFiscalIdentity}, shared by every contract that carries it. */
export const SellerFiscalIdentitySchema = Schema.Struct({
  taxId: Schema.String.check(Schema.isPattern(/\S/)),
  legalName: Schema.String.check(Schema.isPattern(/\S/)),
  taxRegime: Schema.String.check(Schema.isPattern(/\S/)),
  establishmentCode: Schema.String.check(Schema.isPattern(/\S/)),
});

/**
 * The message id, and therefore the **deduplication key**:
 * `<organizationId>:<announcedAt>`.
 *
 * Keyed on the moment as well as the subject, because one organization is
 * announced many times — a rename is its own message, while a rebuild that
 * re-states an unchanged organization reproduces the original id exactly and
 * the outbox's unique index recognises it.
 */
export const organizationEventId = (
  announcement: OrganizationAnnouncement,
): string => `${announcement.organizationId}:${announcement.announcedAt}`;

/**
 * Wraps an announcement as a routable message from `source` — the emitting
 * **slice** (`auth`), never the deployment (ADR 0029).
 */
export const organizationAnnouncedEvent = (
  announcement: OrganizationAnnouncement,
  source: string,
): DomainEvent<OrganizationAnnouncement> & {
  aggregate: AggregateRef;
  version: number;
} => ({
  name: ORGANIZATION_ANNOUNCED,
  id: organizationEventId(announcement),
  source,
  at: announcement.announcedAt,
  correlationId: announcement.organizationId,
  // The organization is the aggregate and its announcement stamp the version,
  // so a rebuild re-stating it at its own stamp is the same version, not a
  // newer one.
  aggregate: { type: 'organization', id: announcement.organizationId },
  version: Date.parse(announcement.announcedAt),
  data: announcement,
});

/** A string with something in it besides whitespace. */
const Filled = Schema.String.check(Schema.isPattern(/\S/));

/**
 * What an announcement's `data` must hold. A stamp that does not parse cannot
 * be compared, and a guard comparing `NaN` lets every message through, so the
 * stamp must parse as a date.
 */
export const OrganizationAnnouncementSchema = openStruct({
  organizationId: Filled,
  displayName: Filled,
  announcedAt: Filled.check(
    Schema.makeFilter(value => !Number.isNaN(Date.parse(value))),
  ),
  // Optional as a safety property: a reader rejecting a payload quarantines it,
  // and absent reads as a seller who does not ship cash on delivery.
  acceptsCod: Schema.optional(Schema.Boolean),
  holdsStock: Schema.optional(Schema.Boolean),
  acceptsLink: Schema.optional(Schema.Boolean),
  whatsappNumber: Schema.optional(Schema.String),
  sampleStore: Schema.optional(Schema.Boolean),
  suspended: Schema.optional(Schema.Boolean),
  fiscal: SellerFiscalIdentitySchema,
});

// Audience-free: an announcement is folded into the published-vendor
// projection, which any storefront visitor may read, and no person is ever
// sent it.
registerEvent(ORGANIZATION_ANNOUNCED, OrganizationAnnouncementSchema, {
  versioned: true,
  audience: 'none',
});

/** Reads an announcement's `data` through the registered schema. */
export const readOrganizationAnnouncement = (
  data: unknown,
): Effect.Effect<OrganizationAnnouncement, EntifixFailure> =>
  Effect.map(
    Schema.decodeUnknownEffect(OrganizationAnnouncementSchema)(data, {
      errors: 'all',
    }).pipe(
      Effect.mapError(error =>
        invalidPayload(
          `organization announcement payload is malformed: ${error.message}`,
        ),
      ),
    ),
    ({
      organizationId,
      displayName,
      announcedAt,
      acceptsCod,
      holdsStock,
      acceptsLink,
      whatsappNumber,
      sampleStore,
      suspended,
      fiscal,
    }) => ({
      organizationId,
      displayName,
      announcedAt,
      acceptsCod: acceptsCod === true,
      holdsStock: holdsStock === true,
      acceptsLink: acceptsLink === true,
      whatsappNumber: whatsappNumber ?? '',
      sampleStore: sampleStore === true,
      suspended: suspended === true,
      fiscal: {
        taxId: fiscal.taxId,
        legalName: fiscal.legalName,
        taxRegime: fiscal.taxRegime,
        establishmentCode: fiscal.establishmentCode,
      },
    }),
  );
