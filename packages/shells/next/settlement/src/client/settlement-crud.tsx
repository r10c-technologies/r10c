'use client';

import type { EntityCrud } from '@entifix/next-shell';
import { makeEntityCrud } from '@entifix/next-shell';
import {
  Agreement,
  CommissionEntry,
  SettlementRun,
  VendorPayout,
} from '@r10c/business-ts-settlement-management';

import {
  AGREEMENT_SURFACE,
  COMMISSION_ENTRY_SURFACE,
  SETTLEMENT_RUN_SURFACE,
  VENDOR_PAYOUT_SURFACE,
} from '../settlement-surfaces';
import { AGREEMENT_COLUMNS } from './agreement-columns';
import { AgreementSingleViewClientPage } from './agreement-single-view';
import { DISBURSEMENT_FORM, DisbursementForm } from './payout-forms';
import { useSettlementAdapters } from './settlement-context';
import { useSettlementListView } from './settlement-reader';

/**
 * The three generated screens.
 *
 * ⚠️ **None of them declares a read-only flag, and none should.** No role holds
 * a write on a commission entry, a run or a payout — a fold produces all three
 * and nobody authors them — so the served descriptor withholds Save on its own.
 * A payout's one verb, `disburse`, is offered the same way.
 * Read-only is a fact the server states, never one a screen sets
 * ([ADR 0033](../../../../../docs/adr/0033-the-screen-taxonomy.md)).
 */
export const commissionEntryCrud: EntityCrud<CommissionEntry> = makeEntityCrud(
  CommissionEntry,
  {
    useAdapters: useSettlementAdapters,
    basePath: COMMISSION_ENTRY_SURFACE.basePath,
    catalogKey: COMMISSION_ENTRY_SURFACE.entityKey,
    repository: 'commissionEntryRest',
    hiddenFields: ['id'],
    metadata: 'metadata',
    useListView: () =>
      useSettlementListView(COMMISSION_ENTRY_SURFACE.entityKey),
  },
);

export const settlementRunCrud: EntityCrud<SettlementRun> = makeEntityCrud(
  SettlementRun,
  {
    useAdapters: useSettlementAdapters,
    basePath: SETTLEMENT_RUN_SURFACE.basePath,
    catalogKey: SETTLEMENT_RUN_SURFACE.entityKey,
    repository: 'settlementRunRest',
    hiddenFields: ['id'],
    metadata: 'metadata',
  },
);

export const vendorPayoutCrud: EntityCrud<VendorPayout> = makeEntityCrud(
  VendorPayout,
  {
    useAdapters: useSettlementAdapters,
    basePath: VENDOR_PAYOUT_SURFACE.basePath,
    catalogKey: VENDOR_PAYOUT_SURFACE.entityKey,
    repository: 'vendorPayoutRest',
    hiddenFields: ['id'],
    metadata: 'metadata',
    // `disburse`, offered by the served descriptor to whoever is granted it
    // while the payout is owed (ADR 0058 §9).
    useCases: 'vendorPayoutUseCases',
    verbForms: { [DISBURSEMENT_FORM]: DisbursementForm },
    useListView: () => useSettlementListView(VENDOR_PAYOUT_SURFACE.entityKey),
  },
);

/**
 * The agreement, whose **list is generated and whose record page is not**.
 *
 * The split is exactly as wide as it has to be. A list renders cells from
 * metadata and a map member is simply a column nobody reads; a form renders
 * *inputs*, and there is no input for a map. So `makeEntityCrud` supplies
 * `ListPage` and {@link AgreementSingleViewClientPage} replaces `SingleViewPage`
 * — and the workspace registry, which spreads a crud's two pages into a tab
 * kind, needs no special case for it.
 */
const generatedAgreementCrud = makeEntityCrud(Agreement, {
  useAdapters: useSettlementAdapters,
  basePath: AGREEMENT_SURFACE.basePath,
  catalogKey: AGREEMENT_SURFACE.entityKey,
  repository: 'agreementRest',
  write: 'agreementWriter',
  // Hidden from the generated form, which would write `NaN` over the rate map;
  // the record page edits it with its own control.
  hiddenFields: ['id', 'channelCommissionBasisPoints'],
  // The list reads both rates as percentages: the generic cell printed the
  // map as `[object Object]` and a merchant reads 8 %, not 800 (#785).
  columns: AGREEMENT_COLUMNS,
  metadata: 'metadata',
  useListView: () => useSettlementListView(AGREEMENT_SURFACE.entityKey),
});

export const agreementCrud: EntityCrud<Agreement> = {
  ...generatedAgreementCrud,
  SingleViewPage: AgreementSingleViewClientPage,
};

/** Definiciones, and Operaciones — the two tiers this shell contributes. */
export const SETTLEMENT_MASTER_CRUDS = [agreementCrud] as const;

export const SETTLEMENT_OPERATION_CRUDS = [
  commissionEntryCrud,
  settlementRunCrud,
  vendorPayoutCrud,
] as const;

export const AgreementListClientPage = agreementCrud.ListPage;
export const AgreementSingleViewPage = agreementCrud.SingleViewPage;
export const CommissionEntryListClientPage = commissionEntryCrud.ListPage;
export const CommissionEntrySingleViewClientPage =
  commissionEntryCrud.SingleViewPage;
export const SettlementRunListClientPage = settlementRunCrud.ListPage;
export const SettlementRunSingleViewClientPage =
  settlementRunCrud.SingleViewPage;
export const VendorPayoutListClientPage = vendorPayoutCrud.ListPage;
export const VendorPayoutSingleViewClientPage = vendorPayoutCrud.SingleViewPage;
