import { Effect } from 'effect';

import type { AccountMovement } from '../../entities/account-movement';
import { CustomerLedgerTag } from '../../ports/customer-ledger';
import { ReceivablesDialsTag, termDaysOf } from '../../ports/receivables-dials';
import {
  StatementMailerTag,
  VendorNamesTag,
} from '../../ports/statement-mailer';
import { isDebit } from '../../values/account-movement-kind';
import { overdueOf } from '../../values/aging';
import {
  closedPeriods,
  interestFor,
  interestMovementId,
  periodEnd,
} from '../../values/interest';
import { composeReminderMail } from '../../values/statement-mail';
import { customerOf } from './account-flows';

const DAY = 86_400_000;

/** What one account's review did. */
export interface AccountReview {
  /** Months of interest this pass posted; a replay is not counted. */
  readonly interestPosted: number;
  /** Whether a reminder was claimed and sent. */
  readonly reminded: boolean;
}

/** What a whole receivables pass did, and what it could not. */
export interface ReceivablesPass {
  readonly reviewed: number;
  readonly interestPosted: number;
  readonly reminded: number;
  readonly failed: ReadonlyArray<{
    readonly organizationId: string;
    readonly customerId: string;
    readonly failure: unknown;
  }>;
}

const NOTHING: AccountReview = { interestPosted: 0, reminded: false };

/**
 * One account's receivables at `asOf` (ADR 0091 §3, §5): every closed month's
 * interest not yet posted, oldest first — each month measured on what was
 * overdue at its close, including the interest of the months before — and a
 * reminder when something is overdue and the last one is old enough. The
 * reminder is claimed before it is sent, so two replicas send one.
 */
export const reviewAccount = (
  organizationId: string,
  customerId: string,
  asOf: Date,
) =>
  Effect.gen(function* () {
    const customer = yield* customerOf(organizationId, customerId);
    const ledger = yield* CustomerLedgerTag;
    const account = yield* ledger.account(organizationId, customerId);
    if (customer === undefined || account === undefined) return NOTHING;
    const dials = yield* ReceivablesDialsTag;
    const termDays = termDaysOf(customer, dials);
    const movements: AccountMovement[] = [
      ...(yield* ledger.movements(organizationId, customerId)),
    ];

    let interestPosted = 0;
    let balance = account.balance;
    const rate = customer.interestRatePerMonth ?? 0;
    const firstDebit = movements.find(movement => isDebit(movement.kind));
    if (rate > 0 && firstDebit !== undefined) {
      const firstDue = new Date(
        firstDebit.recordedAt.getTime() + termDays * DAY,
      );
      // A month already posted is skipped before any write: a replay would
      // open a unit only to find its id taken, every pass.
      const posted = new Set(movements.map(movement => String(movement.id)));
      for (const period of closedPeriods(firstDue, asOf)) {
        if (posted.has(interestMovementId(customerId, period))) continue;
        const close = periodEnd(period);
        const amount = interestFor(overdueOf(movements, termDays, close), rate);
        // A month whose close found nothing overdue posts nothing.
        if (amount === 0) continue;
        const outcome = yield* ledger.postInterest(organizationId, {
          customerId,
          period,
          amount,
          currency: account.currency,
          at: close,
        });
        if (outcome._tag === 'recorded') {
          interestPosted += 1;
          balance += amount;
          movements.push(outcome.movement);
        }
      }
    }

    const overdue = overdueOf(movements, termDays, asOf);
    const due =
      account.remindedAt === undefined ||
      account.remindedAt.getTime() + dials.dunningIntervalDays * DAY <=
        asOf.getTime();
    if (!customer.dunning || overdue <= 0 || !due)
      return { interestPosted, reminded: false };
    // Composed before the claim: a customer with no email is never claimed.
    const mail = composeReminderMail({
      customer,
      balance,
      currency: account.currency,
      overdue,
      asOf,
      vendorName: yield* (yield* VendorNamesTag).nameOf(organizationId),
      language: 'es',
    });
    if (mail === undefined) return { interestPosted, reminded: false };
    const won = yield* ledger.claimReminder(
      organizationId,
      customerId,
      account.remindedAt,
      asOf,
    );
    if (!won) return { interestPosted, reminded: false };
    yield* (yield* StatementMailerTag).send(mail);
    return { interestPosted, reminded: true };
  });

/**
 * One receivables pass over every account that owes (ADR 0091 §6). One
 * account at a time, and a failure in one never stops the others: it is
 * reported, and the shell logs it.
 */
export const sweepReceivables = (asOf: Date) =>
  Effect.gen(function* () {
    const ledger = yield* CustomerLedgerTag;
    let interestPosted = 0;
    let reminded = 0;
    const failed: Array<ReceivablesPass['failed'][number]> = [];
    const owing = yield* ledger.owing();
    for (const { organizationId, customerId } of owing) {
      yield* reviewAccount(organizationId, customerId, asOf).pipe(
        Effect.match({
          onSuccess: review => {
            interestPosted += review.interestPosted;
            if (review.reminded) reminded += 1;
          },
          onFailure: failure => {
            failed.push({ organizationId, customerId, failure });
          },
        }),
      );
    }
    return {
      reviewed: owing.length,
      interestPosted,
      reminded,
      failed,
    } satisfies ReceivablesPass;
  });
