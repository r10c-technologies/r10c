import { permissionForEntity } from '@entifix/authz';
import {
  defineEntityApi,
  type EntityApiContext,
  type EntityApiRequest,
  RequestPrincipalTag,
  verbEndpoint,
} from '@entifix/business';
import { defineEndpoint, entityKey, implement, NotFound } from '@entifix/core';
import {
  Entitlement,
  OrganizationEntitlementTag,
} from '@r10c/business-ts-access-management';
import {
  AccountRepositoryTag,
  endCrossingsInto,
  ProviderDirectoryTag,
  ProviderUnavailable,
  provisionProviderHuman,
  RegisterInputTag,
  registerUserUCFactory,
} from '@r10c/business-ts-authn';
import {
  type AdminInvitationPayload,
  type EntitlementsPayload,
  type FiscalIdentityPayload,
  InviteAdminUC,
  type Invitee,
  InviteeHoldsAnotherRole,
  type OnboardingPayload,
  OnboardOrganizationUC,
  Organization,
  OrganizationFiscalIdentityTag,
  OrganizationPaymentLinkAcceptanceTag,
  OrganizationWhatsappNumberTag,
  type PaymentLinkAcceptancePayload,
  ReinstateOrganizationUC,
  SET_ENTITLEMENTS,
  SET_FISCAL_IDENTITY,
  SET_PAYMENT_LINK_ACCEPTANCE,
  SET_WHATSAPP_NUMBER,
  SetEntitlementsUC,
  SetFiscalIdentityUC,
  SetPaymentLinkAcceptanceUC,
  SetWhatsappNumberUC,
  type ShopAdmin,
  SuspendOrganizationUC,
  type SuspensionPayload,
  type WhatsappNumberPayload,
} from '@r10c/business-ts-party-management';
import { Effect, Schema } from 'effect';

/**
 * `POST /api/organization/:id/set-fiscal-identity` — the organization's own
 * `admin` states the NIT, legal name, regime and establishment its orders are
 * documented under (ADR 0078 §6). The use case refuses any organization but
 * the session's active one; the write re-announces it, so the published
 * vendor projection every checkout copies from follows.
 */
const setFiscalIdentity = verbEndpoint(SetFiscalIdentityUC, {
  guard: { kind: 'permission' },
  handler: (request: EntityApiRequest, context: EntityApiContext) =>
    SetFiscalIdentityUC.run({
      activeOrganizationId: context.principal?.organizationId,
      organizationId: String(request.params?.id),
      payload: request.payload as FiscalIdentityPayload,
    }),
});

/**
 * `POST /api/organization/:id/set-payment-link-acceptance` — the organization's
 * own `admin` says whether it takes payment by a link it sends the buyer
 * (ADR 0081 §1). The write re-announces it, so the checkout's `acceptsLink`
 * follows.
 */
const setPaymentLinkAcceptance = verbEndpoint(SetPaymentLinkAcceptanceUC, {
  guard: { kind: 'permission' },
  handler: (request: EntityApiRequest, context: EntityApiContext) =>
    SetPaymentLinkAcceptanceUC.run({
      activeOrganizationId: context.principal?.organizationId,
      organizationId: String(request.params?.id),
      payload: request.payload as PaymentLinkAcceptancePayload,
    }),
});

/**
 * `POST /api/organization/:id/set-whatsapp-number` — the organization's own
 * `admin` states the WhatsApp number its buyers may write to (#671). The write
 * re-announces it, so the published vendor's number follows.
 */
const setWhatsappNumber = verbEndpoint(SetWhatsappNumberUC, {
  guard: { kind: 'permission' },
  handler: (request: EntityApiRequest, context: EntityApiContext) =>
    SetWhatsappNumberUC.run({
      activeOrganizationId: context.principal?.organizationId,
      organizationId: String(request.params?.id),
      payload: request.payload as WhatsappNumberPayload,
    }),
});

/**
 * Turn an address into the account a shop's admin signs in with (ADR 0097):
 * adopt the account that holds it, when that account is an `admin`, or
 * register one through the only path that creates a user. Someone holding
 * another role is refused rather than promoted: making a person an admin is a
 * decision about them, never a side effect of inviting them.
 */
const admitAdmin =
  (actorRoles: readonly string[]) => (email: string, displayName: string) =>
    Effect.gen(function* () {
      const accounts = yield* AccountRepositoryTag;
      const existing = yield* accounts.findByIdentifier(email);
      if (existing !== null) {
        if (existing.role !== 'admin') {
          return yield* new InviteeHoldsAnotherRole({ role: existing.role });
        }
        return {
          userId: String(existing.id),
          fullName: existing.displayName ?? displayName,
        } satisfies ShopAdmin;
      }
      const subject = yield* registerUserUCFactory().pipe(
        Effect.provideService(RegisterInputTag, {
          displayName,
          identifiers: [{ type: 'email', value: email }],
          role: 'admin',
          actorRoles,
        }),
      );
      return { userId: String(subject.userId), fullName: displayName };
    });

