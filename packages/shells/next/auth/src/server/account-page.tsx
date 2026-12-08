import { AccountView } from '../client/account-view';
import { loadPrincipal } from './principal';
import { sessionProfile } from './session-profile';

/**
 * `/account` — the signed-in user's own profile. Reachable by any session, not
 * just an administrative one.
 */
export async function AccountPage() {
  const principal = await loadPrincipal();
  const profile = principal === null ? {} : await sessionProfile();
  return <AccountView principal={principal} profile={profile} />;
}
