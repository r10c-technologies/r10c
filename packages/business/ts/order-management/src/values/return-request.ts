import { Schema } from 'effect';

export {
  type ReturnRequestReason,
  ReturnRequestReasons,
} from '@r10c/business-ts-order-contracts';

/**
 * Where a request stands; only `requested` is open. `lapsed` is an accepted
 * request whose return did not go through — its refund refused, or its
 * pickup never received (ADR 0090 §5) — so the buyer may ask again.
 */
export const ReturnRequestStatuses = [
  'requested',
  'accepted',
  'declined',
  'withdrawn',
  'lapsed',
] as const;
export type ReturnRequestStatus = (typeof ReturnRequestStatuses)[number];

export const ReturnRequestStatusTones = {
  requested: 'warning',
  accepted: 'success',
  declined: 'danger',
} as const;

/**
 * How accepted goods come back (ADR 0090 §3): the buyer brings them, or a
 * courier collects them and the refund waits for them to arrive.
 */
export const ReturnModes = ['counter', 'pickup'] as const;
export type ReturnMode = (typeof ReturnModes)[number];

/** A line a buyer asks to return: which, and how much of it. */
export const ReturnRequestLineSchema = Schema.Struct({
  itemIndex: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  quantity: Schema.Int.check(Schema.isGreaterThan(0)),
});
export type ReturnRequestLineInput = typeof ReturnRequestLineSchema.Type;
