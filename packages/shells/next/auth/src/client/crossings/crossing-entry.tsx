'use client';

import type { EntifixFailure } from '@entifix/core';
import {
  Alert,
  Button,
  Checkbox,
  HeadingTwo,
  NumberInput,
  Stack,
  Text,
  TextInput,
  useErrorMessage,
  useT,
  useTranslateKey,
} from '@entifix/react-controls';
import { useState } from 'react';

import { failedResponse } from '../failed-response';

/** A crossing's default length, under the platform's ceiling (ADR 0012). */
const DEFAULT_MINUTES = 30;

/**
 * Go into one shop (ADR 0012): why, for how long, and whether to write. The
 * record is written before the session is, so the reason is never optional.
 * Writing is a second permission the server checks — `crossing:act`, named on
 * no role — so a box ticked by somebody without it is refused there, and
 * that refusal renders here like any other.
 *
 * A full navigation afterwards: the session behind every server render
 * changed, exactly as after a switch.
 */
export function CrossingEntryRegion({
  organizationId,
}: {
  readonly organizationId: string;
}) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const errorMessage = useErrorMessage();
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState(DEFAULT_MINUTES);
  const [write, setWrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<EntifixFailure | undefined>();
  const id = `crossing-${organizationId}`;

  return (
    <section aria-labelledby={`${id}-heading`} data-testid="crossing-entry">
      <form
        onSubmit={async event => {
          event.preventDefault();
          setBusy(true);
          setRefused(undefined);
          const res = await fetch(
            `/api/auth/crossing/${write ? 'act' : 'open'}`,
            {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ organizationId, reason, minutes }),
            },
          );
          if (!res.ok) {
            setBusy(false);
            setRefused(await failedResponse(res));
            return;
          }
          window.location.assign('/');
        }}
      >
        <Stack gap="s">
          <HeadingTwo id={`${id}-heading`}>
            {t('auth.crossing.title')}
          </HeadingTwo>
          <Text muted>{t('auth.crossing.hint')}</Text>
          {refused === undefined ? null : (
            <Alert tone="danger">{errorMessage(refused)}</Alert>
          )}
          <label
            htmlFor={`${id}-reason`}
            className="text-step--1 font-semibold"
          >
            {translateKey('entity:crossing.fields.reason')}
          </label>
          <TextInput
            id={`${id}-reason`}
            data-testid="crossing-reason"
            required
            autoComplete="off"
            value={reason}
            onChange={event => setReason(event.currentTarget.value)}
          />
          <label
            htmlFor={`${id}-minutes`}
            className="text-step--1 font-semibold"
          >
            {t('auth.crossing.minutes')}
          </label>
          <NumberInput
            id={`${id}-minutes`}
            data-testid="crossing-minutes"
            required
            min={1}
            step={1}
            value={minutes}
            onChange={event => setMinutes(Number(event.currentTarget.value))}
          />
          <Checkbox
            id={`${id}-write`}
            data-testid="crossing-write"
            label={t('auth.crossing.write')}
            checked={write}
            onChange={event => setWrite(event.currentTarget.checked)}
          />
          <div>
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              disabled={busy}
              data-testid="crossing-open"
            >
              {translateKey(
                write
                  ? 'entity:crossing.useCases.act'
                  : 'entity:crossing.useCases.open',
              )}
            </Button>
          </div>
        </Stack>
      </form>
    </section>
  );
}
