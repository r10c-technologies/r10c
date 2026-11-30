import { describeEntityUseCases, extractUseCase } from '@entifix/core';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { SalesChannel } from '../../entities/sales-channel/index.js';
import {
  COUNTER_TENDERS,
  CounterSalePayload,
  SELL_AT_CHANNEL,
  SellAtChannelUC,
} from './sell-at-channel.uc.js';

const channel = (
  status: 'active' | 'inactive',
  type: 'counter' | 'storefront' = 'counter',
) => {
  const record = new SalesChannel('Mostrador principal', type);
  record.id = 'sales-channel-counter';
  record.status = status;
  return record;
};

describe('SELL_AT_CHANNEL', () => {
  it('derives the verb from the use case, so `sell` is written once', () => {
    // The source scan checks this string against the grant table, which is the
    // only other place it appears.
    expect(SELL_AT_CHANNEL).toBe('sales-management:sales-channel:sell');
  });
});

describe('SellAtChannelUC', () => {
  it('lets a sale through an active channel', () => {
    const active = channel('active');

    expect(Effect.runSync(SellAtChannelUC.run(active))).toBe(active);
  });

  it('refuses a retired channel, which the UI hiding it would not, naming it', () => {
    // A channel is retired by state rather than deletion, because every order
    // placed through one keeps referring to it — so it stays readable, stays
    // pickable by anything that does not check, and would keep taking sales the
    // vendor believes are impossible.
    expect(
      Effect.runSync(Effect.flip(SellAtChannelUC.run(channel('inactive')))),
    ).toMatchObject({
      _tag: 'ChannelInactive',
      code: 'channelInactive',
      channelId: 'sales-channel-counter',
    });
  });

  it('refuses a sale through the storefront channel, whose money the platform takes', () => {
    // Rung up at the counter, the vendor holds the cash; recorded on the
    // storefront channel, settlement would read it as platform-collected.
    expect(
      Effect.runSync(
        Effect.flip(SellAtChannelUC.run(channel('active', 'storefront'))),
      ),
    ).toMatchObject({
      _tag: 'ChannelNotAtCounter',
      code: 'channelNotAtCounter',
      channelId: 'sales-channel-counter',
    });
  });

  it('takes only what a counter is paid with', () => {
    expect(COUNTER_TENDERS).toEqual(['cash', 'card', 'account']);
  });

  it('declares the till body it takes and every refusal its endpoint answers', () => {
    const sell = describeEntityUseCases(SalesChannel).find(
      useCase => useCase.key === 'sell',
    );
    const declared = extractUseCase(SellAtChannelUC);

    expect(sell?.binding).toBe('entity');
    expect(declared.payload).toBe(CounterSalePayload);
    expect(declared.errors?.map(failure => failure.name)).toEqual([
      'NotFound',
      'ChannelInactive',
      'ChannelNotAtCounter',
      'OfferingNotYours',
      'CustomerRequired',
      'CustomerRetired',
      'InvalidBody',
      'QuantityUnreadable',
      'QuantityBelowMinimum',
      'QuantityOffStep',
      'QuantityAboveMaximum',
      'LineBelowOneMinorUnit',
      'FlowNotStarted',
    ]);
  });
});
