'use client';

import { CustomerStatementPrint } from '@r10c/shells-next-sales';
import { useParams } from 'next/navigation';

/** A customer's statement for paper, opened from their record page. */
function CustomerStatementPrintPage() {
  const { slug } = useParams<{ slug: string }>();
  return <CustomerStatementPrint customerId={decodeURIComponent(slug)} />;
}

export default CustomerStatementPrintPage;
