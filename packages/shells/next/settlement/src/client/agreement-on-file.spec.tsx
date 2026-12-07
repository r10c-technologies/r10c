import { EntityRepositoryTag } from '@entifix/business';
import { Unavailable } from '@entifix/core';
import { EntifixQueryProvider } from '@entifix/react-integration';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { Agreement } from '@r10c/business-ts-settlement-management';
import { settledWriter } from '@r10c/testing-cells/writer';
import { renderHook, waitFor } from '@testing-library/react';
import { Context, Effect } from 'effect';
import type { PropsWithChildren } from 'react';
import { describe, expect, it } from 'vitest';

import { useAgreementOnFile } from './agreement-on-file.js';
import type { SettlementAdapters } from './client-types.js';
import { SettlementProvider } from './settlement-context.js';

const agreementFor = (vendorId: string) => {
  const agreement = new Agreement();
  agreement.id = `agreement-${vendorId}`;
  agreement.vendorId = vendorId;
  return agreement;
};

const wrapper = (agreements: Agreement[], failing = false) => {
  const repository = makeInMemoryEntityRepository(agreements);
  const rest = Context.make(
    EntityRepositoryTag,
    failing
      ? {
          ...repository,
          load: () =>
            Effect.fail(new Unavailable({ dependency: 'settlement' })),
        }
      : repository,
  );
  const empty = Context.make(
    EntityRepositoryTag,
    makeInMemoryEntityRepository([]),
  );
  const adapters = {
    agreementRest: rest,
    agreementWriter: settledWriter(rest),
    commissionEntryRest: empty,
    settlementRunRest: empty,
    vendorPayoutRest: empty,
  } as unknown as SettlementAdapters;
  return function Wrapper({ children }: PropsWithChildren) {
    return (
      <EntifixQueryProvider>
        <SettlementProvider adapters={adapters}>{children}</SettlementProvider>
      </EntifixQueryProvider>
    );
  };
};

describe('useAgreementOnFile', () => {
  it('says whether the vendor has terms on file, once read', async () => {
    const withTerms = renderHook(() => useAgreementOnFile('org-1'), {
      wrapper: wrapper([agreementFor('org-1')]),
    });
    expect(withTerms.result.current).toBeUndefined();
    await waitFor(() => expect(withTerms.result.current).toBe(true));

    const without = renderHook(() => useAgreementOnFile('org-2'), {
      wrapper: wrapper([agreementFor('org-1')]),
    });
    await waitFor(() => expect(without.result.current).toBe(false));
  });

  it('says nothing when the terms could not be read', async () => {
    const failed = renderHook(() => useAgreementOnFile('org-1'), {
      wrapper: wrapper([agreementFor('org-1')], true),
    });
    // Long enough for the read to have failed; it never turns into "none".
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(failed.result.current).toBeUndefined();
  });
});
