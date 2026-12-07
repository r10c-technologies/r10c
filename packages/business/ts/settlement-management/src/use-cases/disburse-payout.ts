import { Invalid, NotFound, UnavailableInState, useCase } from '@entifix/core';
import { Effect, Schema } from 'effect';

import { VendorPayout } from '../entities/vendor-payout';
import { PayoutNotPending } from '../failures/settlement-failures';
import { PayoutDisbursementTag } from '../ports/settlement-ports';

/** What paying a payout out records: the bank's reference for the transfer. */
export const DisbursementPayload = Schema.Struct({
  transferReference: Schema.String,
});
export type DisbursementPayload = typeof DisbursementPayload.Type;

/**
 * Record the transfer that paid a payout (ADR 0058 §9): `pending` becomes
 * `disbursed`, with the reference and the moment, and the run becomes `paid`
 * once none of its payouts is still owed. The money moves at the bank; this
 * is the platform's record that it did. A carried payout is never disbursed —
 * the vendor owes it, and their next run nets it.
 */
@useCase({
  entity: VendorPayout,
  key: 'disburse',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:vendor-payout.useCases.disburse',
  payload: DisbursementPayload,
  availableWhen: { member: 'status', in: ['pending'] },
  form: 'vendor-payout-disbursement',
  errors: [Invalid, NotFound, PayoutNotPending, UnavailableInState],
})
export class DisburseVendorPayoutUC {
  static run(input: {
    readonly payoutId: string;
    readonly payload: DisbursementPayload;
    readonly at: Date;
    readonly commandId?: string;
  }) {
    return Effect.gen(function* () {
      const transferReference = input.payload.transferReference.trim();
      if (transferReference === '') {
        return yield* Effect.fail(
          new Invalid({
            errors: [
              {
                pointer: '/transferReference',
                detail: 'a transfer needs its reference',
                code: 'required',
              },
            ],
          }),
        );
      }
      const disbursement = yield* PayoutDisbursementTag;
      const { runPaid } = yield* disbursement.disburse(input.payoutId, {
        transferReference,
        at: input.at,
        ...(input.commandId === undefined
          ? {}
          : { commandId: input.commandId }),
      });
      return { status: 'disbursed' as const, runPaid };
    });
  }
}
