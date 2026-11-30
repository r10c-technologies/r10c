import { generateKeyPairSync } from 'node:crypto';

import {
  configurationRows,
  fleetConfigurationOf,
} from '@r10c/shells-effect-service';
import { Effect, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { makeAppLayer, salesComposition } from './index.js';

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
  // Its own inbound crossing secret, for the charge and its reversal.
  service: configurationRows({ token: 'spec-sales-token' }),
});

const seed = () => Effect.void;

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
