import { MODULES } from '@r10c/business-ts-authz-grants';

import { ModulesView } from '../client/modules-view';
import { authorizationHeader, loadPrincipal } from './principal';
import { AUTH_SERVICE_URL } from './session';

/** Where a module stands for the active organization (ADR 0096). */
export type ModuleStatus = 'ready' | 'unreachable' | 'not-provisioned';

export interface ModuleRow {
  readonly domain: string;
  readonly status: ModuleStatus;
}

/**
 * How long one readiness probe may take before its module reads as not
 * answering. Short, because the page waits for the slowest: a service that is
 * down must cost the screen two seconds, not a request timeout.
 */
export const PROBE_TIMEOUT_MS = 2000;

/**
 * Every module in `MODULES` order: one the organization is not provisioned
 * for says so, and one it is reads as its deployment's readiness — probed
 * here, server-side, so no browser learns a service's address. A probe that
 * fails or a deployment with no origin is "not answering", never an error
 * page: the screen's job is to say which part is down.
 */
export const moduleRows = async (
  domains: readonly string[],
  origins: Readonly<Record<string, string>>,
  probe: (url: string) => Promise<boolean>,
): Promise<readonly ModuleRow[]> =>
  Promise.all(
    MODULES.map(async ({ domain, deployment }): Promise<ModuleRow> => {
      if (!domains.includes(domain)) {
        return { domain, status: 'not-provisioned' };
      }
      const origin = origins[deployment];
      const ready =
        origin !== undefined &&
        (await probe(`${origin}/api/health/ready`).catch(() => false));
      return { domain, status: ready ? 'ready' : 'unreachable' };
    }),
  );

/** A readiness probe over `fetch`, bounded by {@link PROBE_TIMEOUT_MS}. */
export const probeReady = (url: string): Promise<boolean> =>
  fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  }).then(response => response.ok);

/**
 * The organization's modules, read live from auth-service rather than from
 * the token, which states them as they stood at sign-in. `undefined` for a
 * failed read — no permission, no active organization, or auth-service
 * unreachable.
 */
export const readEntitledDomains = async (): Promise<
  readonly string[] | undefined
> => {
  const organizationId = (await loadPrincipal())?.organizationId ?? undefined;
  if (organizationId === undefined) return undefined;
  const res = await fetch(`${AUTH_SERVICE_URL}/api/entitlement`, {
    headers: await authorizationHeader(),
    cache: 'no-store',
  }).catch(() => undefined);
  if (res === undefined || !res.ok) return undefined;
  // A body that is not the list is a failed read, never "subscribed to
  // nothing": the screen must not tell a shop it lost its modules.
  const body = (await res.json().catch(() => undefined)) as
    { domains?: unknown } | undefined;
  return Array.isArray(body?.domains)
    ? body.domains.filter(
        (domain): domain is string => typeof domain === 'string',
      )
    : undefined;
};

/**
 * `/account/modules` — the first Consultas screen (ADR 0033, ADR 0096): which
 * modules the active organization is provisioned for, and whether each one's
 * service is answering. It writes nothing.
 *
 * The service origins are the host's to pass: each belongs to its own domain
 * shell, and one shell never imports another (ADR 0077).
 */
export async function ModulesPage({
  origins,
}: {
  /** Each module's service origin, by deployment name. */
  readonly origins: Readonly<Record<string, string>>;
}) {
  const domains = await readEntitledDomains();
  const rows =
    domains === undefined
      ? undefined
      : await moduleRows(domains, origins, probeReady);
  return <ModulesView rows={rows} />;
}