/**
 * The provider's half, after the unit committed and in a fixed order, with no
 * saga (ADR 0016): hold a human for the account, then ask the provider to mail
 * the invitation. A failure here leaves a shop whose admin cannot sign in yet,
 * visible on the record, and `invite-admin` with the same address repairs it.
 * Someone who already set their credentials is sent nothing: the answer says
 * `already-active`, and they sign in to the new shop as they are.
 */
const welcome = (userId: string, invitee: Invitee) =>
  Effect.gen(function* () {
    const directory = yield* ProviderDirectoryTag;
    const providerUserId = yield* provisionProviderHuman(
      yield* AccountRepositoryTag,
      directory,
      { userId, ...invitee },
    );
    return yield* directory
      .invite(providerUserId)
      .pipe(Effect.mapError(() => new ProviderUnavailable()));
  });

const rolesOf = (context: EntityApiContext) => context.principal?.roles ?? [];

/**
 * `POST /api/organization/onboard` — the operator opens a shop: its record,
 * its modules and its first admin in one unit, then the invitation
 * (ADR 0097).
 */
const onboard = verbEndpoint(OnboardOrganizationUC, {
  guard: { kind: 'permission' },
  handler: (request: EntityApiRequest, context: EntityApiContext) =>
    Effect.gen(function* () {
      const payload = request.payload as OnboardingPayload;
      const { invitee, ...opened } = yield* OnboardOrganizationUC.run({
        payload,
        admitAdmin: admitAdmin(rolesOf(context)),
      });
      const invitation = yield* welcome(opened.adminUserId, invitee);
      return { ...opened, invitation };
    }),
});

/**
 * `POST /api/organization/:id/set-entitlements` — the modules a shop has. Its
 * members' sessions end, so the next one carries the new ceiling.
 */
const setEntitlements = verbEndpoint(SetEntitlementsUC, {
  guard: { kind: 'permission' },
  handler: (request: EntityApiRequest) =>
    SetEntitlementsUC.run({
      organizationId: String(request.params?.id),
      payload: request.payload as EntitlementsPayload,
    }),
});

/**
 * `POST /api/organization/:id/suspend` — the shop stops selling and its
 * members are signed out; the reason stays on the record. Every operator
 * crossing open into it ends too (ADR 0012): a shop that may not open a
 * session of its own keeps nobody else's open either.
 */
const suspend = verbEndpoint(SuspendOrganizationUC, {
  guard: { kind: 'permission' },
  handler: (request: EntityApiRequest) =>
    SuspendOrganizationUC.run({
      organizationId: String(request.params?.id),
      payload: request.payload as SuspensionPayload,
    }).pipe(
      Effect.tap(() =>
        endCrossingsInto(String(request.params?.id), 'suspension'),
      ),
    ),
});

/** `POST /api/organization/:id/reinstate` — a suspended shop sells again. */
const reinstate = verbEndpoint(ReinstateOrganizationUC, {
  guard: { kind: 'permission' },
  handler: (request: EntityApiRequest) =>
    ReinstateOrganizationUC.run({
      organizationId: String(request.params?.id),
    }),
});

/**
 * `POST /api/organization/:id/invite-admin` — another admin for the shop, or
 * the same one invited again, which is how an invitation that never landed is
 * repaired.
 */
const inviteAdmin = verbEndpoint(InviteAdminUC, {
  guard: { kind: 'permission' },
  handler: (request: EntityApiRequest, context: EntityApiContext) =>
    Effect.gen(function* () {
      const payload = request.payload as AdminInvitationPayload;
      const { invitee, ...invited } = yield* InviteAdminUC.run({
        organizationId: String(request.params?.id),
        payload,
        admitAdmin: admitAdmin(rolesOf(context)),
      });
      const invitation = yield* welcome(invited.adminUserId, invitee);
      return { ...invited, invitation };
    }),
});

/**
 * An organization's endpoints: the operator lists and reads every shop
 * (`party-management:organization:read`, held by `super-admin` alone) and
 * runs its lifecycle verbs; a shop's own `admin` reaches only the three
 * settings verbs, each scoped to the session's active organization. Nothing
 * saves an `Organization` generically — every change is a verb.
 */
export const organizationApi = defineEntityApi(
  Organization,
  entityKey(Organization, 'organization'),
  {
    verbs: ['list', 'get'],
    guard: { kind: 'permission' },
    useCases: [
      setFiscalIdentity,
      setPaymentLinkAcceptance,
      setWhatsappNumber,
      onboard,
      setEntitlements,
      suspend,
      reinstate,
      inviteAdmin,
    ],
  },
);

const FiscalIdentityBody = Schema.Struct({
  taxId: Schema.String,
  legalName: Schema.String,
  taxRegime: Schema.String,
  establishmentCode: Schema.String,
});

/**
 * `GET /api/organization/:id/fiscal-identity` — what the form shows before the
 * organization edits it. Guarded by the verb's own permission, because the
 * only reader is the person who may change it, and answered `NotFound` for
 * any organization but the caller's active one, as the verb is.
 */
