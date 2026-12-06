import { connection } from 'next/server';

/**
 * A read that belongs to this request alone: one person's session, receipt or
 * accounts. Never cached, and only after `connection()`.
 *
 * Reading a cookie is not enough on its own. Under cache components a page
 * that reads cookies is still prerendered at runtime, and Node's `fetch` reads
 * the clock when a response body ends. A read that finishes inside that stage
 * is flagged as an unstable `Date.now()` — intermittently, by timing — which
 * is the overlay #827 showed at sign-in. `connection()` puts what follows at
 * request time, where the clock is the request's.
 *
 * Every render-time read in this shell goes through here, and
 * `request-fetch.spec.ts` fails a module that writes `cache: 'no-store'`
 * anywhere else. A Server Action runs at request time already, so a
 * `'use server'` module is exempt.
 */
export const requestFetch = async (
  url: string,
  init: Omit<RequestInit, 'cache'> = {},
): Promise<Response> => {
  await connection();
  return fetch(url, { ...init, cache: 'no-store' });
};
