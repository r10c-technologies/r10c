import { PolicyDecisionTag, ServiceCrossingPolicyTag } from '@entifix/authz';
import {
  OneTimeTokenStoreTag,
  SessionStoreTag,
  TokenServiceTag,
} from '@entifix/business';
import { makeJoseTokenService } from '@entifix/jwt';
import { MongoRepositoryFactoryLayer } from '@entifix/mongo';
import { MongoDatabaseTag } from '@entifix/mongo';
import {
  makeRedisOneTimeTokenStore,
  makeRedisSessionStore,
} from '@entifix/redis';
import {
  type RunningTestService,
  serveTestService,
} from '@entifix/service-shell/testing';
import {
  E2E_KEY_ID,
  E2E_PRIVATE_KEY_PEM,
  E2E_PUBLIC_KEY_PEM,
  fakeMongoLayer,
} from '@entifix/testing-e2e/fixtures';
import { makeFakeRedis } from '@entifix/testing-unit/drivers';
import { ZitadelActionsLayer, ZitadelManagementTag } from '@entifix/zitadel';
import {
  AuthnHostLayer,
  CrossingMaxMinutesTag,
  endpoints,
  entitlementSeedData,
  entityIdentifierSeedData,
  IdTokenStoreTag,
  individualSeedData,
  JWT_AUDIENCE,
  JWT_ISSUER,
  makeDevNotificationPort,
  makeMongoAccountRepository,
  makeMongoSessionScopeResolver,
  makeMongoUserDeviceRepository,
  makeRedisIdTokenStore,
  makeRedisProviderSessionIndex,
  makeSessionIdentityProvider,
  MARY,
  memberGrantsLayer,
  membershipSeedData,
  MongoCrossingStoreLayer,
  MongoOrganizationEntitlementLayer,
  MongoOrganizationFiscalIdentityLayer,
  MongoOrganizationLifecycleLayer,
  MongoOrganizationPaymentLinkAcceptanceLayer,
  MongoOrganizationWhatsappNumberLayer,
  MongoRoleAssignmentsLayer,
  operatorPartyRoleSeedData,
  policy,
  ProviderSessionIndexTag,
  resolveMemberGrants,
  seedIdentityProvider,
  SERVICE_NAME,
  SessionScopeResolverTag,
  shopRolesSeedData,
  userIdentitySeedData,
  vendorMemberSeedData,
  ZitadelOidcClientsTag,
} from '@r10c/auth-service';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  AccessTokenLifetimeTag,
  AccountRepositoryTag,
  IdentityProviderTag,
  NotificationPortTag,
  UserDeviceRepositoryTag,
} from '@r10c/business-ts-authn';
import {
  makeFleetPolicyDecision,
  r10cServiceCrossingPolicy,
} from '@r10c/business-ts-authz-grants';
import {
  fleetMockConfigurationLayer,
  fleetMockEventingLayer,
} from '@r10c/testing-service';
import { fleetToken, SEEDED_STAFF, shopRoleId } from '@r10c/utils-ts-fleet';
import { Duration, Effect, Layer } from 'effect';

import {
  makeFakeZitadel,
  MOCK_ACTION_SIGNING_KEY,
  MOCK_ISSUER,
} from './fake-zitadel';

/** What the service would otherwise fetch from config-service at boot. */
const CONFIGURATION = {
  mongo: [
    { key: 'uri', value: 'mongodb://mock/auth' },
    { key: 'db', value: 'auth' },
  ],
  // The JWKS route reads these from configuration rather than from the token
  // service, so the suite has to supply them for `/.well-known/jwks.json` to
  // answer at all.
  jwt: [
    { key: 'publicKey', value: E2E_PUBLIC_KEY_PEM },
    { key: 'keyId', value: E2E_KEY_ID },
  ],
  zitadel: [
    { key: 'issuer', value: MOCK_ISSUER },
    { key: 'clientId', value: 'mock-client' },
    {
      key: 'officeRedirectUri',
      value: 'http://localhost:3001/api/auth/callback',
    },
    {
      key: 'shopRedirectUri',
      value: 'http://localhost:3000/api/auth/callback',
    },
    { key: 'actionSigningKey', value: MOCK_ACTION_SIGNING_KEY },
  ],
};

