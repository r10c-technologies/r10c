import { type ActingMark, actingMarkOf, type EnumTone } from '@entifix/core';

/**
 * What an operator's crossing into one shop may do (ADR 0012): `read` looks
 * and changes nothing, `act` may also write. Each is opened by its own verb,
 * so each is its own grant — `read` is the operator's, `act` nobody's by name.
 */
export const CrossingModes = ['read', 'act'] as const;
export type CrossingMode = (typeof CrossingModes)[number];

/** Whether a crossing still holds a session. */
export const CrossingStatuses = ['open', 'ended'] as const;
export type CrossingStatus = (typeof CrossingStatuses)[number];

/** An open crossing reads as a warning: someone is inside a shop right now. */
export const CrossingStatusTones = {
  open: 'warning',
  ended: 'neutral',
} as const satisfies Readonly<Partial<Record<CrossingStatus, EnumTone>>>;

/**
 * How a crossing ended: the operator left, its time ran out, or the shop was
 * suspended while it was open.
 */
export const CrossingEndings = ['operator', 'expiry', 'suspension'] as const;
export type CrossingEnding = (typeof CrossingEndings)[number];

/**
 * The session attribute an acting session carries, and the claim its token
 * is signed with (entifix ADR 0039). Read back from a session record's
 * `attributes`, which are untrusted shapes at this layer.
 */
export const ACTING_ATTRIBUTE = 'acting';

/** The acting mark a session's attributes hold, or `undefined`. */
export const actingOf = (
  attributes: Readonly<Record<string, unknown>> | undefined,
): ActingMark | undefined => actingMarkOf(attributes?.[ACTING_ATTRIBUTE]);
