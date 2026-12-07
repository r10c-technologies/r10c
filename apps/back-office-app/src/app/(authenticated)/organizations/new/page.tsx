'use client';

import { OnboardingPage } from '@r10c/shells-next-auth';

/**
 * Open a shop. A static segment, so Next resolves it ahead of the sibling
 * `[slug]` and `new` is never read as a record id.
 */
function NewOrganizationPage() {
  return <OnboardingPage />;
}

export default NewOrganizationPage;
