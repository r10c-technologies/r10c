import {
  type EntityRepository,
  EntityRepositoryFactoryTag,
} from '@entifix/business';
import { StaleRevision, UnavailableInState } from '@entifix/core';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import {
  CharacteristicsInvalid,
  CharacteristicValuesInvalid,
} from '@r10c/business-ts-sales-vocabulary';
import { Cause, Effect, Exit, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { ProductOffering } from '../../entities/product-offering/product-offering.entity.js';
import { ProductSpecification } from '../../entities/product-specification/product-specification.entity.js';
import { OfferingChanged } from '../offering-flows/offering-flows.js';
import { SpecificationChanged } from '../specification-lifecycle/specification-failures.js';
import {
  SET_CHARACTERISTIC_VALUES,
  SET_CHARACTERISTICS,
  SetCharacteristicsUC,
  SetCharacteristicValuesUC,
} from './set-characteristics.uc.js';

const version = (lifecycleStatus: ProductSpecification['lifecycleStatus']) =>
  Object.assign(new ProductSpecification('product-1', 'Tornillo'), {
    id: 'spec-1',
    lifecycleStatus,
    revision: 1,
    characteristics: [
      {
        code: 'threadDesignation',
        label: 'Rosca',
        valueType: 'enum' as const,
        choices: 'M6, M8',
        required: true,
      },
      { code: 'length', label: 'Largo', valueType: 'number' as const },
    ],
  });

const offeringOf = () =>
  Object.assign(new ProductOffering('Tornillo M8', 'spec-1'), {
    id: 'o-1',
    revision: 2,
  });

/** A repository whose save always loses the race, as a store would answer. */
const losing = (repository: EntityRepository): EntityRepository => ({
  ...repository,
  save: () => Effect.fail(new StaleRevision({ entity: 'x' })),
});

const world = (
  specification = version('in-design'),
  options: { stale?: boolean } = {},
) => {
  const specifications = makeInMemoryEntityRepository([specification]);
  const offerings = makeInMemoryEntityRepository([offeringOf()]);
  const layer = Layer.succeed(EntityRepositoryFactoryTag, {
    for: entity =>
      Effect.succeed(
        (entity as unknown) === ProductOffering
          ? options.stale === true
            ? losing(offerings)
            : offerings
          : options.stale === true
            ? losing(specifications)
            : specifications,
      ),
  });
  const run = <A, E>(effect: Effect.Effect<A, E, EntityRepositoryFactoryTag>) =>
    Effect.runPromiseExit(effect.pipe(Effect.provide(layer)));
  return { run, specifications, offerings };
};

const failureOf = <A, E>(exit: Exit.Exit<A, E>) => {
  if (Exit.isSuccess(exit)) throw new Error('expected a failure');
  return Cause.squash(exit.cause);
};

/** Rows as plain values: a row class's private fields defeat `toEqual`. */
const plainRows = (rows: readonly object[] | undefined) =>
  rows?.map(row =>
    Object.fromEntries(
      [
        'code',
        'label',
        'valueType',
        'termId',
        'choices',
        'unit',
        'required',
        'value',
      ]
        .map(key => [key, (row as Record<string, unknown>)[key]])
        .filter(([, value]) => value !== undefined),
    ),
  );

const valueOf = <A, E>(exit: Exit.Exit<A, E>) => {
  if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);
  return exit.value;
};

