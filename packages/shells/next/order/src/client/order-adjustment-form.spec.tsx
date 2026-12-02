import { OrderItem, ProductOrder } from '@r10c/business-ts-order-management';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { createClientAdapters } from './adapters/create-client-adapters.js';
import {
  AdjustmentForm,
  ORDER_ADJUSTMENT_FORM,
} from './order-adjustment-form.js';
import { OrderProvider } from './order-context.js';

const line = (
  name: string,
  quantity: number,
  members: Partial<OrderItem> = {},
) =>
  Object.assign(new OrderItem(`o-${name}`, name, quantity, 100, 'GTQ'), {
    saleUnit: 'M',
    ...members,
  });

const anOrder = (items: OrderItem[]) =>
  Object.assign(new ProductOrder('party-1'), {
    id: 'ord-1',
    status: 'awaiting-payment',
    items,
  }) as ProductOrder;

const mount = (order: ProductOrder) => {
  const submit = vi.fn();
  render(
    <OrderProvider adapters={createClientAdapters()}>
      <AdjustmentForm record={order} formId="verb-form" submit={submit} />
      <button type="submit" form="verb-form">
        Send
      </button>
    </OrderProvider>,
  );
  return submit;
};

describe('AdjustmentForm', () => {
  it('is the form the verb names', () => {
    expect(ORDER_ADJUSTMENT_FORM).toBe('order-adjustment');
  });

  it('offers each measured line at what was ordered, and sends only what changed', async () => {
    const submit = mount(
      anOrder([
        line('Cable', 2500),
        line('Cadena', 1000),
        line('Caja', 1, { stockOfferingId: 'base', saleUnit: 'UN' }),
        line('Kit', 1, { kitComponents: [], saleUnit: 'UN' }),
      ]),
    );

    // What was ordered, in the line's own unit — never its scaled integer.
    expect(screen.getByText(/2[.,]5 /)).toBeInTheDocument();
    expect(screen.queryByLabelText('Caja')).toBeNull();
    expect(screen.queryByLabelText('Kit')).toBeNull();
    fireEvent.change(screen.getByLabelText('Cable'), {
      target: { value: '2.37' },
    });
    fireEvent.blur(screen.getByLabelText('Cable'));
    fireEvent.change(screen.getByLabelText('Cadena'), {
      target: { value: '1' },
    });
    fireEvent.blur(screen.getByLabelText('Cadena'));
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit).toHaveBeenCalledWith({
      lines: [{ itemIndex: 0, quantity: 2370 }],
    });
  });

  it('says so when no line is measured, and sends none', async () => {
    const submit = mount(
      anOrder([line('Caja', 1, { stockOfferingId: 'base', saleUnit: 'UN' })]),
    );

    expect(
      screen.getByTestId('adjustment-nothing-measured'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(submit).toHaveBeenCalledWith({ lines: [] });
  });
});
