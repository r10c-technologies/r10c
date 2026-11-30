import type { EnumTone } from '@entifix/core';

/**
 * Whether a vendor still sells to a customer by name. A customer is
 * referenced by every order and account movement written for them, so one the
 * vendor stops dealing with is retired rather than deleted: their statement
 * stays readable, and a balance they still owe stays collectable.
 */
export const CustomerStatuses = ['active', 'retired'] as const;

export type CustomerStatus = (typeof CustomerStatuses)[number];

export const CustomerStatusTones = {
  active: 'success',
} as const satisfies Readonly<Partial<Record<CustomerStatus, EnumTone>>>;

export const isCustomerStatus = (value: unknown): value is CustomerStatus =>
  typeof value === 'string' &&
  (CustomerStatuses as readonly string[]).includes(value);
