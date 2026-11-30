import { Failure, foldText } from '@entifix/core';
import { Schema } from 'effect';

/**
 * What a characteristic holds
 * ([ADR 0014](../../../../../../docs/adr/0014-entity-specifications-and-the-characteristic-dictionary.md)).
 * Adding a value type is a platform decision; adding a *characteristic* is a
 * vendor's, which is the point of the record.
 */
export const CHARACTERISTIC_VALUE_TYPES = [
  'string',
  'number',
  'boolean',
  'enum',
] as const;

export type CharacteristicValueType =
  (typeof CHARACTERISTIC_VALUE_TYPES)[number];

/** Narrow an unknown value to a characteristic value type. */
export const isCharacteristicValueType = (
  value: unknown,
): value is CharacteristicValueType =>
  typeof value === 'string' &&
  (CHARACTERISTIC_VALUE_TYPES as readonly string[]).includes(value);

/** A specification declares at most this many characteristics. */
export const MAX_CHARACTERISTICS = 20;

/** An enum offers at most this many values. */
export const MAX_CHARACTERISTIC_CHOICES = 50;

/** A label or a choice is a few words. */
export const MAX_CHARACTERISTIC_LABEL_LENGTH = 60;

/** A value is short text: a code, a measure, a word or two. */
export const MAX_CHARACTERISTIC_VALUE_LENGTH = 80;

/** A free-form unit is a symbol, `mm` or `W`. */
export const MAX_CHARACTERISTIC_UNIT_LENGTH = 10;

/**
 * A code is camelCase ASCII, as a dictionary term's is (`threadDesignation`),
 * so it can stand in a URL, a sheet header and a facet token unescaped.
 */
const CODE = /^[a-z][a-zA-Z0-9]{0,39}$/;

/** A characteristic a specification declares. */
export interface Characteristic {
  readonly code: string;
  readonly label: string;
  readonly valueType: CharacteristicValueType;
  /** The dictionary term it resolves to; absent for a free-form one. */
  readonly termId?: string | undefined;
  /** An enum's choices, comma-separated, as a person types them. */
  readonly choices?: string | undefined;
  /** A free-form number's unit. A term-backed one takes the term's. */
  readonly unit?: string | undefined;
  readonly required?: boolean | undefined;
}

/** A value an offering states for one characteristic. */
export const CharacteristicValue = Schema.Struct({
  code: Schema.String,
  value: Schema.String,
});

export type CharacteristicValue = typeof CharacteristicValue.Type;

/** An enum's choices, trimmed, empties dropped, in the vendor's order. */
export const choicesOf = (choices: string | undefined): string[] =>
  (choices ?? '')
    .split(',')
    .map(choice => choice.trim())
    .filter(choice => choice.length > 0);

export const CharacteristicProblems = [
  'tooMany',
  'code',
  'repeatedCode',
  'label',
  'valueType',
  'choices',
  'repeatedChoice',
  'choicesOnNonEnum',
  'unit',
] as const;

export type CharacteristicProblem = (typeof CharacteristicProblems)[number];

/**
 * A specification's characteristics that cannot be recorded: too many, a code
 * that is not camelCase or is named twice, a blank label, an unknown type, an
 * enum without choices or with one twice, choices on a non-enum, or a unit on
 * anything but a free-form number.
 */
export class CharacteristicsInvalid extends Failure.invalid<CharacteristicsInvalid>()(
  'CharacteristicsInvalid',
  'characteristicsInvalid',
  {
    problem: Schema.Literals(CharacteristicProblems),
    /** The characteristic refused, by code; absent for the list as a whole. */
    characteristic: Schema.optional(Schema.String),
  },
  { message: ({ problem }) => `characteristics are refused: ${problem}` },
) {}

/**
 * What is wrong with a specification's characteristics on their own, or
 * `undefined` when nothing is. Whether a term-backed choice is one the term
 * holds is not decided here: the dictionary lives in another slice, and the
 * storefront's projection — where it lives — tokenizes only values a term
 * holds, so a vendor cannot widen a shared facet (ADR 0014).
 */
