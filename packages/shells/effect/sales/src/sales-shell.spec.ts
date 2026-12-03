import { generateKeyPairSync } from 'node:crypto';

import { VendorNamesTag } from '@r10c/business-ts-sales-management';
import {
  configurationRows,
  fleetConfigurationOf,
} from '@r10c/shells-effect-service';
import { Effect, Layer } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  httpVendorNamesLayer,
  makeAppLayer,
  salesComposition,
} from './index.js';

const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });

const CONFIGURATION = fleetConfigurationOf({
  jwt: configurationRows({
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    keyId: 'spec-key',
  }),
  idempotency: configurationRows({ retentionMs: 60_000 }),
  mongo: configurationRows({
    uri: 'mongodb://127.0.0.1:1/?directConnection=true',
  }),
  tenant: configurationRows({
    dbPrefix: 'sales_',
  }),
  transaction: configurationRows({
    url: 'http://coordinator.invalid/api',
    crossingToken: 'spec-coordinator-token',
  }),
  marketplace: configurationRows({ url: 'http://catalog.invalid/api' }),
  customer: configurationRows({
    importMaxRows: 500,
    defaultTermDays: 30,
    dunningIntervalDays: 7,
    inviteValidHours: 72,
    storefrontUrl: 'http://localhost:3000/',
  }),
  sales: configurationRows({ receivablesSweepMs: 60_000 }),
  smtp: configurationRows({
    host: '127.0.0.1',
    port: 30825,
    from: 'cuentas@r10c.test',
    user: '',
    password: '',
    tls: 'false',
  }),
  // Its own inbound crossing secret, for the charge and its reversal.
  service: configurationRows({ token: 'spec-sales-token' }),
});

const seed = () => Effect.void;

describe('the vendor names a statement is written from', () => {
  const nameFrom = (answer: () => Promise<Response>) => {
    vi.stubGlobal('fetch', vi.fn(answer));
    return Effect.runPromise(
      Effect.flatMap(VendorNamesTag, names => names.nameOf('org-1')).pipe(
        Effect.provide(httpVendorNamesLayer('http://catalog.invalid/api')),
      ),
    );
  };
  const json = (status: number, body: unknown) => () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the published name, by the vendor’s id', async () => {
    expect(
      await nameFrom(
        json(200, { data: { items: [{ displayName: 'Ferretería Demo' }] } }),
      ),
    ).toBe('Ferretería Demo');
    expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      'http://catalog.invalid/api/published-vendor?rsql=vendorId%3D%3Dorg-1&pageSize=1',
    );
  });

  it('answers no name for anything but a readable one', async () => {
    expect(await nameFrom(json(200, { data: { items: [] } }))).toBeUndefined();
    expect(await nameFrom(json(200, {}))).toBeUndefined();
    expect(
      await nameFrom(json(200, { data: { items: [{ displayName: ' ' }] } })),
    ).toBeUndefined();
    expect(
      await nameFrom(json(200, { data: { items: [{ displayName: 7 }] } })),
    ).toBeUndefined();
    expect(await nameFrom(json(503, {}))).toBeUndefined();
    expect(
      await nameFrom(() => Promise.reject(new TypeError('offline'))),
    ).toBeUndefined();
  });
});

describe('the sales shell', () => {
  it('composes from its configuration without dialling anything', async () => {
    const layer = await Effect.runPromise(
      salesComposition({ seed })(CONFIGURATION),
    );

    expect(Layer.isLayer(layer)).toBe(true);
  });

  it('refuses a configuration with no coordinator, at boot', async () => {
    const exit = await Effect.runPromiseExit(
      salesComposition({ seed })(
        fleetConfigurationOf({ ...CONFIGURATION.plain, transaction: [] }),
      ),
    );

    expect(exit._tag).toBe('Failure');
  });

  it('offers the booted composition as a layer', () => {
    expect(Layer.isLayer(makeAppLayer({ seed }))).toBe(true);
  });
});
