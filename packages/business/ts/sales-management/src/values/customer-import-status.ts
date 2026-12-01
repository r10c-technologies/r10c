import type { EnumTone } from '@entifix/core';

/**
 * How a customer import ended: every row written, or some refused. A row is
 * one unit of work, so an import never ends half-written for one row and there
 * is no third state to report (ADR 0088 §8, as ADR 0084 §5).
 */
export const CustomerImportStatuses = ['completed', 'partial'] as const;

export type CustomerImportStatus = (typeof CustomerImportStatuses)[number];

export const CustomerImportStatusTones = {
  completed: 'success',
  partial: 'warning',
} as const satisfies Readonly<Record<CustomerImportStatus, EnumTone>>;
