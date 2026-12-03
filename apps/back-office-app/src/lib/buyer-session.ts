import { isBuyerSession } from '@r10c/business-ts-authz-grants';

import type { NavPrincipal } from './nav-principal';

/**
 * A session the storefront opened (ADR 0093). The back office has nothing for
 * it, and saying so beats an empty workspace that looks broken. Navigation
 * filtering, never a decision: every service still checks its own grant.
 */
export const isBuyerOnly = (principal: NavPrincipal): boolean =>
  isBuyerSession(principal);
