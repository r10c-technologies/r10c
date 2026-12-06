/**
 * The contact rules as HTML `pattern`s, with nothing behind them, so a
 * browser form imports them through `@r10c/business-ts-order-contracts/input`
 * without the schema the server checks the same answers with.
 */

/**
 * The phone rule as an HTML `pattern` (anchored by the browser, compiled with
 * the `v` flag), so a form without script refuses what `normalizePhone`
 * refuses before anything is posted (#725). Any separators, an optional `+`
 * and `502`, then eight digits. The spec holds the two to the same answers.
 */
export const PHONE_INPUT_PATTERN =
  '[\\s\\-.\\(\\)]*\\+?(?:502)?(?:[\\s\\-.\\(\\)]*\\d){8}[\\s\\-.\\(\\)]*';

/**
 * A required text field as an HTML `pattern`: something other than spaces,
 * as `isFilled` asks of the name and the address.
 */
export const FILLED_INPUT_PATTERN = '.*\\S.*';
