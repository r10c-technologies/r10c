/**
 * What the review form's client half needs: its field names, its tenders and
 * its empty state, with nothing behind them. The checkout's server half
 * decodes the same fields against the order contract's schema; kept apart, a
 * browser rendering the form ships none of it (#566).
 */

/**
 * How a buyer pays one seller: a card at checkout, cash on delivery, or a
 * payment link the seller sends and confirms (ADR 0081).
 */
export type Tender = 'card' | 'cod' | 'link' | 'account';

const TENDERS: readonly Tender[] = ['card', 'cod', 'link', 'account'];

/** The form field prefix a seller's tender travels under, `method:<id>`. */
export const TENDER_PREFIX = 'method:';

/**
 * What a form field says, narrowed — or `undefined` when it names no tender.
 * ⚠️ **No default** (ADR 0076 §7): a tender the buyer never chose is one the
 * receipt would name for them, so an absent choice stays absent.
 */
export const tenderOf = (value: unknown): Tender | undefined =>
  TENDERS.find(tender => tender === value);

/** The form field one seller's tender travels in. */
export const tenderField = (vendorId: string) => `${TENDER_PREFIX}${vendorId}`;

/**
 * The review step's delivery and contact fields, by form name. Kept flat on
 * the form — one native `Select` names the municipio, and its departamento is
 * the code's first two digits — and nested only when the checkout starts
 * ([ADR 0076](../../../../../../../docs/adr/0076-delivery-destination-buyer-contact-and-the-way-back.md) §2).
 */
export const CONTACT_FIELDS = [
  'name',
  'phone',
  'email',
  'municipio',
  'zona',
  'addressLine',
  'reference',
  // Whom the order's documents are issued to (ADR 0078 §6): consumidor final
  // unless the buyer names a NIT or a CUI.
  'taxIdType',
  'taxId',
  'taxName',
] as const;

export type ContactField = (typeof CONTACT_FIELDS)[number];

/** What the buyer typed, field by field, as text. */
export type ContactValues = Readonly<Partial<Record<ContactField, string>>>;

/**
 * Where the review form stands after a refused submit: what the buyer typed,
 * kept so nothing is lost, and the error code each field answered with. Held
 * in action state only — never in a URL or a cookie, because it is personal.
 *
 * The tenders ride beside the contact: what the buyer chose per seller, and
 * the sellers whose choice was missing (ADR 0076 §7).
 */
export interface CheckoutFormState {
  readonly values: ContactValues;
  readonly errors: Readonly<Partial<Record<ContactField, string>>>;
  /** The tender chosen for each seller, by vendor id, as the form sent it. */
  readonly tenders: Readonly<Record<string, string>>;
  /** The sellers the buyer has still to choose a tender for. */
  readonly tendersMissing: readonly string[];
}

export const EMPTY_CHECKOUT_FORM: CheckoutFormState = {
  values: {},
  errors: {},
  tenders: {},
  tendersMissing: [],
};

/** The prefix a field's name carries on the form, so it cannot collide. */
const PREFIX = 'contact.';

export const contactFieldName = (field: ContactField) => `${PREFIX}${field}`;