/**
 * The `mock` composition root: the same wiring as the service's own `AppLayer`
 * (`apps/auth-service/src/mongo.ts`) with the *connections* faked — the Redis
 * session store runs over a fake ioredis, the account repository over a fake
 * Mongo, and Zitadel over an in-memory directory — while the real jose token
 * service stands. The profile stays hermetic: nothing here opens a socket, so
 * the sign-in journeys run on every PR without a Zitadel to talk to.
 *
 * What that buys and what it does not: everything r10c owns after the provider
 * answers — state consumption, provisioning, the projection, sessions, tokens,
 * party role, tenancy — is exercised for real. The OIDC protocol itself is not,
 * and cannot be here; that is what the client's unit tests and the live pass are
 * for.
 */
const fakeRedis = makeFakeRedis();
// The fake implements the commands these stores call, not ioredis's whole
// surface, so it is typed as the stores' client by assertion.
const redis = fakeRedis.redis as unknown as Parameters<
  typeof makeRedisSessionStore
>[0];
const fakeZitadel = makeFakeZitadel();

const AccountRepositoryLayer = Layer.effect(
  AccountRepositoryTag,
  Effect.map(MongoDatabaseTag, makeMongoAccountRepository),
);

const UserDeviceRepositoryLayer = Layer.effect(
  UserDeviceRepositoryTag,
  Effect.map(MongoDatabaseTag, makeMongoUserDeviceRepository),
);

// The real resolver over the fake Mongo, not a stub returning a constant: a
// sign-in resolves party -> membership -> organization for real, so the
// `activeOrganizationId` these specs see in a token is one the shipped lookup
// produced. The collections below are seeded to match.
const SessionScopeResolverLayer = Layer.effect(
  SessionScopeResolverTag,
  Effect.map(MongoDatabaseTag, makeMongoSessionScopeResolver),
);

// The real development adapter, not a stub: the reset journey reads the outbox
// back through `/api/dev/outbox`, so a fake here would test nothing.
const NotificationLayer = Layer.effect(
  NotificationPortTag,
  Effect.map(MongoDatabaseTag, makeDevNotificationPort),
);

const IdentityProviderLayer = Layer.effect(
  IdentityProviderTag,
  Effect.gen(function* () {
    const sessionStore = yield* SessionStoreTag;
    const accounts = yield* AccountRepositoryTag;
    return makeSessionIdentityProvider(sessionStore, accounts);
  }),
);

const staff = vendorMemberSeedData('e2e-organization', MARY, [
  shopRoleId('e2e-organization', SEEDED_STAFF.role),
]);

const base = Layer.mergeAll(
  fakeMongoLayer({
    'user-identity': userIdentitySeedData,
    'entity-identifier': entityIdentifierSeedData,
    'user-device': [],
    'notification-outbox': [],
    // Control-plane tenancy, so the organization a session acts for is resolved
    // rather than assumed. Alan holds the membership; Ada deliberately does not,
    // which is what makes her sessions carry no tenant scope.
    individual: individualSeedData,
    membership: [
      ...membershipSeedData('e2e-organization'),
      // Mary is the organization's member of staff, holding its Cajero role:
      // everything she may do there is what that role grants (ADR 0098).
      ...staff.membership,
    ],
    // The organization's starting roles, as every seeded shop's.
    role: shopRolesSeedData('e2e-organization'),
    // Ada plays `operator` on the platform, as the fleet seed says: what an
    // operator crossing starts from (ADR 0012).
    'party-role': [...operatorPartyRoleSeedData, ...staff.partyRole],
    // What it is provisioned for: every module, as the fleet seed says.
    entitlement: entitlementSeedData('e2e-organization'),
    // The organization Alan acts for, so its fiscal identity can be set.
    organization: [
      {
        id: 'e2e-organization',
        name: 'E2E Organization',
        slug: 'e2e-organization',
        status: 'active',
      },
    ],
  }).layer,
  // What the organization store announces through; under `mock` nothing
  // consumes it.
  fleetMockEventingLayer('auth'),
  fleetMockConfigurationLayer(CONFIGURATION),
  Layer.succeed(
    TokenServiceTag,
    // Both halves: auth-service is the service that *mints* tokens, so its
    // suite is the one place that legitimately holds a private key.
    makeJoseTokenService({
      privateKeyPem: E2E_PRIVATE_KEY_PEM,
      publicKeyPem: E2E_PUBLIC_KEY_PEM,
      keyId: E2E_KEY_ID,
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }),
  ),
  // The value auth-service's `session.accessTokenTtlSeconds` row is seeded with.
  Layer.succeed(AccessTokenLifetimeTag, { seconds: ACCESS_TOKEN_TTL_SECONDS }),
  // The value auth-service's `crossing.maxMinutes` row is seeded with.
  Layer.succeed(CrossingMaxMinutesTag, 60),
  // One in-memory directory behind both halves; see `makeFakeZitadel`.
  // One fake behind both audiences: the directory is what the suite asserts.
  Layer.succeed(ZitadelOidcClientsTag, {
    office: fakeZitadel.oidc,
    shop: fakeZitadel.oidc,
  }),
  Layer.succeed(ZitadelManagementTag, fakeZitadel.management),
  // The shipped verifier, not a fake: an HMAC needs no key pair and no network,
  // so the one authentication the provider-events webhook has is exercised here
  // for real. The spec signs with the same key.
  ZitadelActionsLayer({ signingKey: MOCK_ACTION_SIGNING_KEY }),
  // The real grant table, not a fake — it is what `requirePermission` consults,
  // so stubbing it would make every authorization assertion here meaningless.
  Layer.succeed(PolicyDecisionTag, makeFleetPolicyDecision()),
  Layer.succeed(ServiceCrossingPolicyTag, r10cServiceCrossingPolicy),
  // The fake ioredis honours set/get/expire/sadd/smembers/del/getdel — enough
  // for the session store, the pending-authorization tokens, the id-token store
  // and the provider-session index.
  Layer.succeed(SessionStoreTag, makeRedisSessionStore(redis)),
  Layer.succeed(OneTimeTokenStoreTag, makeRedisOneTimeTokenStore(redis)),
  Layer.succeed(IdTokenStoreTag, makeRedisIdTokenStore(redis)),
  Layer.succeed(ProviderSessionIndexTag, makeRedisProviderSessionIndex(redis)),
);

