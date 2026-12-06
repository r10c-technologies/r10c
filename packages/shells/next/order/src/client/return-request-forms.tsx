'use client';

import type { EntityVerbFormProps } from '@entifix/next-shell';
import { Stack, Text, useT, useTranslateKey } from '@entifix/react-controls';
import { TextInput } from '@entifix/react-controls/primitives';
import {
  type ReturnMode,
  ReturnModes,
  type ReturnRequest,
} from '@r10c/business-ts-order-management';
import { useState } from 'react';

/** The names the request's two verbs declare their forms under. */
export const RETURN_REQUEST_ACCEPT_FORM = 'return-request-accept';
export const RETURN_REQUEST_DECLINE_FORM = 'return-request-decline';

/**
 * What `accept` asks (ADR 0090 §3): how the goods come back — the buyer
 * brings them, or a courier collects them and the refund waits for them.
 */
export function AcceptReturnRequestForm({
  formId,
  submit,
}: EntityVerbFormProps<ReturnRequest>) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const [mode, setMode] = useState<ReturnMode>('counter');
  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        submit({ mode });
      }}
    >
      <fieldset className="min-w-0">
        <legend className="text-step--1 font-semibold">
          {translateKey('entity:return-request.fields.mode')}
        </legend>
        <Stack gap="2xs">
          {ReturnModes.map(option => (
            <label key={option} className="flex items-center gap-2xs">
              <input
                type="radio"
                name={`${formId}-mode`}
                value={option}
                checked={mode === option}
                onChange={() => setMode(option)}
                data-testid={`return-request-mode-${option}`}
              />
              {translateKey(`entity:return-request.values.mode.${option}`)}
            </label>
          ))}
          <Text muted>{t(`order.returnRequest.modeHint.${mode}`)}</Text>
        </Stack>
      </fieldset>
    </form>
  );
}

/** What `decline` asks: why, which the buyer is told by mail. */
export function DeclineReturnRequestForm({
  formId,
  submit,
}: EntityVerbFormProps<ReturnRequest>) {
  const translateKey = useTranslateKey();
  const [reason, setReason] = useState('');
  const reasonId = `${formId}-reason`;
  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        submit({ reason: reason.trim() });
      }}
    >
      <Stack gap="2xs">
        <label htmlFor={reasonId} className="text-step--1 font-semibold">
          {translateKey('entity:return-request.fields.declineReason')}
        </label>
        <TextInput
          id={reasonId}
          value={reason}
          maxLength={500}
          autoComplete="off"
          onChange={event => setReason(event.target.value)}
        />
      </Stack>
    </form>
  );
}
