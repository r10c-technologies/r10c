import type { Locale } from '@entifix/core';
import { getServerTFor } from '@entifix/i18n';
import {
  Cluster,
  Money,
  Stack,
  StatusTag,
  SubmitButton,
  Text,
} from '@entifix/react-controls/primitives';

import { acceptAdjustment, rejectAdjustment } from '../cart/adjustment-action';
import type { ReceiptOrder } from '../cart/receipt-state';
import { quantityLabel } from '../catalog/price-basis';

const TONE = {
  proposed: 'warning',
  accepted: 'info',
  applied: 'success',
  rejected: 'neutral',
  failed: 'danger',
} as const;

/**
 * A seller's adjustment of measured lines before payment, on the buyer's
 * receipt (ADR 0092 §3): each line as ordered and as measured, the new total,
 * and — while it waits — the two plain form posts that answer it, so it works
 * with scripting off. The service decides; this only offers what it shows.
 */
export function AdjustmentPanel({
  locale,
  order,
  names,
  applying = false,
}: {
  readonly locale: Locale;
  readonly order: ReceiptOrder;
  /** Each line's name, by its offering, as the card shows it. */
  readonly names: ReadonlyMap<string, string>;
  /**
   * The buyer's acceptance started the flow that applies it, which the read
   * may not show yet: what they answered is no longer offered to answer.
   */
  readonly applying?: boolean;
}) {
  const t = getServerTFor(locale, 'r10c');
  const read = order.adjustment;
  if (read === undefined) return undefined;
  const adjustment =
    applying && read.status === 'proposed'
      ? { ...read, status: 'accepted' as const }
      : read;
  const asLabel = quantityLabel(
    (key, values) => (values ? t(key, values) : t(key)),
    locale,
  );
  const unitOf = (itemIndex: number) =>
    order.lines.find(line => line.itemIndex === itemIndex);
  return (
    <Stack gap="2xs" data-testid={`adjustment-${order.vendorId}`}>
      <span>
        <StatusTag tone={TONE[adjustment.status]}>
          {t(`storefront.order.adjustment.status.${adjustment.status}`)}
        </StatusTag>
      </span>
      {adjustment.status === 'proposed' ? (
        <Text muted>{t('storefront.order.adjustment.intro')}</Text>
      ) : undefined}
      <Stack gap="3xs" data-testid="adjustment-lines">
        {adjustment.lines.map(adjusted => {
          const line = unitOf(adjusted.itemIndex);
          if (line === undefined) return undefined;
          return (
            <Text key={adjusted.itemIndex}>
              {t('storefront.order.adjustment.line', {
                name: names.get(line.offeringId) ?? line.offeringId,
                from: asLabel(adjusted.from, line.unit),
                to: asLabel(adjusted.to, line.unit),
              })}
            </Text>
          );
        })}
      </Stack>
      <Text data-testid="adjustment-total">
        {t('storefront.order.adjustment.total')}{' '}
        <Money
          amount={adjustment.total}
          currency={order.total.currency}
          unit="minor"
          locale={locale}
        />
      </Text>
      {adjustment.status === 'proposed' ? (
        <Cluster gap="s">
          <form action={acceptAdjustment}>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="orderId" value={order.orderId} />
            <input type="hidden" name="adjustmentId" value={adjustment.id} />
            <SubmitButton>
              {t('storefront.order.adjustment.accept')}
            </SubmitButton>
          </form>
          <form action={rejectAdjustment}>
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="orderId" value={order.orderId} />
            <input type="hidden" name="adjustmentId" value={adjustment.id} />
            <SubmitButton variant="secondary">
              {t('storefront.order.adjustment.reject')}
            </SubmitButton>
          </form>
        </Cluster>
      ) : undefined}
      {adjustment.status === 'failed' || adjustment.status === 'rejected' ? (
        <Text muted>{t('storefront.order.adjustment.asPlaced')}</Text>
      ) : undefined}
    </Stack>
  );
}