const withAccounts = Layer.provideMerge(
  Layer.mergeAll(
    AccountRepositoryLayer,
    SessionScopeResolverLayer,
    UserDeviceRepositoryLayer,
    NotificationLayer,
    MongoOrganizationEntitlementLayer,
    MongoOrganizationFiscalIdentityLayer,
    MongoOrganizationPaymentLinkAcceptanceLayer,
    MongoOrganizationWhatsappNumberLayer,
    // An operator's onboarding and a shop's lifecycle (ADR 0097).
    MongoOrganizationLifecycleLayer,
    // An operator's crossings into a shop (ADR 0012).
    MongoCrossingStoreLayer,
    // A shop's roles and who holds them (ADR 0098).
    MongoRoleAssignmentsLayer,
    // What the generic user and identifier reads open their repository from.
    MongoRepositoryFactoryLayer,
    // The host's own bindings for the authn routes — the provider ports over
    // the fake Zitadel above, the key set, the dev mailbox — so the mock runs
    // the composition a real boot does rather than a second one.
    AuthnHostLayer,
  ),
  base,
);
// Each member's shop roles, resolved from the store as the service resolves
// them, and never cached here, so a spec sees its own edit at once.
const withGrants = Layer.provideMerge(
  memberGrantsLayer(resolveMemberGrants, Duration.zero),
  withAccounts,
);
const withIdentity = Layer.provideMerge(IdentityProviderLayer, withGrants);

// The seeded users need a provider-side human and an `external-subject`
// identifier or they cannot sign in at all, and the authorization journeys are
// all "sign in as X, then…". Reuses the service's own seeding effect rather
// than hand-linking subjects, so the mock cannot drift from what a real boot
// produces.
const MockAppLayer = Layer.provideMerge(
  Layer.effectDiscard(seedIdentityProvider.pipe(Effect.orDie)),
  withIdentity,
);

/**
 * Mark an address as unverified at the provider, so a spec can drive the
 * account-linking vector. Exposed here because the fake is module-scoped.
 */
export const markEmailUnverified = (email: string): void => {
  fakeZitadel.unverified.add(email.toLowerCase());
};

/** Boots the service's real endpoints in-process, on an ephemeral port. */
export const startMockService = (): Promise<RunningTestService> =>
  serveTestService({
    name: SERVICE_NAME,
    port: 0,
    slices: ['auth'],
    description: fleetToken,
    endpoints,
    policy,
    appLayer: MockAppLayer,
  });
