import type { Entity, EntityId } from '@entifix/core';
import { accessor, entity } from '@entifix/core';

import {
  type CrossingEnding,
  CrossingEndings,
  type CrossingMode,
  CrossingModes,
  type CrossingStatus,
  CrossingStatuses,
  CrossingStatusTones,
} from '../../values/crossing';

/**
 * An operator's audited way into one shop (ADR 0012): who went in, which
 * shop, why, in which mode, from when and until when — written **before** the
 * session it opens is minted, so a failed mint leaves a record of an access
 * that never happened and never an access with no record.
 *
 * It is authn's, not access-management's: a crossing **is** a session —
 * minting it, carrying its scope and ending it are the switch-organization
 * use case's shape — and a domain may not reach sideways into another's
 * session stores. Control plane, in the `auth` store.
 *
 * ⚠️ **The session id it opened is not a member.** A session id is a
 * revocation handle and the shop's admin reads these records; the store keeps
 * it beside the record and nothing serializes it.
 *
 * Nothing here is written by a save: `open`, `act` and `end` are the verbs,
 * and an expired crossing is closed by a sweep.
 */
@entity({
  labelMember: 'reason',
  domain: 'authn',
  key: 'crossing',
  labelKey: 'entity:crossing.label',
  pluralKey: 'entity:crossing.plural',
  creatable: false,
})
export class Crossing implements Entity {
  // #region properties
  #id?: EntityId;
  #operatorUserId: string;
  #operatorName = '';
  #organizationId: string;
  #reason = '';
  #mode: CrossingMode = 'read';
  #status: CrossingStatus = 'open';
  #startedAt?: Date;
  #endsAt?: Date;
  #endedAt?: Date;
  #endedBy?: CrossingEnding;
  // #endregion

  // #region constructors
  constructor(operatorUserId = '', organizationId = '') {
    this.#operatorUserId = operatorUserId;
    this.#organizationId = organizationId;
  }
  // #endregion

  // #region accessors
  @accessor({ labelKey: 'entity:crossing.fields.id' })
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:crossing.fields.operatorUserId',
    required: true,
    filterable: true,
  })
  get operatorUserId(): string {
    return this.#operatorUserId;
  }
  set operatorUserId(value: string) {
    this.#operatorUserId = value;
  }

  /** The operator's name as it stood when they went in: what the shop reads. */
  @accessor({
    type: 'string',
    labelKey: 'entity:crossing.fields.operatorName',
  })
  get operatorName(): string {
    return this.#operatorName;
  }
  set operatorName(value: string) {
    this.#operatorName = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:crossing.fields.organizationId',
    required: true,
    filterable: true,
  })
  get organizationId(): string {
    return this.#organizationId;
  }
  set organizationId(value: string) {
    this.#organizationId = value;
  }

  @accessor({
    type: 'string',
    labelKey: 'entity:crossing.fields.reason',
    required: true,
  })
  get reason(): string {
    return this.#reason;
  }
  set reason(value: string) {
    this.#reason = value;
  }

  @accessor({
    type: 'enum',
    labelKey: 'entity:crossing.fields.mode',
    enumValues: CrossingModes,
    enumLabelKey: 'entity:crossing.values.mode',
    required: true,
    filterable: true,
  })
  get mode(): CrossingMode {
    return this.#mode;
  }
  set mode(value: CrossingMode) {
    this.#mode = value;
  }

  @accessor({
    type: 'enum',
    labelKey: 'entity:crossing.fields.status',
    enumValues: CrossingStatuses,
    enumTones: CrossingStatusTones,
    enumLabelKey: 'entity:crossing.values.status',
    required: true,
    filterable: true,
  })
  get status(): CrossingStatus {
    return this.#status;
  }
  set status(value: CrossingStatus) {
    this.#status = value;
  }

  @accessor({
    type: 'date',
    labelKey: 'entity:crossing.fields.startedAt',
    sortable: true,
    filterable: true,
  })
  get startedAt(): Date | undefined {
    return this.#startedAt;
  }
  set startedAt(value: Date | undefined) {
    this.#startedAt = value;
  }

  @accessor({
    type: 'date',
    labelKey: 'entity:crossing.fields.endsAt',
    sortable: true,
  })
  get endsAt(): Date | undefined {
    return this.#endsAt;
  }
  set endsAt(value: Date | undefined) {
    this.#endsAt = value;
  }

  @accessor({
    type: 'date',
    labelKey: 'entity:crossing.fields.endedAt',
    sortable: true,
  })
  get endedAt(): Date | undefined {
    return this.#endedAt;
  }
  set endedAt(value: Date | undefined) {
    this.#endedAt = value;
  }

  @accessor({
    type: 'enum',
    labelKey: 'entity:crossing.fields.endedBy',
    enumValues: CrossingEndings,
    enumLabelKey: 'entity:crossing.values.endedBy',
  })
  get endedBy(): CrossingEnding | undefined {
    return this.#endedBy;
  }
  set endedBy(value: CrossingEnding | undefined) {
    this.#endedBy = value;
  }
  // #endregion
}
