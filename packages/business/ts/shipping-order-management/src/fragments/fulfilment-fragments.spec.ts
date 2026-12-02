import { fragmentRef } from '@entifix/business/flow';
import { describe, expect, it } from 'vitest';

import {
  FULFILMENT_FRAGMENTS,
  fulfilmentAwaitDelivery,
  fulfilmentAwaitPickup,
  fulfilmentAwaitReturn,
  fulfilmentDispatch,
  fulfilmentOpen,
  fulfilmentOpenConfirmed,
  fulfilmentOpenPickup,
} from './fulfilment-fragments.js';

describe('FULFILMENT_FRAGMENTS', () => {
  it('declares the ten steps a delivery, a cancellation, a paid link or a pickup return takes', () => {
    expect(FULFILMENT_FRAGMENTS.map(fragmentRef)).toEqual([
      'fulfilment.open@6',
      'fulfilment.hold@2',
      'fulfilment.release@2',
      'fulfilment.withdraw@2',
      'fulfilment.dispatch@3',
      'fulfilment.await-delivery@3',
      'fulfilment.await-return@3',
      'fulfilment.open-pickup@1',
      'fulfilment.await-pickup@1',
      'fulfilment.open-confirmed@1',
    ]);
  });

  it('opens a confirmed link order’s shipment on the same route, from the lines the wait bound', () => {
    expect(fulfilmentOpenConfirmed.call).toEqual(fulfilmentOpen.call);
    expect(fulfilmentOpenConfirmed.contract).toBe(fulfilmentOpen.contract);
    expect(Object.keys(fulfilmentOpenConfirmed.consumes ?? {})).toEqual([
      'orderId',
      'orderNumber',
      'groupId',
      'lines',
      'taxableBase',
      'taxAmount',
    ]);
  });

  it('provides the guide a dispatched parcel left with', () => {
    expect(Object.keys(fulfilmentDispatch.provides ?? {})).toEqual([
      'courierName',
      'trackingNumber',
      'trackingUrl',
    ]);
  });

  it('declares what each wait is answered with, for the delivery flow to branch on', () => {
    expect(fulfilmentAwaitDelivery.outcomes).toEqual(['delivered', 'refused']);
    expect(fulfilmentAwaitReturn.outcomes).toEqual(['returned']);
    expect(fulfilmentAwaitPickup.outcomes).toEqual(['received']);
  });

  it('sends a pickup’s courier as the return’s pivot, naming the shipment it opened', () => {
    expect(fulfilmentOpenPickup).toMatchObject({
      kind: 'pivot',
      irreversible: true,
    });
    expect(Object.keys(fulfilmentOpenPickup.provides ?? {})).toEqual([
      'shippingOrderId',
    ]);
  });

  it('makes dispatch the irreversible pivot, under the lock a hold takes', () => {
    expect(fulfilmentDispatch).toMatchObject({
      kind: 'pivot',
      irreversible: true,
      isolation: 'semanticLock',
    });
  });

  it('gates every step on the shipping entitlement, and calls fulfilment-service', () => {
    for (const fragment of FULFILMENT_FRAGMENTS) {
      expect(fragment.requires?.entitlements).toEqual([
        'shipping-order-management',
      ]);
      expect(fragment.participant).toBe('fulfilment-service');
    }
  });
});
