import type { ReferenceLabelRegistration } from '@entifix/business';
import { SettlementRun } from '@r10c/business-ts-settlement-management';

import { createClientAdapters } from './adapters/create-client-adapters';

/**
 * The settlement runs a payout's or a ledger line's `runId` points at, read
 * through this shell's `/api/settlement` adapter (entifix 0030).
 *
 * A run is named by its `period`, the text it is written with (#785), so a
 * payout or a ledger line reads "2026-11-16 – 2026-11-30" where its run is.
 *
 * Exported for the host to list, never for another shell (ADR 0077).
 */
export const SETTLEMENT_REFERENCE_LABELS: readonly ReferenceLabelRegistration[] =
  [[SettlementRun, createClientAdapters().settlementRunRest]];
