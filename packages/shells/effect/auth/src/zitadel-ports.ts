import { ConfigurationRepositoryTag } from '@entifix/business';
import { Internal } from '@entifix/core';
import { publicJwks } from '@entifix/jwt';
import {
  ACTION_SIGNATURE_HEADER,
  createOpaqueValue,
  createPkcePair,
  makeZitadelOidc,
  type ZitadelActions,
  ZitadelActionsTag,
  type ZitadelManagement,
  ZitadelManagementTag,
  type ZitadelOidc,
  type ZitadelOidcConfig,
} from '@entifix/zitadel';
import {
  type OidcProvider,
  OidcProviderTag,
  type ProviderDirectory,
  ProviderDirectoryTag,
  type ProviderEventVerifier,
  ProviderEventVerifierTag,
  type PublicKeySetDocument,
  PublicKeySetTag,
  type SignInAudience,
} from '@r10c/business-ts-authn';
import { DevMailboxLayer } from '@r10c/implementation-auth-mongo';
import { DevSurfaceEnabledTag } from '@r10c/implementation-authn-http';
import { Context, Effect, Layer } from 'effect';

/** Stamped on the identifier rows Zitadel owns, so their origin is readable. */
export const PROVIDER = 'zitadel';

/**
 * One Zitadel OIDC client per sign-in audience (ADR 0093).
 *
 * A client is bound to one redirect URI and one post-logout URI, and a code is
 * exchanged against the URI it was issued for — so the shop and the office are
 * two clients over the same issuer and application, never one client told
 * where to go by the request.
 */
export type ZitadelOidcClients = Readonly<Record<SignInAudience, ZitadelOidc>>;

export class ZitadelOidcClientsTag extends Context.Service<
  ZitadelOidcClientsTag,
  ZitadelOidcClients
>()('ZitadelOidcClientsTag') {}

/** What both audiences share, and the two URI pairs that tell them apart. */
export interface ZitadelAudiencesConfig extends Omit<
  ZitadelOidcConfig,
  'redirectUri' | 'postLogoutRedirectUri'
> {
  readonly audiences: Readonly<
    Record<
      SignInAudience,
      { readonly redirectUri: string; readonly postLogoutRedirectUri: string }
    >
  >;
}

/** Binds {@link ZitadelOidcClientsTag}: a client per audience. */
export const ZitadelOidcClientsLayer = ({
  audiences,
  ...shared
}: ZitadelAudiencesConfig) =>
  Layer.succeed(ZitadelOidcClientsTag, {
    office: makeZitadelOidc({ ...shared, ...audiences.office }),
    shop: makeZitadelOidc({ ...shared, ...audiences.shop }),
  });

/** The OIDC surface, over Zitadel's clients and its PKCE helpers. */
export const zitadelOidcProvider = (
  clients: ZitadelOidcClients,
): OidcProvider => ({
  name: PROVIDER,
  newAuthorization: () =>
    Effect.sync(() => ({ ...createPkcePair(), nonce: createOpaqueValue() })),
  authorizationUrl: ({ audience, ...input }) =>
    clients[audience].authorizationUrl(input),
  exchangeCode: ({ audience, ...input }) =>
    clients[audience].exchangeCode(input),
  endSessionUrl: (idToken, audience) =>
    clients[audience].endSessionUrl(idToken),
  // One issuer and one application behind both, so either verifies it.
  verifyLogoutToken: token => clients.office.verifyLogoutToken(token),
});

/** Zitadel's Actions v2 webhook, read from the header Zitadel signs it in. */
export const zitadelEventVerifier = (
  actions: ZitadelActions,
): ProviderEventVerifier => ({
  verify: (rawBody, headers) =>
    actions.verifyEvent(rawBody, headers[ACTION_SIGNATURE_HEADER]).pipe(
      Effect.map(({ subject, revokesSessions }) => ({
        subject,
        revokesSessions,
      })),
    ),
});

/** The user directory, over Zitadel's management API. */
export const zitadelDirectory = (
  management: ZitadelManagement,
): ProviderDirectory => ({
  name: PROVIDER,
  findUserIdByEmail: email =>
    management.findUserByEmail(email).pipe(Effect.map(user => user?.userId)),
  createHuman: human =>
    management.createHuman({ ...human, passwordChangeRequired: false }),
  // The instance's own template and hosted login: the mail links to the page
  // where the invitee sets a password, which is Zitadel's to serve (ADR 0016).
  // The human was just found or created, so the one refusal left is the
  // instance declining to invite a user who already set their credentials:
  // they can sign in, and there is nothing to send (ADR 0097).
  invite: userId =>
    management.createInviteCode(userId, { applicationName: 'r10c' }).pipe(
      Effect.as('sent' as const),
      Effect.catchTag('Declined', () =>
        Effect.succeed('already-active' as const),
      ),
    ),
});

/**
 * The public half of the signing key, read from this service's configuration
 * on each request and published through jose — which derives the set from the
 * public PEM alone, so no path here can reach the private half.
 */
export const PublicKeySetLayer = Layer.effect(
  PublicKeySetTag,
  Effect.map(ConfigurationRepositoryTag, store => ({
    jwks: () =>
      Effect.gen(function* () {
        const publicKeyPem = yield* store.in('jwt').getString('publicKey');
        const keyId = yield* store.in('jwt').getString('keyId');
        return (yield* Effect.tryPromise({
          try: () => publicJwks(publicKeyPem, keyId),
          // The PEM is configuration: one that will not export is a fault.
          catch: () => new Internal(),
        })) as unknown as PublicKeySetDocument;
      }),
  })),
);

/** Zitadel's three clients, bound to the identity-provider ports. */
export const ZitadelProviderPortsLayer = Layer.mergeAll(
  Layer.effect(
    OidcProviderTag,
    Effect.map(ZitadelOidcClientsTag, zitadelOidcProvider),
  ),
  Layer.effect(
    ProviderEventVerifierTag,
    Effect.map(ZitadelActionsTag, zitadelEventVerifier),
  ),
  Layer.effect(
    ProviderDirectoryTag,
    Effect.map(ZitadelManagementTag, zitadelDirectory),
  ),
);

/**
 * Everything the `authn/http` cell's routes need that this host decides: the
 * provider ports over Zitadel, the published key set, the development mailbox,
 * and whether the development surface is served at all.
 */
export const AuthnHostLayer = Layer.mergeAll(
  ZitadelProviderPortsLayer,
  PublicKeySetLayer,
  DevMailboxLayer,
  Layer.succeed(DevSurfaceEnabledTag, process.env.NODE_ENV !== 'production'),
);
