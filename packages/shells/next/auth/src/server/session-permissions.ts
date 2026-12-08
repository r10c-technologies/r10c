import { cache } from 'react';

import { authorizationHeader } from './principal';
import { AUTH_SERVICE_URL } from './session';

/**
 * Everything the signed-in caller may do — what their rung grants and what
 * their shop's roles grant them — as auth-service resolves it, once per
 * request (ADR 0098). For navigation only: hiding an item protects nothing,
 * every route decides for itself, so a read that fails answers nothing rather
 * than failing the page.
 */
export const sessionPermissions = cache(
  async (): Promise<readonly string[]> => {
    try {
      const response = await fetch(`${AUTH_SERVICE_URL}/api/auth/permissions`, {
        headers: await authorizationHeader(),
        cache: 'no-store',
      });
      if (!response.ok) return [];
      const body = (await response.json()) as { permissions?: unknown };
      return Array.isArray(body.permissions)
        ? body.permissions.filter(
            (each): each is string => typeof each === 'string',
          )
        : [];
    } catch {
      return [];
    }
  },
);
