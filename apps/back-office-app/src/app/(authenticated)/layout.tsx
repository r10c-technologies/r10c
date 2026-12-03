import type { ReactNode } from 'react';

import { isBuyerOnly } from '../../lib/buyer-session';
import { BackOfficeChrome } from '../../lib/chrome';
import { navPrincipal } from '../../lib/nav-principal';
import { StoreAccountNotice } from '../../lib/store-account-notice';

/**
 * The chrome for every page that needs a session and nothing more — home, the
 * catalog, system management and the workspace. `/workspace` renders
 * `WorkspaceShell` inside it, which is only a tab strip + body (no sidebar or
 * top bar of its own), so nesting never doubles the chrome.
 *
 * The cookie check has already happened in the proxy. Per-route authorization
 * is the services' job; what this group does not do is demand a back-office
 * permission, which is what separates it from `(back-office)`.
 */
export default async function AuthenticatedLayout({
  children,
}: {
  children: ReactNode;
}) {
  // A storefront session (ADR 0093) holds a buyer's scope and nothing here.
  if (isBuyerOnly(await navPrincipal())) return <StoreAccountNotice />;
  return <BackOfficeChrome>{children}</BackOfficeChrome>;
}
