import { permissionForUseCase } from '@entifix/authz';
import { EntityRepositoryFactoryTag } from '@entifix/business';
import {
  type EntityId,
  NotFound,
  StaleRevision,
  UnavailableInState,
  useCase,
} from '@entifix/core';
import {
  characteristicRowOf,
  characteristicValueEntryOf,
} from '@r10c/business-ts-catalog-contracts';
import {
  type Characteristic,
  CHARACTERISTIC_VALUE_TYPES,
  CharacteristicsInvalid,
  characteristicsRefusal,
  CharacteristicValue,
  CharacteristicValuesInvalid,
  characteristicValuesOf,
} from '@r10c/business-ts-sales-vocabulary';
import { Effect, Schema } from 'effect';

import { ProductOffering } from '../../entities/product-offering';
import { ProductSpecification } from '../../entities/product-specification';
import { OfferingChanged } from '../offering-flows/offering-flows';
import { SpecificationChanged } from '../specification-lifecycle/specification-failures';

/** One characteristic as the designer sends it. */
const CharacteristicPayloadRow = Schema.Struct({
  code: Schema.String,
  label: Schema.String,
  valueType: Schema.Literals(CHARACTERISTIC_VALUE_TYPES),
  termId: Schema.optional(Schema.String),
  choices: Schema.optional(Schema.String),
  unit: Schema.optional(Schema.String),
  required: Schema.optional(Schema.Boolean),
});

/**
 * What `set-characteristics` accepts: every characteristic the version
 * declares, in the order a product shows them — none clears them — and the
 * revision the vendor read (ADR 0079 §4).
 */
export const CharacteristicsPayload = Schema.Struct({
  characteristics: Schema.Array(CharacteristicPayloadRow),
  revision: Schema.optional(Schema.Int),
});

export type CharacteristicsPayload = typeof CharacteristicsPayload.Type;

/** A row as stored: trimmed, and absent where nothing was said. */
const storedRow = (
  row: CharacteristicsPayload['characteristics'][number],
): Characteristic => {
  const termId = row.termId?.trim();
  const choices = row.choices?.trim();
  const unit = row.unit?.trim();
  return {
    code: row.code.trim(),
    label: row.label.trim(),
    valueType: row.valueType,
    ...(termId === undefined || termId === '' ? {} : { termId }),
    ...(choices === undefined || choices === '' ? {} : { choices }),
    ...(unit === undefined || unit === '' ? {} : { unit }),
    ...(row.required === true ? { required: true } : {}),
  };
};

/** The one write both verbs end in: conditional on the revision read. */
const conflictOf =
  <E>(changed: () => E) =>
  <A, F>(write: Effect.Effect<A, F>) =>
    write.pipe(
      Effect.catchIf(
        (failure): failure is F & StaleRevision =>
          failure instanceof StaleRevision,
        () => Effect.fail(changed()),
      ),
    );

/**
 * Declare what a product of this version **has** — its thread, its length,
 * whether it is galvanized — while the version is in design
 * ([ADR 0014](../../../../../../../docs/adr/0014-entity-specifications-and-the-characteristic-dictionary.md),
 * ADR 0079 §5). Each may resolve to a dictionary term, which makes it
 * comparable across vendors; a release freezes them with the version.
 */
@useCase({
  entity: ProductSpecification,
  key: 'set-characteristics',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:product-specification.useCases.setCharacteristics',
  payload: CharacteristicsPayload,
  availableWhen: { member: 'lifecycleStatus', in: ['in-design'] },
  // The back office's specification page opens this form to pick the terms;
  // a surface that holds no such form does not offer the verb.
  form: 'characteristics',
  errors: [
    NotFound,
    CharacteristicsInvalid,
    UnavailableInState,
    SpecificationChanged,
  ],
})
export class SetCharacteristicsUC {
  static run(input: {
    readonly organizationId: string;
    readonly id: EntityId;
    readonly payload: CharacteristicsPayload;
  }) {
    return Effect.gen(function* () {
      const factory = yield* EntityRepositoryFactoryTag;
      const specifications = yield* factory.for(ProductSpecification, {
        organizationId: input.organizationId,
      });
      const specification = yield* specifications.get<ProductSpecification>(
        input.id,
      );
      const rows = input.payload.characteristics.map(storedRow);
      const refusal = characteristicsRefusal(rows);
      if (refusal !== undefined)
        return yield* new CharacteristicsInvalid({
          problem: refusal.problem,
          ...(refusal.code === undefined
            ? {}
            : { characteristic: refusal.code }),
        });

      specification.characteristics =
        rows.length === 0 ? undefined : rows.map(characteristicRowOf);
      if (input.payload.revision !== undefined)
        specification.revision = input.payload.revision;
      // In design only, in the same write: a release landing after the read
      // freezes the version and this write is refused (ADR 0079 §1).
      return yield* specifications
        .save(specification, {
          expect: { member: 'lifecycleStatus', in: ['in-design'] },
        })
        .pipe(
          conflictOf(
            () => new SpecificationChanged({ id: String(specification.id) }),
          ),
        );
    });
  }
}

/** The permission this use case derives. */
export const SET_CHARACTERISTICS = permissionForUseCase(SetCharacteristicsUC);

/**
 * What `set-characteristic-values` accepts: a value per characteristic, by
 * code — a blank one clears it — and the revision the vendor read.
 */
export const CharacteristicValuesPayload = Schema.Struct({
  values: Schema.Array(CharacteristicValue),
  revision: Schema.optional(Schema.Int),
});

export type CharacteristicValuesPayload =
  typeof CharacteristicValuesPayload.Type;

/**
 * State what this offering holds for each characteristic the version it pins
 * declares (ADR 0014). Checked against that version's rows: a code it does
 * not declare, a number that is not one or a choice it does not offer is
 * refused. Effective at the next publication.
 */
@useCase({
  entity: ProductOffering,
  key: 'set-characteristic-values',
  binding: 'entity',
  placement: 'context-independent',
  labelKey: 'entity:product-offering.useCases.setCharacteristicValues',
  payload: CharacteristicValuesPayload,
  form: 'characteristic-values',
  errors: [NotFound, CharacteristicValuesInvalid, OfferingChanged],
})
export class SetCharacteristicValuesUC {
  static run(input: {
    readonly organizationId: string;
    readonly id: EntityId;
    readonly payload: CharacteristicValuesPayload;
  }) {
    return Effect.gen(function* () {
      const factory = yield* EntityRepositoryFactoryTag;
      const offerings = yield* factory.for(ProductOffering, {
        organizationId: input.organizationId,
      });
      const offering = yield* offerings.get<ProductOffering>(input.id);
      const specifications = yield* factory.for(ProductSpecification, {
        organizationId: input.organizationId,
      });
      const pinned = yield* specifications.get<ProductSpecification>(
        offering.specificationId,
      );
      const checked = characteristicValuesOf(
        pinned.characteristics ?? [],
        input.payload.values,
      );
      if ('problem' in checked)
        return yield* new CharacteristicValuesInvalid({
          problem: checked.problem,
          characteristic: checked.code,
        });

      offering.characteristicValues =
        checked.values.length === 0
          ? undefined
          : checked.values.map(characteristicValueEntryOf);
      if (input.payload.revision !== undefined)
        offering.revision = input.payload.revision;
      return yield* offerings
        .save(offering)
        .pipe(
          conflictOf(() => new OfferingChanged({ id: String(offering.id) })),
        );
    });
  }
}

/** The permission this use case derives. */
export const SET_CHARACTERISTIC_VALUES = permissionForUseCase(
  SetCharacteristicValuesUC,
);
