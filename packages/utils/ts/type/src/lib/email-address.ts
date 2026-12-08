/** One `@`, something either side, a dot in the domain. */
const EMAIL_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Whether `value`, trimmed, reads as an email address. A shape check and no
 * more: deliverability is the mail's to prove. One pattern for every form
 * that takes an address — a buyer's contact, a shop's admin, an imported
 * customer — so none accepts what another refuses.
 */
export const isEmailAddress = (value: string): boolean =>
  EMAIL_ADDRESS.test(value.trim());
