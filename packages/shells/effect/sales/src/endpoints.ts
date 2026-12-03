import { endpointGroup, entityApi } from '@entifix/service-shell';
import {
  accountMovementApi,
  buyerLinkEndpoints,
  customerAccountApi,
  customerAccountEndpoints,
  customerApi,
  customerImportApi,
  salesChannelApi,
} from '@r10c/implementation-sales-management-http';
import { FLOW_RECIPES, flowCatalog } from '@r10c/shells-effect-flow-catalog';
import {
  fleetFailurePolicy,
  serviceBaseGroup,
} from '@r10c/shells-effect-service';

/**
 * The `sales` slice's endpoints, served as one `HttpApi` by `makeService`
 * ([ADR 0071](../../../../../docs/adr/0071-http-cells-hold-descriptors-and-the-slice-shell-builds-the-api.md)).
 * Health, `$service` and `$openapi` are added by the service runtime.
 *
 * **Every endpoint is authenticated and organization-scoped.** A vendor's
 * channels, customers and their accounts are tenant storage: no reader outside
 * the owning organization has any use for them
 * ([ADR 0024](../../../../../docs/adr/0024-selling-through-a-vendors-own-channel.md)).
 * A storefront buyer's links take the buyer's own session, narrowed to their
 * party (ADR 0093 §5). The account routes the checkout dispatches are
 * crossings and accept no session ([ADR 0088](../../../../../docs/adr/0088-a-vendors-customer-a-price-list-and-a-credit-account.md) §4).
 */
export const endpoints = [
  serviceBaseGroup({ service: '@r10c/sales-service', store: 'mongo' }),
  entityApi(salesChannelApi, {
    compositions: { recipes: FLOW_RECIPES, catalog: flowCatalog },
  }),
  entityApi(customerApi),
  entityApi(customerAccountApi),
  entityApi(customerImportApi),
  entityApi(accountMovementApi),
  endpointGroup('customer-accounts', ...customerAccountEndpoints),
  // A storefront buyer's own links and accounts, behind their own session,
  // and the coordinator's read of their terms (ADR 0093 §3–§5).
  endpointGroup('buyer-links', ...buyerLinkEndpoints),
] as const;

/** How this slice's endpoints answer and log a failure (ADR 0064). */
export const policy = fleetFailurePolicy;
