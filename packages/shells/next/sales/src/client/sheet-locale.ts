/** The locales a sales sheet is written in; any other reads as Spanish. */
export const sheetLocale = (locale: string): 'es' | 'en' =>
  locale === 'en' ? 'en' : 'es';
