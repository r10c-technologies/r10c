import {
  CUSTOMER_IMPORT_COLUMNS,
  CUSTOMER_IMPORT_HEADERS,
  readCustomerSheet,
  toCustomerRows,
} from '@r10c/business-ts-sales-management';
import {
  DEMO_BUYER,
  demoKey,
  demoNonce,
  SAMPLE_SHEETS,
  sampleCustomerCells,
  type SeededVendor,
} from '@r10c/utils-ts-fleet';

import {
  capability,
  closeMongo,
  type Contact,
  deliver,
  eventually,
  FLEET,
  HARDWARE,
  mongo,
  offeringIdOf,
  ordersOf,
  PHONE,
  present,
  type Segment,
  settled,
  SHOEMAKING,
  startCheckout,
  tokenFor,
  vendorBearer,
} from '../support/lab';
import { MAILBOX, mailsFor, mailText } from '../support/mail';

/**
 * The demo, staged (ADR 0095): every moment the demo script shows, put on a
 * fresh lab through the fleet's own flows and verbs — never written into a
 * store — so what a presenter clicks is exactly what a merchant's day leaves
 * behind.
 *
 * ⚠️ **Run twice, staged once.** Every flow starts under a key named for its
 * moment, and the engine answers a key it has seen with the flow it first
 * started (ADR 0066); every receipt's capability comes from a nonce named the
 * same way; every move is taken only from the state before it. So a second
 * `pnpm run demo:stage` finds each moment there and changes nothing.
 *
 * Not a test of the fleet — the live pass is that — but written as one, so
 * each moment that could not be staged fails by name.
 */
afterAll(closeMongo);

/** A stable name for one moment's key; its receipt's nonce is `demoNonce`. */
const named = demoKey;

const KATHERINE: Contact = {
  name: DEMO_BUYER.name,
  phone: DEMO_BUYER.phone,
  email: DEMO_BUYER.email,
};

/** Katherine's bearer, as a shop session carries it (ADR 0093). */
const buyerToken = () =>
  tokenFor({
    userId: DEMO_BUYER.userId,
    roles: ['buyer'],
    partyId: DEMO_BUYER.partyId,
    partyRole: 'customer',
  });

/** One piece of `key` from `vendor`, as Katherine buys it. */
const onePiece = (
  vendor: SeededVendor,
  key: string,
  paymentMethod: Segment['paymentMethod'],
  quantity = 1,
): Segment => {
  const product = present(
    vendor.products.find(candidate => candidate.key === key),
    `${vendor.slug}'s ${key}`,
  );
  return {
    vendorId: vendor.organizationId,
    paymentMethod,
    lines: [
      {
        offeringId: offeringIdOf(vendor, key),
        quantity,
        amount: product.amount,
      },
    ],
  };
};

/**
 * Katherine's checkout for `moment`, settled — completed, or parked past its
 * commit point when `orWaiting` — and the one order it wrote.
 */
const placed = async (
  moment: string,
  segment: Segment,
  { signedIn = false, orWaiting = false } = {},
) => {
  const receipt = capability(await demoNonce(moment));
  const started = await startCheckout(
    [segment],
    signedIn ? await buyerToken() : undefined,
    { capability: receipt, idempotencyKey: named(moment), contact: KATHERINE },
  );
  expect(started.status, JSON.stringify(started.problem)).toBe(202);
  const status = await settled(
    started.flowId,
    { capability: receipt },
    { orWaiting },
  );
  expect(status.state, `${moment} ended ${status.state}`).toBe(
    orWaiting ? 'waiting' : 'completed',
  );
  const order = present(
    (await ordersOf(started.flowId))[0],
    `${moment}'s order`,
  );
  return {
    orderId: String(order['id']),
    nonce: receipt.nonce,
    flowId: started.flowId,
  };
};

/** The vendor's customer whose NIT the sample sheet gives. */
const customerByTaxId = async (vendor: SeededVendor, taxId: string) =>
  String(
    present(
      (await (
        await mongo(`sales_${vendor.organizationId}`)
      )
        .collection('customer')
        .findOne({ taxId })) ?? undefined,
      `${vendor.slug}'s customer ${taxId} — stage its customer sheet first`,
    )['id'],
  );