const readFiscalIdentity = defineEndpoint({
  name: 'organization-fiscal-identity',
  method: 'GET',
  path: '/api/organization/:id/fiscal-identity',
  params: { id: Schema.String },
  success: Schema.Struct({
    id: Schema.String,
    fiscal: Schema.NullOr(FiscalIdentityBody),
  }),
  errors: [NotFound],
  guard: { kind: 'permission', permission: SET_FISCAL_IDENTITY },
});

/**
 * `GET /api/organization/:id/payment-link-acceptance` — what the toggle shows
 * before the organization changes it, guarded and scoped as its verb is.
 */
const readPaymentLinkAcceptance = defineEndpoint({
  name: 'organization-payment-link-acceptance',
  method: 'GET',
  path: '/api/organization/:id/payment-link-acceptance',
  params: { id: Schema.String },
  success: Schema.Struct({ id: Schema.String, accepts: Schema.Boolean }),
  errors: [NotFound],
  guard: { kind: 'permission', permission: SET_PAYMENT_LINK_ACCEPTANCE },
});

/**
 * `GET /api/organization/:id/whatsapp-number` — what the form shows before the
 * organization changes it, guarded and scoped as its verb is.
 */
const readWhatsappNumber = defineEndpoint({
  name: 'organization-whatsapp-number',
  method: 'GET',
  path: '/api/organization/:id/whatsapp-number',
  params: { id: Schema.String },
  success: Schema.Struct({ id: Schema.String, number: Schema.String }),
  errors: [NotFound],
  guard: { kind: 'permission', permission: SET_WHATSAPP_NUMBER },
});

/**
 * `GET /api/entitlement` — the modules the caller's active organization is
 * provisioned for, read from the store now rather than from the token, which
 * states them as they stood at sign-in (ADR 0096). Narrowed to the caller,
 * never named by them (ADR 0053): there is no id to get wrong, and a session
 * acting for no organization is answered `NotFound`.
 */
const readEntitlement = defineEndpoint({
  name: 'entitlement',
  method: 'GET',
  path: '/api/entitlement',
  success: Schema.Struct({
    organizationId: Schema.String,
    domains: Schema.Array(Schema.String),
  }),
  errors: [NotFound],
  guard: {
    kind: 'permission',
    permission: permissionForEntity(Entitlement, 'read'),
  },
});

/**
 * `GET /api/organization/:id/entitlement` — the modules any shop has, for the
 * operator's form that changes them. Guarded by that verb's own permission:
 * the only reader is the person who may change it (ADR 0097).
 */
const readShopEntitlement = defineEndpoint({
  name: 'organization-entitlement',
  method: 'GET',
  path: '/api/organization/:id/entitlement',
  params: { id: Schema.String },
  success: Schema.Struct({
    organizationId: Schema.String,
    domains: Schema.Array(Schema.String),
  }),
  errors: [NotFound],
  guard: { kind: 'permission', permission: SET_ENTITLEMENTS },
});

export const organizationEndpoints = [
  implement(readEntitlement, () =>
    Effect.gen(function* () {
      const { organizationId } = yield* RequestPrincipalTag;
      if (organizationId === undefined || organizationId === null) {
        return yield* Effect.fail(new NotFound({ entity: 'organization' }));
      }
      const entitlement = yield* OrganizationEntitlementTag;
      return {
        organizationId,
        domains: yield* entitlement.domainsOf(organizationId),
      };
    }),
  ),
  implement(readShopEntitlement, ({ params }) =>
    Effect.gen(function* () {
      const entitlement = yield* OrganizationEntitlementTag;
      return {
        organizationId: params.id,
        domains: yield* entitlement.domainsOf(params.id),
      };
    }),
  ),
  implement(readFiscalIdentity, ({ params }) =>
    Effect.gen(function* () {
      const principal = yield* RequestPrincipalTag;
      if (principal.organizationId !== params.id) {
        return yield* Effect.fail(new NotFound({ entity: 'organization' }));
      }
      const identities = yield* OrganizationFiscalIdentityTag;
      const fiscal = yield* identities.get(params.id);
      return { id: params.id, fiscal: fiscal ?? null };
    }),
  ),
  implement(readPaymentLinkAcceptance, ({ params }) =>
    Effect.gen(function* () {
      const principal = yield* RequestPrincipalTag;
      if (principal.organizationId !== params.id) {
        return yield* Effect.fail(new NotFound({ entity: 'organization' }));
      }
      const acceptance = yield* OrganizationPaymentLinkAcceptanceTag;
      return { id: params.id, accepts: yield* acceptance.get(params.id) };
    }),
  ),
  implement(readWhatsappNumber, ({ params }) =>
    Effect.gen(function* () {
      const principal = yield* RequestPrincipalTag;
      if (principal.organizationId !== params.id) {
        return yield* Effect.fail(new NotFound({ entity: 'organization' }));
      }
      const numbers = yield* OrganizationWhatsappNumberTag;
      return { id: params.id, number: yield* numbers.get(params.id) };
    }),
  ),
] as const;
