import {
  type EntityApiContext,
  EntityRepositoryFactoryTag,
  OrganizationIdTag,
  RequestPrincipalTag,
} from '@entifix/business';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import {
  BuyerLinksTag,
  Customer,
  CustomerLedgerTag,
  InviteValidityHoursTag,
  type StatementMail,
  StatementMailerTag,
  StorefrontOriginTag,
  VendorNamesTag,
} from '@r10c/business-ts-sales-management';
import {
  makeInMemoryBuyerLinks,
  makeInMemoryCustomerLedger,
  receivablesDialsLayer,
} from '@r10c/business-ts-sales-management/testing';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  buyerLinkEndpoints,
  customerAccountEndpoints,
  customerApi,
} from './sales-api.js';

const context: EntityApiContext = {
  organizationId: 'org-1',
  links: { record: () => [], collection: () => [] },
};

const useCase = (key: string) =>
  customerApi.options.useCases.find(
    candidate => candidate.useCase.key === key,
  ) as (typeof customerApi.options.useCases)[number];
const invite = useCase('invite-buyer');
const unlinkCustomer = useCase('unlink-buyer');
const [list, statement, redeem, unlink, terms] = buyerLinkEndpoints;
const charge = customerAccountEndpoints[1];

const world = (
  principal: {
    partyId?: string;
    roles?: readonly string[];
    organizationId?: string;
  } = { partyId: 'party-ana' },
  vendorName: string | null = 'Ferretería Sol',
) => {
  const mailed: StatementMail[] = [];
  const ledger = makeInMemoryCustomerLedger();
  const links = makeInMemoryBuyerLinks();
  const customer = (id: string, email?: string, status = 'active') =>
    Object.assign(new Customer(`Cliente ${id}`), {
      id,
      status,
      revision: 1,
      ...(email === undefined ? {} : { email }),
      prices: [{ offeringId: 'o-1', amount: 400 }],
    });
  const layer = Layer.mergeAll(
    Layer.succeed(EntityRepositoryFactoryTag, {
      for: () =>
        Effect.succeed(
          makeInMemoryEntityRepository([
            customer('k-1', 'ana@example.com'),
            customer('k-2'),
            customer('k-3', 'old@example.com', 'retired'),
          ]),
        ),
    }),
    Layer.succeed(CustomerLedgerTag, ledger),
    Layer.succeed(BuyerLinksTag, links),
    Layer.succeed(InviteValidityHoursTag, 72),
    Layer.succeed(StorefrontOriginTag, 'https://shop.test'),
    receivablesDialsLayer(),
    Layer.succeed(OrganizationIdTag, 'org-1'),
    Layer.succeed(RequestPrincipalTag, {
      roles: ['buyer'],
      ...principal,
    } as never),
    Layer.succeed(VendorNamesTag, {
      nameOf: () => Effect.succeed(vendorName ?? undefined),
    }),
    Layer.succeed(StatementMailerTag, {
      send: mail => Effect.sync(() => void mailed.push(mail)),
    }),
  );
  // Each handler needs a different slice of the world; the layer holds all
  // of it, so the requirement is checked by running, not by the signature.
  const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
    Effect.runPromise(
      Effect.result(
        (effect as Effect.Effect<A, E>).pipe(Effect.provide(layer)),
      ) as unknown as Effect.Effect<
        { _tag: 'Success'; success: A } | { _tag: 'Failure'; failure: E }
      >,
    );
  const tokenOf = (mail: StatementMail | undefined) =>
    new URL(
      /https:\S+/.exec(mail?.text ?? '')?.[0] ?? 'https://x',
    ).searchParams.get('t') ?? '';
  return { run, mailed, ledger, tokenOf };
};

const failureTag = (answer: { _tag: string; failure?: unknown }) =>
  answer._tag === 'Failure'
    ? (answer.failure as { _tag: string })._tag
    : 'Success';

