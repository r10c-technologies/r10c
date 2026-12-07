/**
 * The organization statuses in which a shop is closed (ADR 0097): it opens no
 * session, sells nothing on the storefront, and its announcement says
 * `suspended`. `archived` is unreached today and closed alike.
 */
export const CLOSED_ORGANIZATION_STATUSES: readonly string[] = [
  'suspended',
  'archived',
];

/** Whether a stored organization status closes the shop. */
export const isClosedOrganization = (status: unknown): boolean =>
  typeof status === 'string' && CLOSED_ORGANIZATION_STATUSES.includes(status);
