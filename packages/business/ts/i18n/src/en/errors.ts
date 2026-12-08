type EsErrors = typeof import('../es/errors').errors;

export const errors: EsErrors = {
  unauthenticated: 'Your session is not valid. Sign in again.',
  forbidden: 'You do not have permission to do this.',
  forbiddenAction: 'Who can grant me access?',
  sessionExpired: 'Your session has expired.',
  sessionUnresolved: 'The session could not be resolved.',
  invalidCredentials: 'Invalid credentials.',
  invalidState: 'That sign-in link has expired. Try again.',
  accountInactive: 'Your account is suspended.',
  providerUnavailable: 'We could not reach the identity provider.',
  upstreamUnavailable:
    'That service is not answering right now. Try again in a moment.',
  signInFailed: 'Sign-in could not be completed.',
  noActiveOrganization: 'Select an organization to continue.',
  noActiveOrganizationAction: 'Choose organization',
  notAMember: 'You are not a member of that organization.',
  invalidRequest: 'The request is not valid.',
  paymentDeclined: 'The payment could not be processed. Try another method.',
  refundDeclined: 'The refund could not be processed. Contact support.',
  noCapturedPayment:
    'No payment was taken for this order, so nothing can be sent back.',
  // A vendor asking to cancel a basket that also names somebody else. Partial
  // cancellation of a multi-vendor order is out of scope by decision rather than
  // by omission — the money was taken once, for the whole basket, on one capture
  // (ADR 0058 §1) — so the message says who can do it instead of implying a
  // retry would work.
  orderNotTransitionable:
    'This order cannot make that move from where it stands.',
  orderNotCancellable:
    'This order can no longer be cancelled. It may already be on its way, or a cancellation may be in progress.',
  categoryParentMissing: 'The parent category does not exist.',
  categoryParentRetired:
    'The parent category is retired. Restore it first, or choose another parent.',
  categoryCycle:
    'A category cannot sit under itself or under one of its own subcategories.',
  categoryTooDeep: 'Categories can be at most five levels deep.',
  categoryHasChildren:
    'This category still has active subcategories. Retire or move them first.',
  mediaNotHttps: 'Every image URL must be a full https:// address.',
  mediaAltMissing: 'Every image needs a description.',
  deviceModelUniversalNotAlone:
    '"Universal" already covers every model and cannot be combined with another.',
  paymentPending:
    'Your payment is still being confirmed. Try again in a moment.',
  // Every refusal of the buyer's own cancel capability answers with this one
  // code. The three-way distinction order-service draws — no capability, a bad
  // one, a closed window — is for the log: telling an unauthenticated caller
  // which of the three they hit is telling them how to get closer.
  cancelNotAuthorized:
    'This order cannot be cancelled from here. The cancellation window may have closed.',
  invalidBody: 'The request body is not valid.',
  receiptClosed:
    'This receipt can no longer be opened: its time to be read has passed.',
  selectionTooLarge:
    'That selection is too large to act on at once. Narrow the filter or select fewer rows, and try again.',
  invalidQuery: 'The query is not valid.',
  rateLimited: 'Too many attempts in a row. Wait a minute and try again.',
  notFound: 'The record was not found.',
  alreadyRetired: 'It was already retired.',
  // The one genuinely illegal move in an offering's lifecycle: taking down
  // something that was never published. Refused in the domain, not the route.
  illegalOfferingTransition: 'The offering cannot move to that state.',
  // The published record carries an amount and a currency, so there is nothing
  // to project without one. Refused at the verb, where the vendor can fix it.
  offeringHasNoPrice: 'Add a price before publishing this offering.',
  offeringHasNoSpecification:
    'This offering points at a specification that no longer exists.',
  // ADR 0079 §1–§2: a product version is frozen once released.
  specificationNotActive:
    'This offering uses a product version that is not active. Release the product, or point the offering at its active version.',
  specificationNotTransitionable:
    'This product version cannot make that change from where it stands.',
  specificationBeingRevised:
    'This product already has a version in design. Finish or delete it first.',
  specificationStillPinned:
    'A published offering still sells this product version. Move or unpublish it first.',
  specificationChanged:
    'Someone else changed this product first. Reload it and try again.',
  // Two changes raced on one offering and the other landed first; the vendor
  // reloads and acts on what is there now (#371).
  priceChanged:
    'Someone else changed this price while you were editing it. Reload it and try again.',
  offeringChanged:
    'This offering changed while you were working. Reload it and try again.',
  // A movement's quantity is signed, so a well-formed document can still
  // contradict its reason: a receipt of -50 says goods arrived and took stock
  // away. Refused in the domain.
  inconsistentMovement: 'The quantity does not match the movement reason.',
  // What is left to promise is `onHand - reserved`, and a hold is taken by an
  // atomic write conditioned on it. Zero documents matched *is* the out-of-stock
  // answer, not a system error.
  insufficientStock: 'There is not enough stock to reserve.',
  // ADR 0082 §4: stock is counted in the unit of its first movement.
  unitMismatch:
    'This product is stocked in another unit. Use the same unit, or create another offering to sell it in this one.',
  flowNotStarted:
    'This could not be started. Check what was asked and try again.',
  invalidTaxId: 'That NIT or CUI is not valid. Check the digits.',
  missingName: 'Write the name the invoice is issued to.',
  invalidTaxIdType: 'Choose whom to invoice.',
  offeringNotListed: 'That offering is not on the storefront.',
  offeringAlreadyHeld: 'That offering is already held.',
  holdNotInForce: 'That hold is no longer in force.',
  offeringHeld: 'One of the products is no longer for sale.',
  vendorSuspended:
    'One of the sellers in your cart is not selling right now. Remove it to continue.',
  slugTaken: 'Another shop already uses that identifier. Choose another.',
  invalidOnboarding:
    'Check the details: the name, identifier, modules, email or reason are not valid.',
  unknownModule: 'That module does not exist on the platform.',
  organizationNotTransitionable:
    'The shop is not in a state that allows that change. Reload to see where it stands.',
  inviteeHoldsAnotherRole:
    'That email belongs to an account with another role. Change its role under Users before inviting it.',
  invalidCrossing:
    'Check the access: the shop, the reason and the minutes are required.',
  crossingAlreadyOpen:
    'An access is already open from this session. Reload the page.',
  crossingTooLong:
    'An access to a shop lasts at most as long as the platform allows.',
  crossingShopClosed:
    'That shop is suspended or archived: it cannot be entered.',
  crossingNotFromOperator:
    'Only the platform team, from its own session, may enter a shop.',
  notCrossing: 'This session is not inside a shop.',
  leaveCrossingFirst: 'Leave the shop you are acting in first.',
  organizationSuspended:
    'Every shop on your account is suspended. Contact the platform team.',
  invalidFiscalIdentity:
    'Check the fiscal details: the NIT, legal name, regime or establishment is not valid.',
  channelNotAtCounter:
    'The online store channel takes its buyers’ own checkouts, not counter sales.',
  channelInactive: 'That sales channel is retired.',
  notYours: 'That offering belongs to another vendor.',
  identifierRequired: 'An account needs at least one identifier.',
  emailRequired: 'An email identifier is required.',
  roleNotAllowed: 'You are not allowed to assign that role.',
  userNotFound: 'The user was not found.',
  identifierInUse: 'Another account already uses that email or username.',
  userNotAllowed: 'You are not allowed to modify that user.',
  selfRoleChange: 'You cannot change your own role or status.',
  nothingToUpdate: 'There is nothing to update.',
  invalidRole: 'Check the role: it needs a name, and each permission must be well formed.',
  roleGrantsUngrantable:
    'The role includes permissions a shop role cannot give, or from modules the shop does not have.',
  roleGrantsAboveActor: 'You cannot give a role permissions you do not hold.',
  roleInUse:
    'Someone on the team holds this role. Take it from them before deleting it.',
  unknownRole: 'Unknown role.',
  unknownStatus: 'Unknown status.',
  configUnavailable: 'The configuration could not be loaded.',
  secretRequiresValue: 'To stop marking a value as secret, enter a new one.',
  network: 'Network error. Check that the service is reachable.',
  timeout: 'The service took too long to respond.',
  unexpected: 'Something went wrong.',
  // The failures entifix and the fleet register (ADR 0064): a code is the
  // failure's own, permanent, and the gate reads the registry for it.
  mixedCurrencies: 'One vendor’s amounts are in more than one currency.',
  payoutNotPending:
    'That payout is no longer owed: its transfer was already recorded, or it is a debt netted out of the next run.',
  unavailable: 'A service is unavailable right now. Try again in a moment.',
  invalid: 'Some of the data is not valid. Check the form.',
  invalidEnvelope: 'The request body is not valid.',
  invalidRecords: 'Some records are not valid.',
  duplicateKey: 'A record with that value already exists.',
  staleRevision:
    'This record changed since you opened it. Review the current version before saving again.',
  unavailableInState:
    'This record no longer takes that change from where it stands. Reload to see where it is.',
  declined: 'The request was declined.',
  contention: 'Another operation got there first. Try again.',
  overloaded: 'The service is overloaded. Try again in a moment.',
  protocol: 'A service answered something that could not be read.',
  internal: 'Something failed on our side. It has been logged.',
  idempotencyKeyMissing: 'The request is missing its idempotency key.',
  idempotencyKeyReused:
    'That idempotency key was already used for another request.',
  idempotencyKeyInFlight: 'That request is still being processed.',
  flowNotComposable: 'That operation cannot be put together for this request.',
  breakerOpen: 'That service is not answering right now. Try again shortly.',
  bulkheadFull: 'That service is busy right now. Try again shortly.',
  notReady: 'That service is starting up. Try again shortly.',
  flowRequirementsUnmet: 'Your organization is not set up for that operation.',
  variantUnavailable: 'That operation is not available to you.',
  flowNotFound: 'That operation could not be found.',
  flowSignalRejected: 'That operation is not waiting for this step.',
  invalidToken: 'Your session is not valid. Sign in again.',
  expiredToken: 'Your session has expired. Sign in again.',
  shippingOrderNotTransitionable:
    'This shipment does not allow that move in its current status. One awaiting dispatch allows “Dispatch”; one dispatched, “Record delivery” or “Record refusal”; one refused, “Record return”.',
  refundExceedsCapture: 'That is more than is left to refund on this order.',
  codOverLimit:
    'This order is over the cash-on-delivery limit. Pay this seller by card instead.',
  codNotEntitled: 'This seller does not accept cash on delivery.',
  vendorDoesNotShip:
    'This seller does not ship yet, so it cannot be bought from in the store. Remove its products from the cart.',
  vendorDoesNotTakeLinks:
    'This seller does not take payment links. Choose another way to pay them.',
  orderNotAwaitingPayment:
    'This order is no longer waiting for its payment: it was confirmed, it expired or the buyer withdrew it. If the buyer paid an expired order, give the money back through your payment provider — r10c never held it.',
  evidenceTypeRefused:
    'A receipt has to be a photo (JPEG, PNG or WebP) or a PDF.',
  evidenceTooLarge: 'The receipt is too large: upload one of 5 MB or less.',
  evidenceLimitReached:
    'This order already holds every receipt it takes. Write to the seller if something is missing.',
  payloadTooLarge: 'The file is larger than can be uploaded here.',
  unsupportedMediaType: 'This kind of file cannot be uploaded here.',
  invalidPaymentDetails:
    'Check the payment details: a link is an https address from the provider you chose, and an authorization number is not empty.',
  pickupAddressGone:
    'This order no longer has a delivery address to collect the return from. Take it in at the store.',
  guideMissing:
    "Record the parcel's tracking number before dispatching it: the buyer follows the parcel by it.",
  invalidGuide:
    'Check the tracking details: the tracking number cannot be empty or longer than 64 characters, pick a courier from the list and, if you paste a tracking link, make it an https address.',
  contactNameRequired: 'Enter your name.',
  phoneNotGuatemalan:
    'Enter a Guatemalan phone number of eight digits, for example 5555-1234.',
  emailNotValid: 'Enter a valid email, for example name@example.com.',
  departamentoUnknown: 'Choose a departamento.',
  municipioOutsideDepartamento: 'Choose a municipio from the list.',
  zonaOutOfRange: 'The zona is a number from 1 to 25.',
  addressLineRequired: 'Enter the address: neighbourhood, street and number.',
  quantityUnreadable: 'Enter the quantity as a number, for example 2 or 3.5.',
  quantityBelowMinimum: 'That is less than the minimum this product sells.',
  quantityOffStep:
    'This product is not sold in that exact quantity. Choose one of the quantities it sells.',
  quantityAboveMaximum: 'That is more than one line of an order can hold.',
  lineBelowOneMinorUnit:
    'That quantity costs less than one cent. Ask for a larger quantity.',
  saleRuleInvalid:
    'The step and the minimum must be whole numbers of the unit, and the minimum a multiple of the step.',
  pricePerInvalid: 'A price is for 1, 100 or 1000 units.',
  priceTiersInvalid:
    'Each volume price starts at a quantity the product sells, above its minimum and above the one before, and costs less than the price before it. A price holds at most five.',
  stockSourceInvalid:
    "A presentation is sold by the unit and takes a whole number of its base's units. Its base is another offering of yours that is not itself a presentation, and a presentation is never another one's base. A kit neither draws on a base nor is one.",
  characteristicsInvalid:
    'Each characteristic has a camelCase code with no spaces (for example "overallLength"), a short name and a type. A list of choices has at least one, none repeated; only a free-form number takes a unit. A specification declares up to twenty.',
  characteristicValuesInvalid:
    'This value does not fit the characteristic: a number is written in digits, a yes/no is ticked, and a list takes only its choices. The characteristics are those of the specification version the offering uses.',
  characteristicsIncomplete:
    'A required characteristic of this offering has no value. Fill it in under "State characteristics" and publish again.',
  dictionaryTermInvalid:
    'A term has a camelCase code with no spaces. A list of choices has at least one, none repeated; other types take no choices, and only a number takes a unit.',
  variantInvalid:
    "A variant picks up to three attributes —colour, size, finish or capacity— with a short value each. Every variant of a product uses the same attributes and none repeats another one's combination; a presentation or a kit cannot be a variant.",
  skuInvalid: 'A SKU is 1 to 40 letters, digits or . _ / -, with no spaces.',
  suggestionsInvalid:
    'Suggest up to four of your other products, each once. A product cannot suggest itself.',
  kitInvalid:
    'A kit is sold by the unit and holds between one and ten of your other products, each sold by the unit, in whole numbers. A kit is not a variant, a presentation or part of another kit, and every product in it has to be on sale.',
  saleUnitFixed:
    'This offering was already published, so its unit cannot change. Create another offering to sell it in another unit.',
  importTooLarge:
    'This sheet has more rows than one import takes. Split it into several smaller sheets.',
  importColumnUnknown:
    'The sheet has a column we do not know. Use the headers from the template.',
  importColumnMissing:
    'The sheet is missing a required column: every product needs at least its name and its price.',
  importCellInvalid:
    'This cell could not be read. Check that it follows the template’s format.',
  importReferenceUnresolved:
    'This name matches nothing in the catalog. Check its spelling, or create it first.',
  importDuplicate:
    "A product with this name already exists, in your catalog or on an earlier row of the sheet, or an earlier row already uses this SKU. A row with no SKU, or a new one, creates a product; a row with an existing product's SKU updates it.",
  importSpecificationChanged:
    "This row changes the product's description, brand, category, fit or picture, which is changed by revising the product, not from the sheet. Leave that cell empty or as it is to update the price and the way it is sold.",
  importEmpty: 'The sheet has no products under its headers.',
  customerImportColumnUnknown:
    'The sheet has a column we do not know. Use the customer template’s headers.',
  customerImportColumnMissing:
    'The sheet is missing the name column: every customer needs at least a name.',
  customerImportCellInvalid:
    'This cell could not be read. Check it follows the customer template’s format.',
  customerImportDuplicate:
    'A customer with this name or this NIT already exists, in your list or in an earlier row of the sheet. A row with the NIT of a customer you have updates them; without a NIT, it creates a new one.',
  customerImportEmpty: 'The sheet has no customers under its headers.',
  customerImportTooLarge:
    'This sheet has more customers than one import takes. Split it into several smaller sheets.',
  customerOpeningAfterMovements:
    'This account already has movements, so an opening balance cannot be loaded onto it. Record what they owe as a sale on account, or settle it with a payment.',
  creditLimitExceeded:
    'This sale passes the customer’s credit limit. Take part of it another way, or record a payment first.',
  orderNotRatable:
    'This order has not reached you yet: you can rate it once you receive it.',
  ratingLineUnknown: 'The order does not include that product.',
  orderNotReturnable:
    'This order takes no returns: it was not handed over yet, or it was already returned in full.',
  returnWindowClosed:
    'The return window has passed: goods are taken back within the days the store sets.',
  returnInvalid:
    'The return is not valid: pick at least one line, each once, no more than is left to return, and worth something.',
  returnRequestOpen:
    'You already asked to return this order. Wait for the seller to answer, or withdraw the request.',
  adjustmentPending:
    'The buyer has not answered this order’s adjustment yet. Confirm the payment once they accept or reject it.',
  adjustmentClosed:
    'This order already has an adjustment running or applied, and takes no other.',
  noAdjustmentProposed:
    'This order has no adjustment to answer: you answered it already, or the seller changed it.',
  lineNotAdjustable:
    'That line is not measured in store: a presentation or a kit is not adjusted.',
  adjustmentOutOfRange:
    'The measured quantity is too far from what was ordered. Adjust it within the allowed margin.',
  reservationNotHeld:
    'The goods set aside for this order are no longer held, so the adjustment was not applied.',
  returnRequestDecided:
    'This request was already decided or withdrawn. Open it again to see where it stands.',
  returnStale:
    'Another return changed this order while you recorded yours. Open it again and return what is left.',
  interestWaiverExceedsInterest:
    'That is more than the interest charged. Waive at most the interest still open.',
  creditRefundExceedsCredit:
    'That is more than the customer holds in credit. Refund at most their credit.',
  customerRetired:
    'That customer is retired and buys nothing more on their name.',
  customerRequired:
    'A sale on account needs a customer. Pick one before charging.',
  accountCurrencyMismatch:
    'The customer’s account is kept in another currency.',
  customerEmailMissing:
    'This customer has no email. Add one to their record to mail them their statement.',
  buyerInviteInvalid:
    'The invitation is no longer valid. Ask the seller to send you a new one.',
  buyerAlreadyLinked:
    'Your account is already linked to a customer of this seller.',
  buyerNotLinked:
    'You have no credit account with this seller. Ask them for an invitation.',
  buyerPartyMissing: 'Sign in at the store to link your account.',
  customerPriceCustomerUnknown:
    'You have no customer with that NIT or CUI. Add them before setting their prices.',
  customerPriceNotListed:
    'That customer has no price of their own for that product: there is nothing to take off.',
  customerPricesInvalid:
    'The price list cannot be saved: a product repeats, is not published or is not yours, or the list is too long.',
};
