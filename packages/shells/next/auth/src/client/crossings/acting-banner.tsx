'use client';

import type { EntifixFailure } from '@entifix/core';
import {
  Alert,
  Button,
  Cluster,
  Text,
  useErrorMessage,
  useFormatters,
  useT,
} from '@entifix/react-controls';
import { useState } from 'react';

import { failedResponse } from '../failed-response';
import { useAsyncResource } from '../use-async-resource';

/**
 * The shop's name, read from its record: the token names it by id only.
 * Until it answers, or if it cannot, the id stands in.
 */
const useShopName = (organizationId: string) =>
  useAsyncResource(`shop-name:${organizationId}`, async () => {
    const response = await fetch(
      `/api/organization/${encodeURIComponent(organizationId)}`,
      { cache: 'no-store' },
    );
    if (!response.ok) throw await failedResponse(response);
    return ((await response.json()) as { name?: string }).name;
  });

/**
 * Shown on every page while an operator is inside a shop (ADR 0012): which
 * shop, whether they may write, when it ends — and the way out. Read from
 * the token without verifying it, so it is display only: what a crossing may
 * do is the services' decision, never this banner's.
 */
export function ActingBanner({
  organizationId,
  mode,
  endsAt,
}: {
  readonly organizationId: string;
  readonly mode: string;
  /** Seconds since the epoch, as the token's mark carries it. */
  readonly endsAt: number;
}) {
  const t = useT('r10c');
  const errorMessage = useErrorMessage();
  const { dateTime } = useFormatters();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<EntifixFailure | undefined>();
  const name = useShopName(organizationId).data ?? organizationId;

  const leave = async () => {
    setBusy(true);
    setRefused(undefined);
    const res = await fetch('/api/auth/crossing/end', { method: 'POST' });
    if (!res.ok) {
      setBusy(false);
      setRefused(await failedResponse(res));
      return;
    }
    window.location.assign('/');
  };

  return (
    <Alert tone={mode === 'act' ? 'warning' : 'info'}>
      <Cluster gap="s" data-testid="acting-banner" data-mode={mode}>
        <Text>
          {t(
            mode === 'act'
              ? 'auth.crossing.actingWrite'
              : 'auth.crossing.actingRead',
            {
              organization: name,
              endsAt: dateTime(new Date(endsAt * 1000)),
            },
          )}
        </Text>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => void leave()}
          data-testid="crossing-leave"
        >
          {t('auth.crossing.leave')}
        </Button>
        {refused === undefined ? null : <Text>{errorMessage(refused)}</Text>}
      </Cluster>
    </Alert>
  );
}
