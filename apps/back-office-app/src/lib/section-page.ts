import { redirect } from 'next/navigation';

import { sectionLanding } from './nav';
import { navPrincipal } from './nav-principal';

/**
 * A section root's page: `/catalog`, `/settlement` and the rest name no
 * screen, but every breadcrumb is a link and the section's crumb led to a 404
 * (MVP pre-flight, #697). It sends the caller to the first screen of the
 * section their sidebar shows, or to the dashboard.
 */
export const sectionPage = (root: string) =>
  async function SectionPage(): Promise<never> {
    redirect(sectionLanding(await navPrincipal(), root));
  };
