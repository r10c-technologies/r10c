import { EntityRepositoryFactoryTag } from '@entifix/business';
import { isFailure } from '@entifix/core';
import type { CharacteristicTerm } from '@r10c/business-ts-sales-vocabulary';
import { Effect, Option } from 'effect';

import { DictionaryTerm } from '../../entities/dictionary-term';

/**
 * The dictionary terms a set of characteristics names, by id — what the
 * published catalog resolves a publication's characteristics against
 * (ADR 0014). The dictionary's own read, so the projection never reaches into
 * this store. A term that is gone resolves nothing, which keeps its values as
 * details rather than failing the publication.
 */
export const characteristicVocabularyFor = (termIds: readonly string[]) =>
  Effect.gen(function* () {
    const ids = Array.from(new Set(termIds));
    if (ids.length === 0) return new Map<string, CharacteristicTerm>();
    const factory = yield* EntityRepositoryFactoryTag;
    const terms = yield* factory.for(DictionaryTerm, {});
    const found = yield* Effect.forEach(ids, id =>
      terms.get<DictionaryTerm>(id).pipe(
        Effect.map(Option.some),
        Effect.catchIf(
          failure => isFailure(failure) && failure.category === 'notFound',
          () => Effect.succeed(Option.none<DictionaryTerm>()),
        ),
      ),
    );
    return new Map(
      found.flatMap(term =>
        Option.isNone(term)
          ? []
          : [
              [
                String(term.value.id),
                {
                  id: String(term.value.id),
                  code: term.value.code,
                  valueType: term.value.valueType,
                  values: term.value.values,
                  ...(term.value.unit === undefined
                    ? {}
                    : { unit: term.value.unit }),
                },
              ] as const,
            ],
      ),
    );
  });
