import type { Entity, EntityId } from '@entifix/core';
import { accessor, entity } from '@entifix/core';

import {
  type SettlementRunStatus,
  SettlementRunStatuses,
  SettlementRunStatusTones,
} from '../../values/settlement-run-status';

/**
 * One period's settlement: the batch that turns commission entries into vendor
 * payouts.
 *
 * A run is an **entity rather than a job invocation** because it has to be
 * answerable after the fact — which period, which state, and therefore which
 * payouts belong to it. A cron job that wrote payouts directly would leave no
 * record of what "the March run" meant once March's data changed.
 *
 * The `open` → `calculated` split is what makes a run re-runnable before money
 * moves: calculation is derived from the ledger and can be discarded, payment
 * cannot. Taking a distributed lock for the run is legitimate — it is exactly
 * the coarse operation `LockService` is for, unlike a per-product stock
 * decrement.
 *
 * Control plane, `settlement` store.
 */
/**
 * A period as its calendar days, `2026-11-16 – 2026-11-30`: unambiguous in
 * every locale, and the same text whichever store wrote the run.
 */
export const periodOf = (
  start: Date | undefined,
  end: Date | undefined,
): string | undefined =>
  start === undefined || end === undefined
    ? undefined
    : `${start.toISOString().slice(0, 10)} – ${end.toISOString().slice(0, 10)}`;

@entity({
  // Named by its period, the one thing that sets it apart (#785).
  labelMember: 'period',
  domain: 'settlement-management',
  key: 'settlement-run',
  labelKey: 'entity:settlement-run.label',
  pluralKey: 'entity:settlement-run.plural',
  // A run is opened by the settlement sweep, never by a person.
  creatable: false,
})
export class SettlementRun implements Entity {
  // #region properties
  #id?: EntityId;
  #periodStart?: Date;
  #periodEnd?: Date;
  #period?: string;
  #status: SettlementRunStatus = 'open';
  // #endregion

  // #region constructors
  constructor(periodStart?: Date, periodEnd?: Date) {
    this.#periodStart = periodStart;
    this.#periodEnd = periodEnd;
    this.#period = periodOf(periodStart, periodEnd);
  }
  // #endregion

  // #region accessors
  // `filterable` because a reference names this record by `id=in=(…)`
  // (entifix 0030): member metadata is the server-side query allowlist.
  @accessor({ labelKey: 'entity:settlement-run.fields.id', filterable: true })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  @accessor({
    type: 'date',
    labelKey: 'entity:settlement-run.fields.periodStart',
    sortable: true,
    filterable: true,
  })
  get periodStart(): Date | undefined {
    return this.#periodStart;
  }
  set periodStart(value: Date | undefined) {
    this.#periodStart = value;
  }

  @accessor({
    type: 'date',
    labelKey: 'entity:settlement-run.fields.periodEnd',
    sortable: true,
    filterable: true,
  })
  get periodEnd(): Date | undefined {
    return this.#periodEnd;
  }
  set periodEnd(value: Date | undefined) {
    this.#periodEnd = value;
  }

  /**
   * The period as one text, written with the run: what a run is called on a
   * screen and wherever a payout or a ledger line points at it, in place of a
   * short id. Server-written, and writable only so it serializes (CLAUDE.md).
   */
  @accessor({
    type: 'string',
    labelKey: 'entity:settlement-run.fields.period',
    sortable: true,
  })
  get period(): string | undefined {
    return this.#period;
  }
  set period(value: string | undefined) {
    this.#period = value;
  }

  @accessor({
    type: 'enum',
    labelKey: 'entity:settlement-run.fields.status',
    enumValues: SettlementRunStatuses,
    enumTones: SettlementRunStatusTones,
    enumLabelKey: 'entity:settlement-run.values.status',
    required: true,
    filterable: true,
  })
  get status(): SettlementRunStatus {
    return this.#status;
  }
  set status(value: SettlementRunStatus) {
    this.#status = value;
  }
  // #endregion
}
