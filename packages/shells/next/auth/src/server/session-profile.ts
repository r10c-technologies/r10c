import { cache } from 'react';

import type { Profile } from '../principal-types';
import { authorizationHeader } from './principal';
import { AUTH_SERVICE_URL } from './session';

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;

/**
 * The signed-in caller in words — their name, address and the shop the
 * session acts for — as auth-service resolves them from the session
 * (MVP pre-flight, #697). An account page that cannot read it still renders
 * the roles the token carries, so a failed read answers an empty profile.
 */
export const sessionProfile = cache(async (): Promise<Profile> => {
  try {
    const response = await fetch(`${AUTH_SERVICE_URL}/api/auth/profile`, {
      headers: await authorizationHeader(),
      cache: 'no-store',
    });
    if (!response.ok) return {};
    const body = (await response.json()) as Record<string, unknown>;
    const displayName = text(body['displayName']);
    const email = text(body['email']);
    const organizationName = text(body['organizationName']);
    return {
      ...(displayName === undefined ? {} : { displayName }),
      ...(email === undefined ? {} : { email }),
      ...(organizationName === undefined ? {} : { organizationName }),
    };
  } catch {
    return {};
  }
});