describe('linking a storefront buyer to a vendor’s customer (ADR 0093 §3)', () => {
  it('mails an invitation to the address on file, which the buyer redeems', async () => {
    const { run, mailed, tokenOf } = world();

    expect(
      (
        await run(
          invite.handler({ params: { id: 'k-1' }, payload: {} }, context),
        )
      )._tag,
    ).toBe('Success');
    expect(mailed[0]).toMatchObject({
      to: 'ana@example.com',
      subject: 'Ferretería Sol te invita a comprar con tu cuenta',
    });
    expect(mailed[0]?.text).toContain(
      'https://shop.test/es/account/link?v=org-1&t=',
    );

    const redeemed = await run(
      redeem.handler({
        payload: { vendorId: 'org-1', token: tokenOf(mailed[0]) },
      } as never),
    );
    expect(redeemed).toMatchObject({ success: { vendorId: 'org-1' } });

    const listed = await run(list.handler({} as never));
    expect(listed).toMatchObject({
      success: {
        links: [
          {
            vendorId: 'org-1',
            vendorName: 'Ferretería Sol',
            balance: 0,
            available: 0,
            currency: '',
          },
        ],
      },
    });
  });

  it('refuses an invitation to a customer with no email, or retired, or nobody', async () => {
    const { run } = world();
    for (const [id, refusal] of [
      ['k-2', 'CustomerEmailMissing'],
      ['k-3', 'CustomerRetired'],
      ['k-9', 'NotFound'],
    ] as const)
      expect(
        failureTag(
          await run(
            invite.handler(
              { params: { id }, payload: { language: 'en' } },
              context,
            ),
          ),
        ),
      ).toBe(refusal);
  });

  it('writes the invitation in English when asked', async () => {
    const { run, mailed } = world();
    await run(
      invite.handler(
        { params: { id: 'k-1' }, payload: { language: 'en' } },
        context,
      ),
    );
    expect(mailed[0]?.subject).toBe(
      'Ferretería Sol invites you to buy on your account',
    );
    expect(mailed[0]?.text).toContain('https://shop.test/en/account/link');
    expect(mailed[0]?.html).toContain(
      '<a href="https://shop.test/en/account/link',
    );
  });

  it('reads the buyer’s terms for the coordinator, and their statement for them', async () => {
    const { run, mailed, ledger, tokenOf } = world();
    await run(invite.handler({ params: { id: 'k-1' }, payload: {} }, context));
    await run(
      redeem.handler({
        payload: { vendorId: 'org-1', token: tokenOf(mailed[0]) },
      } as never),
    );
    await Effect.runPromise(ledger.setLimit('org-1', 'k-1', 5_000, 'GTQ'));

    expect(
      await run(terms.handler({ payload: { partyId: 'party-ana' } } as never)),
    ).toMatchObject({
      success: {
        customerId: 'k-1',
        name: 'Cliente k-1',
        prices: [{ offeringId: 'o-1', amount: 400 }],
        available: 5_000,
        currency: 'GTQ',
      },
    });
    expect(
      await run(statement.handler({ params: { id: 'org-1' } } as never)),
    ).toMatchObject({ success: { customerId: 'k-1', creditLimit: 5_000 } });
    expect(
      failureTag(
        await run(
          terms.handler({ payload: { partyId: 'party-bob' } } as never),
        ),
      ),
    ).toBe('BuyerNotLinked');
  });

  it('charges a storefront sale only while the buyer is still that customer', async () => {
    const { run, mailed, ledger, tokenOf } = world();
    await run(invite.handler({ params: { id: 'k-1' }, payload: {} }, context));
    await run(
      redeem.handler({
        payload: { vendorId: 'org-1', token: tokenOf(mailed[0]) },
      } as never),
    );
    await Effect.runPromise(ledger.setLimit('org-1', 'k-1', 5_000, 'GTQ'));
    const chargeFor = (partyId: string, orderId: string) =>
      run(
        charge.handler({
          payload: {
            customerId: 'k-1',
            orderId,
            amount: 100,
            currency: 'GTQ',
            partyId,
            orderNumber: 'N-1',
          },
        } as never),
      );

    expect((await chargeFor('party-ana', 'o-1'))._tag).toBe('Success');
    expect(failureTag(await chargeFor('party-bob', 'o-2'))).toBe(
      'BuyerNotLinked',
    );

    // The vendor ends the link; what is owed stays owed.
    await run(
      unlinkCustomer.handler({ params: { id: 'k-1' }, payload: {} }, context),
    );
    expect(failureTag(await chargeFor('party-ana', 'o-3'))).toBe(
      'BuyerNotLinked',
    );
    expect(
      (await Effect.runPromise(ledger.account('org-1', 'k-1')))?.balance,
    ).toBe(100);
    expect(
      failureTag(
        await run(
          unlinkCustomer.handler(
            { params: { id: 'k-9' }, payload: {} },
            context,
          ),
        ),
      ),
    ).toBe('NotFound');
  });

  it('lets the buyer end their own link, once', async () => {
    const { run, mailed, tokenOf } = world();
    await run(invite.handler({ params: { id: 'k-1' }, payload: {} }, context));
    await run(
      redeem.handler({
        payload: { vendorId: 'org-1', token: tokenOf(mailed[0]) },
      } as never),
    );

    expect(
      await run(unlink.handler({ params: { id: 'org-1' } } as never)),
    ).toMatchObject({
      success: { vendorId: 'org-1', unlinked: true },
    });
    expect(
      await run(unlink.handler({ params: { id: 'org-1' } } as never)),
    ).toMatchObject({
      success: { unlinked: false },
    });
    expect(await run(list.handler({} as never))).toMatchObject({
      success: { links: [] },
    });
    expect(
      failureTag(
        await run(statement.handler({ params: { id: 'org-1' } } as never)),
      ),
    ).toBe('BuyerNotLinked');
  });

  it('names no vendor and no currency where neither is known yet', async () => {
    const { run, mailed, tokenOf } = world({ partyId: 'party-ana' }, null);
    await run(invite.handler({ params: { id: 'k-1' } }, context));
    expect(mailed[0]?.subject).toBe('Te invitan a comprar con tu cuenta');
    await run(
      redeem.handler({
        payload: { vendorId: 'org-1', token: tokenOf(mailed[0]) },
      } as never),
    );

    const listed = await run(list.handler({} as never));
    expect(
      listed._tag === 'Success' && listed.success.links[0],
    ).not.toHaveProperty('vendorName');
    const read = await run(
      terms.handler({ payload: { partyId: 'party-ana' } } as never),
    );
    expect(read).toMatchObject({ success: { available: 0 } });
    expect(read._tag === 'Success' && read.success).not.toHaveProperty(
      'currency',
    );
  });

  it('refuses every buyer route to a session with no party, or an office one', async () => {
    for (const principal of [
      {},
      // A cashier: a party, an organization, and wildcards over these grants.
      { partyId: 'party-ana', roles: ['admin'], organizationId: 'org-1' },
    ]) {
      const { run } = world(principal);
      for (const answer of [
        await run(list.handler({} as never)),
        await run(statement.handler({ params: { id: 'org-1' } } as never)),
        await run(
          redeem.handler({
            payload: { vendorId: 'org-1', token: 't' },
          } as never),
        ),
        await run(unlink.handler({ params: { id: 'org-1' } } as never)),
      ])
        expect(failureTag(answer)).toBe('BuyerPartyMissing');
    }
  });
});
