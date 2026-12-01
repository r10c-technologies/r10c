import type { Unavailable } from '@entifix/core';
import { Context, type Effect } from 'effect';

/** One statement mail to a vendor's customer: a plain-text body and an HTML one. */
export interface StatementMail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/**
 * How sales-management hands a customer their statement by mail (ADR 0088
 * §9). Sends one message or fails `Unavailable`: the vendor sees the refusal
 * and asks again, under a new key.
 */
export interface StatementMailer {
  readonly send: (mail: StatementMail) => Effect.Effect<void, Unavailable>;
}

export class StatementMailerTag extends Context.Service<
  StatementMailerTag,
  StatementMailer
>()('StatementMailerTag') {}

/**
 * The name a vendor sells under, as the storefront shows it — read from the
 * published vendor projection (ADR 0061), so a statement names the seller the
 * customer knows. `undefined` when it cannot be read: a statement is still
 * worth sending without it, so this never fails.
 */
export interface VendorNames {
  readonly nameOf: (vendorId: string) => Effect.Effect<string | undefined>;
}

export class VendorNamesTag extends Context.Service<
  VendorNamesTag,
  VendorNames
>()('VendorNamesTag') {}