export const characteristicsRefusal = (
  rows: readonly Characteristic[],
): { problem: CharacteristicProblem; code?: string } | undefined => {
  if (rows.length > MAX_CHARACTERISTICS) return { problem: 'tooMany' };
  const codes = new Set<string>();
  for (const row of rows) {
    const code = row.code;
    if (!CODE.test(code)) return { problem: 'code', code };
    if (codes.has(code)) return { problem: 'repeatedCode', code };
    codes.add(code);
    const label = row.label.trim();
    if (label.length === 0 || label.length > MAX_CHARACTERISTIC_LABEL_LENGTH)
      return { problem: 'label', code };
    if (!isCharacteristicValueType(row.valueType))
      return { problem: 'valueType', code };
    const choices = choicesOf(row.choices);
    if (row.valueType === 'enum') {
      if (
        choices.length === 0 ||
        choices.length > MAX_CHARACTERISTIC_CHOICES ||
        choices.some(choice => choice.length > MAX_CHARACTERISTIC_LABEL_LENGTH)
      )
        return { problem: 'choices', code };
      const folded = new Set(choices.map(foldText));
      if (folded.size !== choices.length)
        return { problem: 'repeatedChoice', code };
    } else if (choices.length > 0) return { problem: 'choicesOnNonEnum', code };
    const unit = row.unit?.trim() ?? '';
    if (
      unit.length > 0 &&
      (row.valueType !== 'number' ||
        row.termId !== undefined ||
        unit.length > MAX_CHARACTERISTIC_UNIT_LENGTH)
    )
      return { problem: 'unit', code };
  }
  return undefined;
};

const NUMBER = /^-?\d{1,9}([.,]\d{1,6})?$/;

/**
 * A number as one canonical text: `,` read as the decimal point, no leading
 * zeros, no trailing fraction zeros — so `12,50` and `12.5` are one facet
 * value. `undefined` when the text is not a number.
 */
export const canonicalNumber = (text: string): string | undefined => {
  const trimmed = text.trim();
  if (!NUMBER.test(trimmed)) return undefined;
  const negative = trimmed.startsWith('-');
  const [whole = '0', fraction = ''] = trimmed
    .replace(/^-/, '')
    .replace(',', '.')
    .split('.');
  const integer = whole.replace(/^0+(?=\d)/, '');
  const decimals = fraction.replace(/0+$/, '');
  const body = decimals.length === 0 ? integer : `${integer}.${decimals}`;
  return negative && body !== '0' ? `-${body}` : body;
};

export const CharacteristicValueProblems = [
  'unknownCode',
  'repeatedCode',
  'blank',
  'tooLong',
  'notNumber',
  'notBoolean',
  'notAChoice',
] as const;

export type CharacteristicValueProblem =
  (typeof CharacteristicValueProblems)[number];

/**
 * Values an offering cannot hold against the specification version it pins:
 * a code that version does not declare or one stated twice, a blank or long
 * value, a number that is not one, a yes/no that is neither, or a choice the
 * characteristic does not offer.
 */
export class CharacteristicValuesInvalid extends Failure.invalid<CharacteristicValuesInvalid>()(
  'CharacteristicValuesInvalid',
  'characteristicValuesInvalid',
  {
    problem: Schema.Literals(CharacteristicValueProblems),
    /** The characteristic whose value was refused, by code. */
    characteristic: Schema.String,
  },
  { message: ({ problem }) => `characteristic values are refused: ${problem}` },
) {}

/**
 * The values as they are stored, or what is wrong with the first one that
 * cannot be. A number is stored canonical, a boolean as `true`/`false`, and an
 * enum as the choice exactly as the specification spells it. An empty value is
 * dropped rather than stored: absent is how "not stated" is written.
 */
export const characteristicValuesOf = (
  rows: readonly Characteristic[],
  values: readonly CharacteristicValue[],
):
  | { readonly values: CharacteristicValue[] }
  | {
      readonly problem: CharacteristicValueProblem;
      readonly code: string;
    } => {
  const declared = new Map(rows.map(row => [row.code, row]));
  const seen = new Set<string>();
  const stored: CharacteristicValue[] = [];
  for (const { code, value } of values) {
    const row = declared.get(code);
    if (row === undefined) return { problem: 'unknownCode', code };
    if (seen.has(code)) return { problem: 'repeatedCode', code };
    seen.add(code);
    const text = value.trim();
    if (text.length === 0) continue;
    if (text.length > MAX_CHARACTERISTIC_VALUE_LENGTH)
      return { problem: 'tooLong', code };
    switch (row.valueType) {
      case 'number': {
        const canonical = canonicalNumber(text);
        if (canonical === undefined) return { problem: 'notNumber', code };
        stored.push({ code, value: canonical });
        break;
      }
      case 'boolean':
        if (text !== 'true' && text !== 'false')
          return { problem: 'notBoolean', code };
        stored.push({ code, value: text });
        break;
      case 'enum': {
        const choice = choicesOf(row.choices).find(
          offered => foldText(offered) === foldText(text),
        );
        if (choice === undefined) return { problem: 'notAChoice', code };
        stored.push({ code, value: choice });
        break;
      }
      default:
        stored.push({ code, value: text });
    }
  }
  // In the specification's order, so a record reads the way it was declared.
  const order = rows.map(row => row.code);
  stored.sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code));
  return { values: stored };
};

