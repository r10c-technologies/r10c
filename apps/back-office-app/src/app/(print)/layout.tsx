import type { ReactNode } from 'react';

/**
 * Pages laid out for paper (ADR 0088 §9): a session and nothing more, like
 * `(authenticated)`, but without the back office's chrome — what the browser
 * prints, or saves as PDF, is the page and only the page.
 *
 * The cookie check has already happened in the proxy, and the data behind the
 * page is guarded by the service it is read from, as every screen's is.
 */
export default function PrintLayout({ children }: { children: ReactNode }) {
  return (
    <main className="bg-surface p-m text-content print:p-0">{children}</main>
  );
}
