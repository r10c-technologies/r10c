import type { Locale } from '@entifix/core';
import {
  type DictionaryTerm,
  termLabel,
} from '@r10c/business-ts-catalog-reference';
import type { ResolvedCharacteristic } from '@r10c/business-ts-sales-vocabulary';

/** The two words a yes/no characteristic reads as, already translated. */
export interface YesNo {
  readonly yes: string;
  readonly no: string;
}

/**
 * How one characteristic's value reads (ADR 0014): a yes/no in words, a number
 * in the page's locale with its unit, anything else as the vendor wrote it.
 */
export const characteristicValueText = (
  characteristic: Pick<ResolvedCharacteristic, 'valueType' | 'value' | 'unit'>,
  locale: Locale,
  words: YesNo,
): string => {
  if (characteristic.valueType === 'boolean')
    return characteristic.value === 'true' ? words.yes : words.no;
  const text =
    characteristic.valueType === 'number'
      ? new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(
          Number(characteristic.value),
        )
      : characteristic.value;
  return characteristic.unit === undefined
    ? text
    : `${text} ${characteristic.unit}`;
};

/** One row of the product page's characteristics table. */
export interface CharacteristicLine {
  readonly label: string;
  readonly value: string;
}

/**
 * The product page's table: a term-backed characteristic labelled as the
 * dictionary labels its term in the shopper's language, any other by the
 * vendor's own label, in the specification's order.
 */
export const characteristicLines = (
  characteristics: readonly ResolvedCharacteristic[] | undefined,
  terms: readonly Pick<DictionaryTerm, 'code' | 'label'>[],
  locale: Locale,
  words: YesNo,
): CharacteristicLine[] =>
  (characteristics ?? []).map(characteristic => {
    const term =
      characteristic.termCode === undefined
        ? undefined
        : terms.find(one => one.code === characteristic.termCode);
    return {
      label:
        term === undefined ? characteristic.label : termLabel(term, locale),
      value: characteristicValueText(characteristic, locale, words),
    };
  });