/** The required characteristics an offering has no value for, by code. */
export const missingCharacteristics = (
  rows: readonly Characteristic[],
  values: readonly CharacteristicValue[] | undefined,
): string[] => {
  const stated = new Set((values ?? []).map(({ code }) => code));
  return rows
    .filter(row => row.required === true && !stated.has(row.code))
    .map(row => row.code);
};

/**
 * An offering published with a required characteristic left unstated: the
 * storefront would show a product missing what its own specification says it
 * always has.
 */
export class CharacteristicsIncomplete extends Failure.invalid<CharacteristicsIncomplete>()(
  'CharacteristicsIncomplete',
  'characteristicsIncomplete',
  { codes: Schema.Array(Schema.String) },
  {
    message: ({ codes }) =>
      `required characteristics have no value: ${codes.join(', ')}`,
  },
) {}

/**
 * The facet token a term-backed value is filtered by, `<termCode>:<value>`.
 * The term's code, not the vendor's, so two vendors' `rosca` and `thread`
 * that resolve to `threadDesignation` are one facet.
 */
export const characteristicToken = (termCode: string, value: string): string =>
  `${termCode}:${value}`;

/** A token's two halves, or `undefined` for text that is not one. */
export const parseCharacteristicToken = (
  token: string,
): { readonly termCode: string; readonly value: string } | undefined => {
  const at = token.indexOf(':');
  if (at <= 0 || at === token.length - 1) return undefined;
  const termCode = token.slice(0, at);
  if (!CODE.test(termCode)) return undefined;
  return { termCode, value: token.slice(at + 1) };
};

/** A dictionary term as a projection resolves a characteristic against it. */
export interface CharacteristicTerm {
  readonly id: string;
  readonly code: string;
  readonly valueType: CharacteristicValueType;
  readonly values: readonly string[];
  readonly unit?: string | undefined;
}

/** A published characteristic, resolved against the dictionary. */
export interface ResolvedCharacteristic {
  readonly code: string;
  readonly label: string;
  readonly value: string;
  readonly valueType: CharacteristicValueType;
  readonly unit?: string;
  /** The term's code, present only when the value is one the term holds. */
  readonly termCode?: string;
}

/**
 * Each published characteristic resolved against the terms it names, and the
 * facet tokens of those a term **holds** (ADR 0014). A term-backed value takes
 * the term's unit; a value outside the term's set — a vendor widening it, or a
 * value the operator has since removed — stays a detail with no token, so no
 * vendor can redefine a shared facet. A term whose type differs from the row's
 * resolves nothing.
 */
export const resolveCharacteristics = (
  rows: readonly {
    readonly code: string;
    readonly label: string;
    readonly value: string;
    readonly valueType: CharacteristicValueType;
    readonly unit?: string;
    readonly termId?: string;
  }[],
  terms: ReadonlyMap<string, CharacteristicTerm>,
): { readonly rows: ResolvedCharacteristic[]; readonly tokens: string[] } => {
  const tokens: string[] = [];
  const resolved = rows.map(row => {
    const term = row.termId === undefined ? undefined : terms.get(row.termId);
    const plain: ResolvedCharacteristic = {
      code: row.code,
      label: row.label,
      value: row.value,
      valueType: row.valueType,
      ...(row.unit === undefined ? {} : { unit: row.unit }),
    };
    if (term === undefined || term.valueType !== row.valueType) return plain;
    // An enum's value in the term's own spelling, so two vendors' `m8` and
    // `M8` are one facet; any other type's value is already canonical.
    const value =
      term.valueType === 'enum'
        ? term.values.find(one => foldText(one) === foldText(row.value))
        : row.value;
    if (value === undefined) return plain;
    tokens.push(characteristicToken(term.code, value));
    return {
      code: row.code,
      label: row.label,
      value,
      valueType: row.valueType,
      ...(term.unit === undefined ? {} : { unit: term.unit }),
      termCode: term.code,
    };
  });
  return { rows: resolved, tokens: Array.from(new Set(tokens)) };
};
