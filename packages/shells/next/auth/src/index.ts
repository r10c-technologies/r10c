/**
 * The auth shell's **client** surface: the pages a host mounts as route files.
 *
 * `AccountPage` is deliberately absent — it is a server component that awaits
 * `loadPrincipal`, so it ships from `./server` with everything else that reads
 * `next/headers`.
 */
export { SecurityPage } from './client/account-security-page';
export { SecurityView } from './client/account-security-view';
export { SessionsPage } from './client/account-sessions-page';
export { type SessionRow, SessionsView } from './client/account-sessions-view';
export { AccountView } from './client/account-view';
export { ActingBanner } from './client/crossings/acting-banner';
export {
  crossingCrud,
  CrossingListPage,
  CROSSINGS_PATH,
  CrossingSingleViewPage,
} from './client/crossings/crossing-crud';
export {
  CHOOSE_ORGANIZATION_EVENT,
  type MembershipRow,
  OrganizationDialogsProvider,
  OrganizationSwitcherButton,
  requestOrganizationChoice,
  useOrganizationDialogs,
} from './client/organization-dialogs';
export { OnboardingPage } from './client/organizations/onboarding-page';
export {
  makeOrganizationCrud,
  ONBOARDING_PATH,
  ORGANIZATIONS_PATH,
  ReadinessItem,
} from './client/organizations/organization-crud';
export { refreshSession } from './client/refresh-session';
export { SignOutButton } from './client/sign-out-button';
export {
  membershipCrud,
  MembershipListPage,
  MembershipSingleViewPage,
  STAFF_INVITATION_PATH,
  TEAM_PATH,
} from './client/team/membership-crud';
export {
  roleCrud,
  RoleListPage,
  ROLES_PATH,
  RoleSingleViewPage,
} from './client/team/role-crud';
export { StaffInvitationPage } from './client/team/staff-invitation-page';
export { useAsyncResource } from './client/use-async-resource';
export { useUsers } from './client/use-users';
export { UsersPage } from './client/user-list-page';
export { NewUserPage } from './client/user-new-page';
export { UserSessionsPanel } from './client/user-sessions-panel';
export { UserDetailPage } from './client/user-single-page';
export type { Principal, Profile } from './principal-types';
