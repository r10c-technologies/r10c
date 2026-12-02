import type { Locale } from '@entifix/core';
import { getServerTFor } from '@entifix/i18n';
import {
  Stack,
  StatusTag,
  SubmitButton,
  Text,
  TextInput,
} from '@entifix/react-controls/primitives';
import { ReturnRequestReasons } from '@r10c/business-ts-order-contracts';
import { formatQuantity } from '@r10c/business-ts-sales-vocabulary';

import type { ReceiptOrder } from '../cart/receipt-state';
import {
  requestReturn,
  withdrawReturnRequest,
} from '../cart/return-request-action';
import { quantityLabel } from '../catalog/price-basis';

const TONE = {
  requested: 'warning',
  accepted: 'success',
  declined: 'danger',
  withdrawn: 'neutral',
  lapsed: 'neutral',
} as const;

/**
 * Where a buyer asks to return goods from one vendor order, and sees what the
 * seller decided (ADR 0090 §2). Plain form posts and a `<details>`
 * disclosure, so it works with scripting off; the service decides what may
 * come back, this form only offers what the receipt says is left.
 */
export function ReturnRequestPanel({
  locale,
  order,
  names,
}: {
  readonly locale: Locale;
  readonly order: ReceiptOrder;
  /** Each line's name, by its offering, as the card shows it. */
  readonly names: ReadonlyMap<string, string>;
}) {
  const t = getServerTFor(locale, 'r10c');
  const request = order.returnRequest;
  const open = request?.status === 'requested';
  const asLabel = quantityLabel(
    (key, values) => (values ? t(key, values) : t(key)),
    locale,
  );
  const lines = order.lines.filter(line => (line.returnable ?? 0) > 0);
  const formId = `return-request-${order.orderId}`;

  return (
    <Stack gap="2xs" data-testid={`return-request-${order.vendorId}`}>
      {request === undefined ? undefined : (
        <Stack gap="3xs" data-testid="return-request-status">
          <span>
            <StatusTag tone={TONE[request.status]}>
              {t(`storefront.order.returnRequest.status.${request.status}`)}
            </StatusTag>
          </span>
          {request.status === 'accepted' && request.mode !== undefined ? (
            <Text muted data-testid="return-request-mode">
              {t(`storefront.order.returnRequest.mode.${request.mode}`)}
            </Text>
          ) : undefined}
          {request.status === 'declined' &&
          request.declineReason !== undefined ? (
            <Text muted data-testid="return-request-decline-reason">
              {t('storefront.order.returnRequest.declineReason', {
                reason: request.declineReason,
              })}
            </Text>
          ) : undefined}
          {open ? (
            <form action={withdrawReturnRequest}>
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="requestId" value={request.id} />
              <SubmitButton variant="secondary">
                {t('storefront.order.returnRequest.withdraw')}
              </SubmitButton>
            </form>
          ) : undefined}
        </Stack>
      )}
      {open || order.returnable !== true ? undefined : (
        <details data-testid="return-request-form">
          <summary className="touch-target cursor-pointer underline">
            {t('storefront.order.returnRequest.open')}
          </summary>
          <form action={requestReturn} id={formId}>
            <Stack gap="2xs">
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="orderId" value={order.orderId} />
              <Text muted>{t('storefront.order.returnRequest.intro')}</Text>
              {lines.map(line => {
                const inputId = `${formId}-qty-${String(line.itemIndex)}`;
                return (
                  <Stack key={line.itemIndex} gap="3xs">
                    <label
                      htmlFor={inputId}
                      className="text-step--1 font-semibold"
                    >
                      {names.get(line.offeringId) ?? line.offeringId}
                    </label>
                    <input
                      type="hidden"
                      name={`unit-${String(line.itemIndex)}`}
                      value={line.unit}
                    />
                    <TextInput
                      id={inputId}
                      name={`qty-${String(line.itemIndex)}`}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder={formatQuantity(0, line.unit, locale)}
                      aria-describedby={`${inputId}-hint`}
                      className="w-full min-w-0"
                    />
                    <Text muted id={`${inputId}-hint`}>
                      {t('storefront.order.returnRequest.left', {
                        quantity: asLabel(line.returnable ?? 0, line.unit),
                      })}
                    </Text>
                  </Stack>
                );
              })}
              <label className="text-step--1 flex flex-col gap-3xs font-semibold">
                {t('storefront.order.returnRequest.reason')}
                <select
                  name="reason"
                  defaultValue="damaged"
                  className="min-h-11 rounded-md border border-border bg-surface px-2xs font-normal text-content"
                >
                  {ReturnRequestReasons.map(reason => (
                    <option key={reason} value={reason}>
                      {t(`storefront.order.returnRequest.reasons.${reason}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-step--1 flex flex-col gap-3xs font-semibold">
                {t('storefront.order.returnRequest.note')}
                <TextInput
                  name="note"
                  maxLength={500}
                  autoComplete="off"
                  className="w-full min-w-0 font-normal"
                />
              </label>
              <div>
                <SubmitButton variant="secondary">
                  {t('storefront.order.returnRequest.submit')}
                </SubmitButton>
              </div>
            </Stack>
          </form>
        </details>
      )}
    </Stack>
  );
}
