'use client';

import type { EntityVerbFormProps } from '@entifix/next-shell';
import {
  Money,
  Stack,
  Text,
  TextInput,
  useLocale,
  useT,
  useTranslateKey,
} from '@entifix/react-controls';
import type { VendorPayout } from '@r10c/business-ts-settlement-management';
import { useState } from 'react';

/** The name `disburse` declares its form under. */
export const DISBURSEMENT_FORM = 'vendor-payout-disbursement';

/**
 * Recording the transfer that paid a payout (ADR 0058 §9): the amount it
 * pays, and the bank's reference for it. The money moved at the bank; this
 * is the platform's record that it did.
 */
export function DisbursementForm({
  record,
  formId,
  submit,
}: EntityVerbFormProps<VendorPayout>) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const [transferReference, setTransferReference] = useState('');
  const id = `${formId}-reference`;
  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        submit({ transferReference });
      }}
    >
      <Stack gap="s">
        <Text muted data-testid="disbursement-amount">
          {t('settlement.disbursement.hint')}{' '}
          <Money
            amount={record.amount}
            currency={record.currency}
            unit="minor"
            locale={locale}
          />
        </Text>
        <label htmlFor={id} className="text-step--1 font-semibold">
          {translateKey('entity:vendor-payout.fields.transferReference')}
        </label>
        <TextInput
          id={id}
          required
          autoComplete="off"
          value={transferReference}
          onChange={event => setTransferReference(event.currentTarget.value)}
        />
      </Stack>
    </form>
  );
}
