'use client';

import type { Formatters } from '@entifix/core';
import { EntityColumn, useFormatters, useT } from '@entifix/react-controls';
import { SalesChannelTypes } from '@r10c/business-ts-sales-vocabulary';
import type { Agreement } from '@r10c/business-ts-settlement-management';

/**
 * A rate in basis points as the percentage a merchant reads: `800` is `8`, and
 * `1250` is `12.5`. Basis points are the operator form's unit, never the list's.
 */
const percentOf = (basisPoints: number, formatters: Formatters) =>
  formatters.number(basisPoints / 100, { maximumFractionDigits: 2 });

/** The agreement's default rate, as a percentage. */
export function AgreementRateCell({ agreement }: { agreement: Agreement }) {
  const st = useT('r10c');
  const formatters = useFormatters();
  return (
    <>
      {st('settlement.agreement.percent', {
        value: percentOf(agreement.commissionBasisPoints, formatters),
      })}
    </>
  );
}

/**
 * The per-channel rates, each named by its channel, in the vocabulary's order.
 * A map, so the generic cell would print it as `[object Object]` (#785).
 */
export function AgreementChannelRatesCell({
  agreement,
}: {
  agreement: Agreement;
}) {
  const st = useT('r10c');
  const et = useT('entity');
  const formatters = useFormatters();
  const rates = agreement.channelCommissionBasisPoints ?? {};
  const named = SalesChannelTypes.flatMap(channel => {
    const rate = rates[channel];
    return rate === undefined
      ? []
      : [
          st('settlement.agreement.channelRate', {
            channel: et(`sales-channel.values.type.${channel}`),
            value: percentOf(rate, formatters),
          }),
        ];
  });
  return named.length === 0
    ? st('settlement.agreement.noChannelRates')
    : named.join(' · ');
}

function RateHeader() {
  const st = useT('r10c');
  return <>{st('settlement.agreement.rate')}</>;
}

function ChannelRatesHeader() {
  const st = useT('r10c');
  return <>{st('settlement.agreement.channelRates')}</>;
}

/**
 * The list's rate columns, headed for the reader rather than the form. An
 * array, never a fragment: the table reads its slots off its direct children,
 * and a fragment hides them.
 */
export const AGREEMENT_COLUMNS = [
  <EntityColumn<Agreement>
    key="rate"
    field="commissionBasisPoints"
    header={<RateHeader />}
    render={agreement => <AgreementRateCell agreement={agreement} />}
  />,
  <EntityColumn<Agreement>
    key="channels"
    field="channelCommissionBasisPoints"
    header={<ChannelRatesHeader />}
    render={agreement => <AgreementChannelRatesCell agreement={agreement} />}
  />,
];
