'use client';

import { type EntityRepositoryTag, loadUCFactory } from '@entifix/business';
import { useDataLoading } from '@entifix/react-integration';
import type { Agreement } from '@r10c/business-ts-settlement-management';

import { useSettlementAdapters } from './settlement-context';

/**
 * Whether a vendor has commission terms on file — `undefined` while it is
 * read, or when it could not be. A vendor without them sells, and settlement skips them, so the
 * operator opening a shop is shown it as something still to do (ADR 0097).
 * Read through the host's settlement proxy, narrowed upstream to whoever
 * asks: only an operator reads another vendor's agreement.
 */
export function useAgreementOnFile(vendorId: string): boolean | undefined {
  const adapters = useSettlementAdapters();
  const agreements = useDataLoading<Agreement, EntityRepositoryTag>({
    uc: loadUCFactory<Agreement>(),
    ctx: adapters.agreementRest,
    initialPageSize: 1,
    baseFiltering: {
      operator: 'and',
      values: [{ property: 'vendorId', operator: 'eq', value: vendorId }],
    },
    queryKey: ['agreement', 'on-file', vendorId],
  });
  // Unknown while read, and unknown when the read failed: an empty page from
  // a failure is not "no terms", and saying so would invite writing them twice.
  if (agreements.isLoading || agreements.error !== undefined) return undefined;
  return agreements.items.length > 0;
}
