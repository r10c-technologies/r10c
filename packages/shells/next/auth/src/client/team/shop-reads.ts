'use client';

import { readEntityPageEnvelope } from '@entifix/core';
import { Role } from '@r10c/business-ts-access-management';
import { Effect } from 'effect';

import { failedResponse } from '../failed-response';
import { useAsyncResource } from '../use-async-resource';

/**
 * The shop the caller acts for and the modules it has now — the one read
 * that says both, and the same one the Módulos screen makes (ADR 0096).
 */
export const useActiveShop = () =>
  useAsyncResource('active-shop', async () => {
    const response = await fetch('/api/entitlement', { cache: 'no-store' });
    if (!response.ok) throw await failedResponse(response);
    return (await response.json()) as {
      readonly organizationId: string;
      readonly domains: readonly string[];
    };
  });

/** `chosen` with `id` ticked or unticked, as a checkbox list keeps its choice. */
export const toggled = (
  chosen: readonly string[],
  id: string,
  checked: boolean,
): readonly string[] =>
  checked ? [...chosen, id] : chosen.filter(one => one !== id);

/** A page large enough for every role a shop names; the list is its own. */
const ROLE_PAGE_SIZE = 200;

/** The shop's own roles, by name, for choosing which a member holds. */
export const useShopRoles = () =>
  useAsyncResource('shop-roles', async () => {
    const response = await fetch(
      `/api/role?page=1&pageSize=${ROLE_PAGE_SIZE}&sort=name`,
      { cache: 'no-store' },
    );
    if (!response.ok) throw await failedResponse(response);
    const page = Effect.runSync(
      readEntityPageEnvelope(Role, await response.json()),
    );
    return page.items.map(role => ({ id: String(role.id), name: role.name }));
  });
