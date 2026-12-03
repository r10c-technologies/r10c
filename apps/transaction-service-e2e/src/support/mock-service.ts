import {
  makeStaticPolicyDecision,
  PolicyDecisionTag,
  ServiceCrossingPolicyTag,
} from '@entifix/authz';
import { TokenServiceTag } from '@entifix/business';
import { makeJoseTokenService } from '@entifix/jwt';
import { ServiceCrossingTokenTag } from '@entifix/service-shell';
import { LoadedConfigurationTag } from '@entifix/service-shell/runtime';
import {
  type RunningTestService,
  serveTestService,
} from '@entifix/service-shell/testing';
import {
  E2E_KEY_ID,
  E2E_PUBLIC_KEY_PEM,
  fakeConfigurationLayer,
} from '@entifix/testing-e2e/fixtures';
import { makeFakeFlowEngine } from '@entifix/testing-unit';
import { FlowEngineTag } from '@entifix/transactions';
import {
  AUTH_TOKEN_AUDIENCE,
  AUTH_TOKEN_ISSUER,
} from '@r10c/business-ts-authn';
import {
  r10cServiceCrossingPolicy,
  ROLE_PERMISSIONS,
} from '@r10c/business-ts-authz-grants';
import { flowCatalog } from '@r10c/shells-effect-flow-catalog';
import {
  BuyerTermsTag,
  DeliveryDialsTag,
  endpoints,
  PaymentDialsTag,
  policy,
  SERVICE_NAME,
  TaxRulesTag,
  VendorFactsTag,
} from '@r10c/transaction-service';
import { fleetToken } from '@r10c/utils-ts-fleet';
import { Effect, Layer } from 'effect';

import { E2E_CROSSING_TOKEN } from './tokens';

/**
 * The configuration the service would otherwise fetch from config-service:
 * only what the routes' guards read. The engine and its participants are
 * fakes here, so no participant address or engine store is read.
 */
const CONFIGURATION = {
  jwt: [
    { key: 'publicKey', value: E2E_PUBLIC_KEY_PEM },
    { key: 'keyId', value: E2E_KEY_ID },
  ],
  service: [{ key: 'token', value: E2E_CROSSING_TOKEN }],
};

/** A vendor provisioned for every step a checkout or a cancellation takes. */
export const PROVISIONED_VENDOR = 'demo-organization';

/** Every participant call the engine made, by the order a case named and the step. */
export const calls: Array<{ readonly orderId: string; readonly step: string }> =
  [];

/**
 * The engine every start in this run reached, to read what it was given and
 * to answer its waits as the coordinator's `shipping-order.*` consumer would.
 */
export const engine = makeFakeFlowEngine(flowCatalog, step => {
  calls.push({ orderId: currentOrder.id, step: step.step });
  return Effect.succeed({ ok: true });
});

/**
 * The order a participant call is made for. The fake engine runs a flow's
 * steps synchronously inside the call that moves it — a start or a signal —
 * so a case names its order before the call it makes.
 */
export const currentOrder = { id: '' };

/**
 * The windows a delivery waits in: the report's long enough that no case
 * outruns it, the return's short enough to watch a flow strand.
 */
export const DELIVERY_DIALS = {
  awaitDeliveryMs: 600_000,
  awaitReturnMs: 300,
  awaitPickupMs: 1_209_600_000,
};

/**
 * The `mock` composition root: the real routes, guards and grant table over
 * the engine's fake and stated vendor facts.
 *
 * ⚠️ **`makeStaticPolicyDecision` is the real grant table, never a stub.**
 */
const MockAppLayer = Layer.mergeAll(
  Layer.succeed(FlowEngineTag, engine),
  Layer.succeed(DeliveryDialsTag, DELIVERY_DIALS),
  Layer.succeed(PaymentDialsTag, {
    paymentWindowMs: 172_800_000,
    paymentGraceMs: 3_600_000,
  }),
  Layer.succeed(VendorFactsTag, {
    sellersOf: vendorIds =>
      Effect.succeed(
        new Map(
          vendorIds.map(id => [
            id,
            {
              holdsStock: id === PROVISIONED_VENDOR,
              acceptsCod: id === PROVISIONED_VENDOR,
              taxId: '10000003',
              legalName: 'Demo Vendor, S.A.',
              taxRegime: 'general',
              establishmentCode: '1',
            },
          ]),
        ),
      ),
  }),
  // The statutory rules the lab seeds (ADR 0078 §6).
  Layer.succeed(TaxRulesTag, {
    general: { rateBasisPoints: 1200, basis: 'inclusive' },
    'small-taxpayer': { rateBasisPoints: 500, basis: 'gross' },
    simplified: { rateBasisPoints: 1200, basis: 'inclusive' },
  }),
  Layer.succeed(
    TokenServiceTag,
    makeJoseTokenService({
      publicKeyPem: E2E_PUBLIC_KEY_PEM,
      keyId: E2E_KEY_ID,
      issuer: AUTH_TOKEN_ISSUER,
      audience: AUTH_TOKEN_AUDIENCE,
    }),
  ),
  // sales-service's terms crossing (ADR 0093 §4): no party is linked to any
  // vendor here, so a storefront part on account is refused `buyerNotLinked`.
  Layer.succeed(BuyerTermsTag, {
    termsOf: () => Effect.succeed(undefined),
  }),
  Layer.succeed(PolicyDecisionTag, makeStaticPolicyDecision(ROLE_PERMISSIONS)),
  Layer.succeed(ServiceCrossingPolicyTag, r10cServiceCrossingPolicy),
  fakeConfigurationLayer(CONFIGURATION),
  Layer.succeed(LoadedConfigurationTag, CONFIGURATION),
  Layer.succeed(ServiceCrossingTokenTag, E2E_CROSSING_TOKEN),
);

/** Boots the service's real endpoints in-process, on an ephemeral port. */
export const startMockService = (): Promise<RunningTestService> =>
  serveTestService({
    name: SERVICE_NAME,
    port: 0,
    slices: ['transaction'],
    description: fleetToken,
    endpoints,
    policy,
    appLayer: MockAppLayer,
  });
