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
import { TextInput } from '@entifix/react-controls/primitives';
import {
  type ProductOrder,
  returnableOf,
} from '@r10c/business-ts-order-management';
import {
  formatQuantity,
  SALE_UNIT_SYMBOL_KEY,
  type SaleUnit,
  saleUnitScale,
} from '@r10c/business-ts-sales-vocabulary';
import { useState } from 'react';

/** The name the `return` verb declares its form under. */
export const PRODUCT_RETURN_FORM = 'product-return';

/**
 * What `return` asks for (ADR 0089): how much of each line came back, in the
 * line's own unit and scale, and why. A line with nothing left to return is
 * not offered; the service prices what is sent and refuses past what is left.
 */
export function ReturnForm({
  record,
  formId,
  submit,
}: EntityVerbFormProps<ProductOrder>) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const [quantities, setQuantities] = useState<Record<number, number>>({});
  const [reason, setReason] = useState('');
  const reasonId = `${formId}-reason`;
  const open = record.items
    .map((item, itemIndex) => ({ item, itemIndex, left: returnableOf(item) }))
    .filter(line => line.left > 0);
  return (
    <form
      id={formId}
      onSubmit={event => {
        event.preventDefault();
        submit({
          lines: Object.entries(quantities)
            .filter(([, quantity]) => quantity > 0)
            .map(([itemIndex, quantity]) => ({
              itemIndex: Number(itemIndex),
              quantity,
            })),
          reason: reason.trim(),
        });
      }}
    >
      <Stack gap="s">
        {open.length === 0 ? (
          <Text muted data-testid="return-nothing-left">
            {t('order.returnForm.nothingLeft')}
          </Text>
        ) : (
          open.map(({ item, itemIndex, left }) => {
            // Every order line states its unit, or its write was refused
            // (ADR 0082 §6).
            const unit = item.saleUnit as SaleUnit;
            const scale = saleUnitScale(unit);
            return (
              <Stack key={itemIndex} gap="3xs">
                <QuantityInput
                  id={`${formId}-line-${String(itemIndex)}`}
                  label={item.name}
                  value={quantities[itemIndex] ?? 0}
                  min={0}
                  max={left}
                  scale={scale}
                  unit={translateKey(`${SALE_UNIT_SYMBOL_KEY}.${unit}`)}
                  onChange={quantity =>
                    setQuantities(current => ({
                      ...current,
                      [itemIndex]: quantity,
                    }))
                  }
                />
                <Text muted>
                  {t('order.returnForm.left', {
                    quantity: `${formatQuantity(left, unit, locale)} ${translateKey(`${SALE_UNIT_SYMBOL_KEY}.${unit}`)}`,
                  })}
                </Text>
              </Stack>
            );
          })
        )}
        <label htmlFor={reasonId} className="text-step--1 font-semibold">
          {translateKey('entity:product-return.fields.reason')}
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
