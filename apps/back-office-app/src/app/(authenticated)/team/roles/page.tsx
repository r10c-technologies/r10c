'use client';

import { RoleListPage } from '@r10c/shells-next-auth';

/** Roles: the shop's own, and what each grants (ADR 0098). A static segment, ahead of `[slug]`. */
function RolesPage() {
  return <RoleListPage />;
}

export default RolesPage;
