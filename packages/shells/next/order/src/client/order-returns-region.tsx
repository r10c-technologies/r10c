'use client';

import { type EntityRepositoryTag, loadUCFactory } from '@entifix/business';
import { formattingLocale } from '@entifix/core';
import {
  Button,
  Money,
  Stack,
  Text,
  useLocale,
  useT,
  useTranslateKey,
} from '@entifix/react-controls';
import { entityQueryScope, useDataLoading } from '@entifix/react-integration';
import {
  type ProductOrder,
  ProductReturn,
} from '@r10c/business-ts-order-management';

import { useOrderAdapters } from './order-context';

/** The most returns one order lists: a sale is returned in a few parts at most. */
export const ORDER_RETURNS = 50;

/**
 * The returns of one order (ADR 0089), on its record page: when each was
 * recorded, where it stands, what it gave back and the credit note it was
 * issued. Read-only — a return is recorded by the order's `return` verb and
 * moved only by its flow. Shown only on an order that was handed over.
 */
export function OrderReturnsRegion({
  order,
}: {
  readonly order: ProductOrder;
}) {
  const t = useT('r10c');
  const translateKey = useTranslateKey();
  const locale = useLocale();
  const { productReturnRest } = useOrderAdapters();
  const { isLoading, items, error, refetch } = useDataLoading<
    ProductReturn,
    EntityRepositoryTag
  >({
    uc: loadUCFactory<ProductReturn>(),
    ctx: productReturnRest,
    initialPageSize: ORDER_RETURNS,
    baseFiltering: {
      operator: 'and',
      values: [
        { property: 'orderId', operator: 'eq', value: String(order.id) },
      ],
    },
    initialSorting: { 0: { property: 'recordedAt', type: 'desc' } },
    queryKey: [...entityQueryScope(ProductReturn), 'order', String(order.id)],
  });
  const day = new Intl.DateTimeFormat(formattingLocale(locale), {
    dateStyle: 'medium',
  });
  const body =
    error !== undefined ? (
      <Stack gap="xs">
        <Text data-testid="order-returns-failed">
          {t('order.returns.failed')}
        </Text>
        <Button variant="secondary" onClick={() => void refetch()}>
          {t('order.returns.retry')}
        </Button>
      </Stack>
    ) : isLoading ? null : items.length === 0 ? (
      <Text muted data-testid="order-returns-none">
        {t('order.returns.none')}
      </Text>
    ) : (
      <ul className="m-0 list-none p-0" data-testid="order-returns">
        {items.map(each => (
          <li key={String(each.id)} className="py-3xs">
            <Stack gap="3xs">
              <Text>
                {each.recordedAt === undefined
                  ? null
                  : `${day.format(new Date(each.recordedAt))} · `}
                {translateKey(
                  `entity:product-return.values.status.${each.status}`,
                )}
                {' · '}
                <Money
                  amount={each.amount}
                  currency={each.currency}
                  unit="minor"
                  locale={locale}
                />
              </Text>
              {each.reason === '' ? null : <Text muted>{each.reason}</Text>}
              {each.fiscalAuthorization === undefined ? null : (
                <Text muted>
                  {t('order.returns.creditNote', {
                    authorization: each.fiscalAuthorization,
                  })}
                </Text>
              )}
            </Stack>
          </li>
        ))}
      </ul>
    );
  return (
    <section aria-labelledby="order-returns-title">
      <Stack gap="s">
        <h2 id="order-returns-title" className="text-step-1 font-semibold">
          {t('order.returns.title')}
        </h2>
        {body}
      </Stack>
    </section>
  );
}
