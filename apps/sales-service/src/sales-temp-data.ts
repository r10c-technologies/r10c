/**
 * The demo vendor's channels, in the entity wire shape.
 *
 * Wire shape rather than constructed instances, for the reason every other seed
 * in the fleet is: these insert verbatim and read back through the entifix
 * deserializer, so a mistake in a member name fails a read rather than passing
 * silently through a setter.
 *
 * Two channels rather than one. `storefront` is the channel every sale placed
 * before this domain existed implicitly came through, so seeding it is what
 * makes "which channel was this?" answerable for the marketplace path too —
 * and having a second row is what makes a picker with the wrong filter
 * visibly wrong.
 */
export const salesChannelTempData = [
  {
    id: 'sales-channel-storefront',
    name: 'Marketplace',
    type: 'storefront',
    status: 'active',
  },
  {
    id: 'sales-channel-counter',
    name: 'Mostrador principal',
    type: 'counter',
    status: 'active',
  },
] as const;

/**
 * Each sample store's regular customers, by its vertical, in the wire shape
 * (ADR 0088). The hardware store's contractor buys on account at their own
 * prices — cable below list, screws below the hundred's list price but above
 * the volume tier, so a large order still steps down to the tier. The
 * leather-goods store's workshop has prices and no credit. The phone shop
 * sells to walk-ins. Offering ids are the vendor's own, as the catalog seeds
 * them (`<idPrefix>product-offering-<n>`); the NITs are fictional and
 * checksum-valid.
 */
export const CUSTOMER_TEMP_DATA: Readonly<
  Record<
    string,
    readonly {
      readonly customer: Record<string, unknown>;
      readonly creditLimit?: number;
    }[]
  >
> = {
  'hardware-store': [
    {
      customer: {
        id: 'customer-constructora-sol',
        name: 'Constructora Sol',
        taxIdType: 'nit',
        taxId: '12345679',
        phone: '+50255550200',
        email: 'compras@constructora-sol.test',
        status: 'active',
        // Thirty days to pay, then 1.5 % a month on what is overdue, and a
        // reminder a week while it is (ADR 0091).
        paymentTermDays: 30,
        interestRatePerMonth: 150,
        dunning: true,
        prices: [
          // Cable THHN #12: Q5.20 the metre where the list says Q5.99.
          { offeringId: 'product-offering-1', amount: 520 },
          // Wood screws: Q7.50 the hundred, list Q8.00, tiers Q7 and Q6.
          { offeringId: 'product-offering-4', amount: 750 },
        ],
      },
      creditLimit: 500_000,
    },
  ],
  'shoemaking-supplies-store': [
    {
      customer: {
        id: 'customer-taller-luna',
        name: 'Taller de Calzado Luna',
        taxIdType: 'cf',
        status: 'active',
        prices: [
          // Black faux leather: Q40 the yard where the list says Q45.
          { offeringId: 'sh-product-offering-1', amount: 4000 },
        ],
      },
    },
  ],
};
