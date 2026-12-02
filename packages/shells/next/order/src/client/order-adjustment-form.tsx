'use client';

import type { EntityVerbFormProps } from '@entifix/next-shell';
import {
  QuantityInput,
  Stack,
  Text,
  useLocale,
  useT,
  useTranslateKey,
} from '@entifix/react-controls';
import type { ProductOrder } from '@r10c/business-ts-order-management';
import {
  formatQuantity,
  SALE_UNIT_SYMBOL_KEY,
  type SaleUnit,
  saleUnitScale,
} from '@r10c/business-ts-sales-vocabulary';
import { useState } from 'react';

/** The name the `adjust-lines` verb declares its form under. */
export const ORDER_ADJUSTMENT_FORM = 'order-adjustment';

/**
 * What `adjust-lines` asks for (ADR 0092 §2): the quantity each measured line
 * actually came to, in its own unit and scale, starting from what was
 * ordered. Only a line holding its own stock is offered — a presentation or a
 * kit is not measured — and only a changed line is sent. The service prices
 * it on the placed terms and refuses a cut too far from the order.
 */
export function AdjustmentForm({
  record,
  formId,
  submit,
}: EntityVerbFormProps<ProductOrder>) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const [quantities, setQuantities] = useState<Record<number, number>>({});
  const measured = record.items
    .map((item, itemIndex) => ({ item, itemIndex }))
    .filter(
      ({ item }) =>
        item.stockOfferingId === undefined && item.kitComponents === undefined,
    );
  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        submit({
          lines: measured
            .filter(
              ({ item, itemIndex }) =>
                (quantities[itemIndex] ?? item.quantity) !== item.quantity,
            )
            .map(({ itemIndex }) => ({
              itemIndex,
              quantity: quantities[itemIndex] as number,
            })),
        });
      }}
    >
      <Stack gap="s">
        <Text muted>{t('order.adjustmentForm.intro')}</Text>
        {measured.length === 0 ? (
          <Text muted data-testid="adjustment-nothing-measured">
            {t('order.adjustmentForm.nothingMeasured')}
          </Text>
        ) : (
          measured.map(({ item, itemIndex }) => {
            // Every order line states its unit (ADR 0082 §6).
            const unit = item.saleUnit as SaleUnit;
            const symbol = translateKey(`${SALE_UNIT_SYMBOL_KEY}.${unit}`);
            const scale = saleUnitScale(unit);
            return (
              <Stack key={itemIndex} gap="3xs">
                <QuantityInput
                  id={`${formId}-line-${String(itemIndex)}`}
                  label={item.name}
                  value={quantities[itemIndex] ?? item.quantity}
                  min={1}
                  scale={scale}
                  unit={symbol}
                  onChange={quantity =>
                    setQuantities(current => ({
                      ...current,
                      [itemIndex]: quantity,
                    }))
                  }
                />
                <Text muted>
                  {t('order.adjustmentForm.ordered', {
                    quantity: `${formatQuantity(item.quantity, unit, locale)} ${symbol}`,
                  })}
                </Text>
              </Stack>
            );
          })
        )}
      </Stack>
    </form>
  );
}
