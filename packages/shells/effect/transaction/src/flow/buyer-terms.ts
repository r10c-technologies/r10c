import { TokenServiceTag } from '@entifix/business';
import {
  Failure,
  type Overloaded,
  Unauthenticated,
  UpstreamUnavailable,
} from '@entifix/core';
import { On, RetryBudgetTag } from '@entifix/transactions';
import { isBuyerSession } from '@r10c/business-ts-authz-grants';
import { BuyerNotLinked } from '@r10c/business-ts-flow-contracts';
import { Context, Effect, Layer } from 'effect';

type Body = Readonly<Record<string, unknown>>;

/** A linked buyer's terms at one vendor, as the vendor's store answered them. */
export interface BuyerTermsRead {
  readonly customerId: string;
  readonly name: string;
  readonly prices: ReadonlyArray<{
    readonly offeringId: string;
    readonly amount: number;
  }>;
}

/**
 * What the coordinator reads before a storefront sale on account
 * ([ADR 0093](../../../../../../docs/adr/0093-a-buyer-signs-in-at-the-storefront-and-buys-on-a-vendors-account.md) §4):
 * the vendor's customer the verified buyer is linked to, and that customer's
 * own prices. `undefined` when there is no link — a refusal the coordinator
 * names, never a failure to read.
 */
export interface BuyerTerms {
  readonly termsOf: (
    vendorId: string,
    partyId: string,
  ) => Effect.Effect<
    BuyerTermsRead | undefined,
    UpstreamUnavailable | Overloaded
  >;
}

export class BuyerTermsTag extends Context.Service<BuyerTermsTag, BuyerTerms>()(
  'BuyerTermsTag',
) {}

/**
 * {@link BuyerTermsTag} over sales-service's terms crossing, on the token the
 * coordinator already holds for that participant. A `403` is "not linked";
 * anything else that is not an answer is `UpstreamUnavailable`, retried under
 * the process's budget because the read is safe to repeat.
 */
export const httpBuyerTermsLayer = (sales: {
  readonly baseUrl: string;
  readonly crossingToken: string;
}) =>
  Layer.effect(
    BuyerTermsTag,
    Effect.gen(function* () {
      const budget = yield* RetryBudgetTag;
      const unavailable = new UpstreamUnavailable({
        upstream: 'sales-service',
      });
      return {
        termsOf: (vendorId, partyId) =>
          Effect.tryPromise({
            try: () =>
              fetch(`${sales.baseUrl}/api/customer-account/terms`, {
                method: 'POST',
                headers: {
                  'content-type': 'application/json',
                  'x-crossing-token': sales.crossingToken,
                  'x-organization-id': vendorId,
                },
                body: JSON.stringify({ partyId }),
              }),
            catch: () => unavailable,
          }).pipe(
            Effect.flatMap(response =>
              response.status === 403
                ? Effect.succeed(undefined)
                : response.ok
                  ? Effect.tryPromise({
                      try: () =>
                        response.json() as Promise<BuyerTermsRead | null>,
                      catch: () => unavailable,
                    }).pipe(Effect.map(body => body ?? undefined))
                  : Effect.fail(unavailable),
            ),
            On(Failure.isCategory('unavailable')).retry({
              key: { dependency: 'sales-service' },
              idempotent: true,
            }),
            Effect.provideService(RetryBudgetTag, budget),
          ),
      };
    }),
  );

const recordOf = (value: unknown): Body | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Body)
    : undefined;

/**
 * A line at the customer's own price where it is lower than what the
 * storefront charged — the same rule `customerPriceOf` applies at the till,
 * since the storefront's amount is already the published or volume price
 * (ADR 0088 §2). Its total is the coordinator's to state after this.
 */
export const customerPricedLine = (
  line: Body,
  prices: BuyerTermsRead['prices'],
): Body => {
  const own = prices.find(row => row.offeringId === line['offeringId']);
  return own !== undefined &&
    typeof line['amount'] === 'number' &&
    own.amount < line['amount']
    ? // The volume tier no longer priced it, so it says nothing of the line.
      (({ tierFrom: _tier, ...rest }) => ({
        ...rest,
        amount: own.amount,
        priceSource: 'customer',
      }))(line)
    : line;
};

/**
 * The storefront checkout as the coordinator verified its buyer (ADR 0093
 * §4): `buyerId` is the verified token's party, never the caller's; a part on
 * account names the customer that party is linked to and is priced at their
 * own prices; and the token itself is dropped, so the journal never holds a
 * credential. A counter sale passes through untouched — sales-service read
 * its customer from the vendor's own store.
 */
export const verifiedBuyerCheckout = (input: Body) =>
  Effect.gen(function* () {
    // A start whose parts are not parts is the decoding's to refuse.
    if (
      recordOf(input['channel'])?.['type'] !== 'storefront' ||
      !Array.isArray(input['vendors'])
    )
      return input;
    const {
      buyerToken,
      buyerId: _stated,
      ...rest
    } = input as Body & { readonly buyerToken?: unknown };
    // Only a storefront session names a buyer: an office session forwarded
    // here is refused like a forged one, never trusted as a customer.
    const claims =
      typeof buyerToken === 'string' && buyerToken !== ''
        ? yield* (yield* TokenServiceTag)
            .verify(buyerToken)
            .pipe(Effect.mapError(() => new Unauthenticated()))
        : undefined;
    if (
      claims !== undefined &&
      (claims.partyId === undefined ||
        !isBuyerSession({
          roles: claims.roles,
          organizationId: claims.activeOrganizationId,
        }))
    )
      return yield* new Unauthenticated();
    const partyId = claims?.partyId;
    const terms = yield* BuyerTermsTag;
    const vendors: unknown[] = [];
    for (const stated of rest['vendors'] as unknown[]) {
      const part = recordOf(stated);
      // A part that is not a part is the decoding's to refuse.
      if (part === undefined) {
        vendors.push(stated);
        continue;
      }
      const { customer: _named, ...unnamed } = part;
      if (part['paymentMethod'] !== 'account') {
        vendors.push(unnamed);
        continue;
      }
      const vendorId = String(part['vendorId']);
      const found =
        partyId === undefined
          ? undefined
          : yield* terms.termsOf(vendorId, partyId);
      if (found === undefined) return yield* new BuyerNotLinked({ vendorId });
      vendors.push({
        ...unnamed,
        customer: { id: found.customerId, name: found.name },
        // Lines that are not lines are the decoding's to refuse.
        ...(Array.isArray(part['lines'])
          ? {
              lines: (part['lines'] as unknown[]).map(line => {
                const given = recordOf(line);
                return given === undefined
                  ? line
                  : customerPricedLine(given, found.prices);
              }),
            }
          : {}),
      });
    }
    return {
      ...rest,
      ...(partyId === undefined ? {} : { buyerId: partyId }),
      vendors,
    } as Body;
  });
