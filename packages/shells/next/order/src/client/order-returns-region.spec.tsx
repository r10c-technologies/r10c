import { EntityRepositoryTag } from '@entifix/business';
import type { Entity } from '@entifix/core';
import { EntifixQueryProvider } from '@entifix/react-integration';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import {
  ProductOrder,
  ProductReturn,
} from '@r10c/business-ts-order-management';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Context, Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { createClientAdapters } from './adapters/create-client-adapters.js';
import { OrderProvider } from './order-context.js';
import { orderRegions } from './order-crud.js';
import { OrderReturnsRegion } from './order-returns-region.js';

const anOrder = () =>
  Object.assign(new ProductOrder('party-1'), {
    id: 'ord-1',
    status: 'partially-returned',
  }) as ProductOrder;

const aReturn = (members: Partial<ProductReturn>) =>
  Object.assign(new ProductReturn(), {
    orderId: 'ord-1',
    status: 'settled',
    amount: 1050,
    currency: 'GTQ',
    reason: '',
    ...members,
  });

const mount = (repository: Context.Context<EntityRepositoryTag>) =>
  render(
    <EntifixQueryProvider>
      <OrderProvider
        adapters={{ ...createClientAdapters(), productReturnRest: repository }}
      >
        <OrderReturnsRegion order={anOrder()} />
      </OrderProvider>
    </EntifixQueryProvider>,
  );

const holding = (returns: ProductReturn[]) =>
  Context.make(
    EntityRepositoryTag,
    makeInMemoryEntityRepository(returns as Entity[]),
  );

describe('OrderReturnsRegion', () => {
  it('lists the order’s returns: when, where each stands, what it gave back, its credit note', async () => {
    mount(
      holding([
        aReturn({
          id: 'r-1',
          recordedAt: new Date('2026-11-30T12:00:00Z'),
          reason: 'No encendía',
          fiscalAuthorization: 'NC-1',
        }),
        aReturn({ id: 'r-2', orderId: 'ord-2' }),
        aReturn({ id: 'r-3', status: 'pending' }),
      ]),
    );

    const list = await screen.findByTestId('order-returns');
    expect(list.querySelectorAll('li')).toHaveLength(2);
    expect(list).toHaveTextContent('No encendía');
    expect(list).toHaveTextContent('NC-1');
  });

  it('says the order has none', async () => {
    mount(holding([]));

    expect(await screen.findByTestId('order-returns-none')).toBeInTheDocument();
  });

  it('says a failed read failed, and reads again on retry', async () => {
    let fail = true;
    const flaky = Context.make(EntityRepositoryTag, {
      ...makeInMemoryEntityRepository([aReturn({ id: 'r-1' })] as Entity[]),
      load: (request: never) =>
        fail
          ? Effect.fail({ _tag: 'Unavailable', dependency: 'order' } as never)
          : makeInMemoryEntityRepository([
              aReturn({ id: 'r-1' }),
            ] as Entity[]).load(request),
    } as never);
    mount(flaky);

    expect(
      await screen.findByTestId('order-returns-failed'),
    ).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button'));
    expect(await screen.findByTestId('order-returns')).toBeInTheDocument();
  });
});

describe('the order’s regions', () => {
  it('show the returns of an order handed over, and none before', () => {
    const of = (status: ProductOrder['status']) =>
      orderRegions(Object.assign(anOrder(), { status })).map(
        region => region.key,
      );

    expect(of('confirmed')).toEqual(['payment']);
    expect(of('fulfilled')).toEqual(['payment', 'returns']);
    expect(of('returned')).toEqual(['payment', 'returns']);
  });
});
