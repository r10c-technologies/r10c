import { makeStaticPolicyDecision, type PolicyDecision } from '@entifix/authz';

import { ROLE_PERMISSIONS } from './role-permissions';

/**
 * The one write a `read` crossing may still make: leaving it. Without it the
 * operator inside a read-only crossing could not get out but by waiting.
 */
const LEAVING = { resource: 'authn:crossing', action: 'end' } as const;

/**
 * r10c's policy: the grant table, read through an operator's crossing
 * (ADR 0012).
 *
 * An acting session carries its mark to every decision (entifix ADR 0039),
 * and r10c gives the mark its meaning here, once, for every service: a `read`
 * crossing is refused every action but `read` — fail-closed, so a `POST` that
 * only reads, such as opening a receipt, is refused too — and the verb that
 * ends it. An `act` crossing is the grant table as it stands. Any other mode
 * is refused outright: a mark this policy does not know is not a licence.
 *
 * Bound wherever the grant table is (`fleetPolicyLayer`, config-service,
 * every service e2e double), so the guard, `$metadata` and a record's verbs
 * all decide alike and a screen never offers a write the service refuses.
 */
export const makeFleetPolicyDecision = (
  table = ROLE_PERMISSIONS,
): PolicyDecision => {
  const grants = makeStaticPolicyDecision(table);
  return {
    decide: request => {
      const mode = request.subject.acting?.mode;
      if (mode === undefined || mode === 'act') return grants.decide(request);
      if (mode !== 'read') return false;
      const leaving =
        request.resource === LEAVING.resource &&
        request.action === LEAVING.action;
      return (request.action === 'read' || leaving) && grants.decide(request);
    },
  };
};