describe('SetCharacteristicsUC', () => {
  const set = (
    characteristics: Parameters<
      typeof SetCharacteristicsUC.run
    >[0]['payload']['characteristics'],
    revision?: number,
  ) =>
    SetCharacteristicsUC.run({
      organizationId: 'acme',
      id: 'spec-1',
      payload: {
        characteristics,
        ...(revision === undefined ? {} : { revision }),
      },
    });

  it('stores the rows trimmed, saying nothing it was not told', async () => {
    const w = world();

    const written = valueOf(
      await w.run(
        set(
          [
            {
              code: ' length ',
              label: ' Largo ',
              valueType: 'number',
              unit: ' mm ',
              termId: ' ',
              choices: '',
              required: false,
            },
            {
              code: 'threadDesignation',
              label: 'Rosca',
              valueType: 'enum',
              termId: 'term-thread',
              choices: 'M6, M8',
              required: true,
            },
          ],
          1,
        ),
      ),
    );

    expect(plainRows(written.characteristics)).toEqual([
      { code: 'length', label: 'Largo', valueType: 'number', unit: 'mm' },
      {
        code: 'threadDesignation',
        label: 'Rosca',
        valueType: 'enum',
        termId: 'term-thread',
        choices: 'M6, M8',
        required: true,
      },
    ]);
  });

  it('clears them when it names none', async () => {
    const w = world();

    const written = valueOf(await w.run(set([])));

    expect(written.characteristics).toBeUndefined();
  });

  it('refuses a malformed list, naming the characteristic', async () => {
    const failure = failureOf(
      await world().run(
        set([{ code: 'Rosca', label: 'Rosca', valueType: 'string' }]),
      ),
    ) as CharacteristicsInvalid;

    expect(failure).toBeInstanceOf(CharacteristicsInvalid);
    expect([failure.problem, failure.characteristic]).toEqual([
      'code',
      'Rosca',
    ]);

    const tooMany = failureOf(
      await world().run(
        set(
          Array.from({ length: 21 }, (_, index) => ({
            code: `c${String(index)}`,
            label: 'x',
            valueType: 'string' as const,
          })),
        ),
      ),
    ) as CharacteristicsInvalid;
    expect([tooMany.problem, tooMany.characteristic]).toEqual([
      'tooMany',
      undefined,
    ]);
  });

  it('refuses a released version in the write itself', async () => {
    const failure = failureOf(await world(version('active')).run(set([])));

    expect(failure).toBeInstanceOf(UnavailableInState);
  });

  it('answers a lost race as the specification having changed', async () => {
    const failure = failureOf(
      await world(version('in-design'), { stale: true }).run(set([])),
    );

    expect(failure).toBeInstanceOf(SpecificationChanged);
  });

  it('derives its permission', () => {
    expect(SET_CHARACTERISTICS).toBe(
      'product-configuration-management:product-specification:set-characteristics',
    );
  });
});

describe('SetCharacteristicValuesUC', () => {
  const state = (
    values: { code: string; value: string }[],
    revision?: number,
  ) =>
    SetCharacteristicValuesUC.run({
      organizationId: 'acme',
      id: 'o-1',
      payload: { values, ...(revision === undefined ? {} : { revision }) },
    });

  it('stores the values canonically against the pinned version', async () => {
    const written = valueOf(
      await world(version('active')).run(
        state(
          [
            { code: 'length', value: '50,0' },
            { code: 'threadDesignation', value: 'm8' },
          ],
          2,
        ),
      ),
    );

    expect(plainRows(written.characteristicValues)).toEqual([
      { code: 'threadDesignation', value: 'M8' },
      { code: 'length', value: '50' },
    ]);
  });

  it('clears them when every value is blank', async () => {
    const written = valueOf(
      await world(version('active')).run(
        state([{ code: 'length', value: ' ' }]),
      ),
    );

    expect(written.characteristicValues).toBeUndefined();
  });

  it('refuses a value the version does not allow, naming it', async () => {
    const failure = failureOf(
      await world(version('active')).run(
        state([{ code: 'threadDesignation', value: 'M12' }]),
      ),
    ) as CharacteristicValuesInvalid;

    expect(failure).toBeInstanceOf(CharacteristicValuesInvalid);
    expect([failure.problem, failure.characteristic]).toEqual([
      'notAChoice',
      'threadDesignation',
    ]);
  });

  it('reads a version with no characteristics as declaring none', async () => {
    const bare = Object.assign(version('active'), {
      characteristics: undefined,
    });
    const failure = failureOf(
      await world(bare).run(state([{ code: 'length', value: '1' }])),
    ) as CharacteristicValuesInvalid;

    expect(failure.problem).toBe('unknownCode');
  });

  it('answers a lost race as the offering having changed', async () => {
    const failure = failureOf(
      await world(version('active'), { stale: true }).run(state([])),
    );

    expect(failure).toBeInstanceOf(OfferingChanged);
  });

  it('derives its permission', () => {
    expect(SET_CHARACTERISTIC_VALUES).toBe(
      'product-configuration-management:product-offering:set-characteristic-values',
    );
  });
});
