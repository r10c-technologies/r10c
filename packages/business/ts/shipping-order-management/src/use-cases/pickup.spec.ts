import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { ShippingOrder } from '../entities/shipping-order/index.js';
import { ShippingOrderStoreTag } from '../ports/shipping-order-store.js';
import { makeInMemoryShippingOrderStore } from '../testing/in-memory-shipping-order-store.js';
import { ShipmentDestination } from '../values/shipment-destination.js';
import { ShippingLine } from '../values/shipping-line.js';
import { openPickup } from './pickup.js';

const ORG = 'org-1';
const NOW = new Date('2026-12-02T10:00:00.000Z');

const REQUEST = {
  orderId: 'o-1',
  returnId: 'r-1',
  lines: [
    { offeringId: 'off-1', name: 'Tela', unit: 'M' as const, quantity: 1500 },
  ],
};

const delivered = (destination: readonly ShipmentDestination[]) =>
  Object.assign(new ShippingOrder(), {
    id: 'o-1',
    orderId: 'o-1',
    orderNumber: '7KQ4-M2XD',
    groupId: 'g-1',
    paymentMethod: 'card',
    amountDue: 0,
    currency: 'GTQ',
    taxRegime: 'general',
    lines: [new ShippingLine('off-1', 'Tela', 3000)],
    destination,
  });

const ADDRESS = Object.assign(new ShipmentDestination(), {
  name: 'Ana López',
  phone: '+50255551234',
  departamento: '01',
  municipio: '0108',
  addressLine: '5a avenida 12-34',
});

const withStore = async (
  seed: ShippingOrder | undefined,
  run: (
    store: ReturnType<typeof makeInMemoryShippingOrderStore>,
  ) => Promise<void>,
) => {
  const store = makeInMemoryShippingOrderStore();
  if (seed !== undefined)
    await Effect.runPromise(store.open(ORG, seed, undefined));
  await run(store);
};

const open = (
  store: ReturnType<typeof makeInMemoryShippingOrderStore>,
  commandId?: string,
) =>
  openPickup(ORG, REQUEST, NOW, commandId).pipe(
    Effect.provideService(ShippingOrderStoreTag, store),
  );

describe('openPickup', () => {
  it('opens a return awaiting its courier, to where the order went', async () => {
    await withStore(delivered([ADDRESS]), async store => {
      const outcome = await Effect.runPromise(open(store, 'cmd-1'));

      expect(outcome._tag).toBe('opened');
      expect(outcome.order).toMatchObject({
        id: 'return-r-1',
        direction: 'return',
        status: 'awaiting-pickup',
        returnId: 'r-1',
        orderNumber: '7KQ4-M2XD',
        amountDue: 0,
        openedAt: NOW,
      });
      expect(outcome.order.destination[0]?.addressLine).toBe(
        '5a avenida 12-34',
      );
      expect(outcome.order.lines[0]).toMatchObject({
        offeringId: 'off-1',
        unit: 'M',
        quantity: 1500,
      });
      // A repeated command names the same pickup.
      expect((await Effect.runPromise(open(store, 'cmd-1')))._tag).toBe(
        'replayed',
      );
    });
  });

  it('refuses an order that never shipped, and one whose address is gone', async () => {
    await withStore(undefined, async store => {
      expect(await Effect.runPromise(Effect.flip(open(store)))).toMatchObject({
        code: 'notFound',
      });
    });
    await withStore(delivered([]), async store => {
      const refused = await Effect.runPromise(Effect.flip(open(store)));
      expect(refused).toMatchObject({
        code: 'pickupAddressGone',
        orderId: 'o-1',
      });
      expect((refused as Error).message).toBe(
        'order o-1 has no delivery address left to collect from',
      );
    });
  });

  it('never opens a pickup off another pickup', async () => {
    await withStore(
      Object.assign(delivered([ADDRESS]), { direction: 'return' }),
      async store => {
        expect(await Effect.runPromise(Effect.flip(open(store)))).toMatchObject(
          { code: 'notFound' },
        );
      },
    );
  });
});
