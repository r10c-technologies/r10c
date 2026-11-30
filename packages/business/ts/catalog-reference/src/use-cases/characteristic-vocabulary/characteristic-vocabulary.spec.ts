import { EntityRepositoryFactoryTag } from '@entifix/business';
import { Unavailable } from '@entifix/core';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { Effect, Exit, Layer } from 'effect';
import { describe, expect, it } from 'vitest';

import { DictionaryTerm } from '../../entities/dictionary-term/dictionary-term.entity.js';
import { characteristicVocabularyFor } from './characteristic-vocabulary.js';

const term = (id: string, code: string, unit?: string) =>
  Object.assign(new DictionaryTerm(code, unit === undefined ? 'enum' : 'number'), {
    id,
    values: unit === undefined ? ['M6', 'M8'] : [],
    ...(unit === undefined ? {} : { unit }),
  });

const run = <A, E>(
  effect: Effect.Effect<A, E, EntityRepositoryFactoryTag>,
  terms = makeInMemoryEntityRepository([
    term('term-thread', 'threadDesignation'),
    term('term-length', 'length', 'mm'),
  ]),
) =>
  Effect.runPromiseExit(
    effect.pipe(
      Effect.provide(
        Layer.succeed(EntityRepositoryFactoryTag, {
          for: () => Effect.succeed(terms),
        }),
      ),
    ),
  );

describe('characteristicVocabularyFor', () => {
  it('answers each named term once, and skips one that is gone', async () => {
    const exit = await run(
      characteristicVocabularyFor([
        'term-thread',
        'term-length',
        'term-thread',
        'term-gone',
      ]),
    );

    expect(Exit.isSuccess(exit) && [...exit.value.entries()]).toEqual([
      [
        'term-thread',
        {
          id: 'term-thread',
          code: 'threadDesignation',
          valueType: 'enum',
          values: ['M6', 'M8'],
        },
      ],
      [
        'term-length',
        {
          id: 'term-length',
          code: 'length',
          valueType: 'number',
          values: [],
          unit: 'mm',
        },
      ],
    ]);
  });

  it('reads nothing when nothing is named', async () => {
    const exit = await run(characteristicVocabularyFor([]));
    expect(Exit.isSuccess(exit) && exit.value.size).toBe(0);
  });

  it('fails when the store does', async () => {
    const down = {
      ...makeInMemoryEntityRepository([]),
      get: () => Effect.fail(new Unavailable({ dependency: 'mongo' })),
    };
    const exit = await run(characteristicVocabularyFor(['term-thread']), down);
    expect(Exit.isFailure(exit)).toBe(true);
  });
});
