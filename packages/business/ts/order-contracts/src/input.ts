/**
 * `@r10c/business-ts-order-contracts/input`: what a browser form needs from
 * the contract — the contact patterns and the departamentos — and nothing that
 * imports `effect`, so a checkout page does not ship the schema the server
 * decodes the same fields with (#566).
 */
export * from './values/guatemala-geography';
export * from './values/input-patterns';
