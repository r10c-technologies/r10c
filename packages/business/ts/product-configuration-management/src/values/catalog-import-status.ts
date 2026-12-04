/**
 * What an import leaves its rows as: drafts to review, or released and on
 * sale in the same write (ADR 0084 §4).
 */
export const CatalogImportModes = ['draft', 'publish'] as const;

export type CatalogImportMode = (typeof CatalogImportModes)[number];