const post = async (
  url: string,
  bearer: string,
  body: unknown,
  key?: string,
) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: bearer,
      'content-type': 'application/json',
      ...(key === undefined ? {} : { 'idempotency-key': `"${key}"` }),
    },
    body: JSON.stringify(body),
  });
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
};

describe.each([HARDWARE, PHONE, SHOEMAKING])('$vertical', vendor => {
  const book = SAMPLE_SHEETS[vendor.vertical];

  it('loads the customers the store already had, from its sample sheet', async () => {
    const today = new Date();
    const cells = sampleCustomerCells(book.customers, today);
    const table = [
      CUSTOMER_IMPORT_COLUMNS.map(column => CUSTOMER_IMPORT_HEADERS.es[column]),
      ...cells.map(row =>
        CUSTOMER_IMPORT_COLUMNS.map(column => row[column] ?? ''),
      ),
    ];
    const read = readCustomerSheet(table);
    const { rows, problems } = toCustomerRows(read.rows, {
      locale: 'es',
      defaultCurrency: 'GTQ',
      today,
    });
    expect(problems).toEqual([]);
    // Named for the day: a sheet dated from another day is another sheet.
    const imported = await post(
      `${FLEET.sales}/api/customer-import/import`,
      await vendorBearer(vendor.organizationId),
      { fileName: 'clientes.csv', rows },
      named(`${vendor.slug}-customers-${today.toISOString().slice(0, 10)}`),
    );
    expect(imported.status, JSON.stringify(imported.body)).toBe(200);
    for (const row of book.customers)
      if (row.taxId !== undefined) await customerByTaxId(vendor, row.taxId);
  });

  it.runIf(MAILBOX !== undefined)(
    'links Katherine to the customer she is, by the invitation she was mailed',
    async () => {
      const token = await buyerToken();
      const linked = async () => {
        const res = await fetch(`${FLEET.sales}/api/buyer-link`, {
          headers: { authorization: `Bearer ${token}` },
        });
        expect(res.status).toBe(200);
        return (
          (await res.json()) as { links: { vendorId: string }[] }
        ).links.some(link => link.vendorId === vendor.organizationId);
      };
      if (await linked()) return;

      const customerId = await customerByTaxId(vendor, DEMO_BUYER.taxId);
      // Only a mail this invitation sent: an earlier run's carries a token
      // the new invitation replaced, and redeeming it is refused.
      const before = new Set(
        (await mailsFor(`to:${DEMO_BUYER.email}`)).map(mail => mail.ID),
      );
      const invited = await post(
        `${FLEET.sales}/api/customer/${customerId}/invite-buyer`,
        await vendorBearer(vendor.organizationId),
        {},
        named(`${vendor.slug}-invite-${String(Date.now())}`),
      );
      expect(invited.status, JSON.stringify(invited.body)).toBe(200);
      const link = await eventually(
        async () => {
          for (const mail of await mailsFor(`to:${DEMO_BUYER.email}`)) {
            if (before.has(mail.ID)) continue;
            const found = /https?:\S+account\/link\S+/.exec(
              await mailText(mail.ID),
            )?.[0];
            if (
              found !== undefined &&
              new URL(found).searchParams.get('v') === vendor.organizationId
            )
              return new URL(found);
          }
          return undefined;
        },
        found => found !== undefined,
        { what: `${vendor.slug}'s invitation in the mailbox` },
      );
      const redeemed = await post(
        `${FLEET.sales}/api/buyer-link/redeem`,
        `Bearer ${token}`,
        {
          vendorId: link?.searchParams.get('v'),
          token: link?.searchParams.get('t'),
        },
        named(`${vendor.slug}-redeem-${String(Date.now())}`),
      );
      expect(redeemed.status, JSON.stringify(redeemed.body)).toBe(200);
      expect(await linked()).toBe(true);
    },
  );

  it('leaves a delivered order Katherine may ask to return', async () => {
    const piece = {
      hardware: 'tomacorriente-doble',
      'phone-accessories': 'funda-silicon-a15',
      'shoemaking-supplies': 'plantilla-eva',
    }[vendor.vertical];
    const { orderId } = await placed(
      `${vendor.slug}-delivered`,
      onePiece(vendor, piece, 'cod', 2),
    );
    await deliver(orderId, await vendorBearer(vendor.organizationId));
  });
});

describe('hardware, after the sale', () => {
  it('owes Constructora Sol interest on a balance long overdue, and reminds them', async () => {
    const customerId = await customerByTaxId(HARDWARE, '12345679');
    const movements = (
      await mongo(`sales_${HARDWARE.organizationId}`)
    ).collection('account-movement');
    await eventually(
      () => movements.findOne({ customerId, kind: 'interest' }),
      found => found !== null,
      // The sweep passes once a minute (`sales.receivablesSweepMs`).
      { timeoutMs: 150_000, what: 'the overdue balance’s interest' },
    );
  });

  // On her account means linked to it, which the invitation in her mailbox
  // does: a fleet with no mailbox stages neither.
  it.runIf(MAILBOX !== undefined)(
    'sells to Katherine on her account',
    async () => {
      await placed(
        'hardware-store-on-account',
        onePiece(HARDWARE, 'martillo-16', 'account'),
        { signedIn: true },
      );
    },
  );

  it('leaves a measured cut waiting for the seller to adjust before payment', async () => {
    const cable = present(
      HARDWARE.products.find(product => product.key === 'cable-thhn-12'),
      'the cable',
    );
    await placed(
      'hardware-store-measured',
      {
        vendorId: HARDWARE.organizationId,
        paymentMethod: 'link',
        // Twenty metres, in the metre's scale.
        lines: [
          {
            offeringId: offeringIdOf(HARDWARE, 'cable-thhn-12'),
            quantity: 20_000,
            amount: cable.amount,
          },
        ],
      },
      { orWaiting: true },
    );
  });

  it('leaves another cut with an adjustment proposed, waiting on Katherine', async () => {
    const { orderId } = await placed(
      'hardware-store-adjusted',
      onePiece(HARDWARE, 'cable-thhn-12', 'link', 20_000),
      { orWaiting: true },
    );
    // Twenty-one metres cut for the twenty ordered: within the seller's
    // margin (ADR 0092). A proposal already made is the moment, not a refusal.
    const proposed = await post(
      `${FLEET.order}/api/product-order/${orderId}/adjust-lines`,
      await vendorBearer(HARDWARE.organizationId),
      { lines: [{ itemIndex: 0, quantity: 21_000 }] },
      named('hardware-store-adjusted-proposal'),
    );
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(200);
  });

  it('leaves a return Katherine asked for, waiting on the seller', async () => {
    const { orderId, nonce } = await placed(
      'hardware-store-returning',
      onePiece(HARDWARE, 'desarmadores-6', 'cod'),
    );
    await deliver(orderId, await vendorBearer(HARDWARE.organizationId));
    const asked = await fetch(
      `${FLEET.order}/api/product-order/${orderId}/buyer-return-request`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          cancelNonce: nonce,
          lines: [{ itemIndex: 0, quantity: 1 }],
          reason: 'damaged',
        }),
      },
    );
    const answer = (await asked.json()) as { code?: string };
    // Asked before: the open request is the one this moment stages.
    if (asked.status !== 200) expect(answer.code).toBe('returnRequestOpen');
  });

  it('shows the hammer rated by the buyers who received it', async () => {
    const stars = [5, 4, 5];
    const orders = await Promise.all(
      stars.map(async (_, at) => {
        const order = await placed(
          `hardware-store-rated-${String(at + 1)}`,
          onePiece(HARDWARE, 'martillo-16', 'cod'),
        );
        await deliver(
          order.orderId,
          await vendorBearer(HARDWARE.organizationId),
        );
        return order;
      }),
    );
    const hammer = offeringIdOf(HARDWARE, 'martillo-16');
    for (const [at, order] of orders.entries()) {
      // Rating a line again replaces its rating (ADR 0094).
      const rated = await fetch(
        `${FLEET.order}/api/product-order/${order.orderId}/buyer-rating`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            cancelNonce: order.nonce,
            ratings: [{ offeringId: hammer, stars: stars[at] }],
          }),
        },
      );
      expect(rated.status).toBe(200);
    }
    await eventually(
      async () =>
        (
          await fetch(
            `${FLEET.marketplace}/api/offering-rating?ids=${encodeURIComponent(hammer)}`,
          )
        ).json(),
      found => JSON.stringify(found).includes('"count":'),
      { what: 'the hammer’s rating to show' },
    );
  });
});
