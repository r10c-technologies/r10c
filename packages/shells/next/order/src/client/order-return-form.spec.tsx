import { OrderItem, ProductOrder } from '@r10c/business-ts-order-management';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { createClientAdapters } from './adapters/create-client-adapters.js';
import { OrderProvider } from './order-context.js';
import { PRODUCT_RETURN_FORM, ReturnForm } from './order-return-form.js';

const line = (
  name: string,
  quantity: number,
  members: Partial<OrderItem> = {},
) =>
  Object.assign(new OrderItem(`o-${name}`, name, quantity, 100, 'GTQ'), {
    saleUnit: 'UN',
    ...members,
  });

const anOrder = (items: OrderItem[]) =>
  Object.assign(new ProductOrder('party-1'), {
    id: 'ord-1',
    status: 'fulfilled',
    items,
  }) as ProductOrder;

const mount = (order: ProductOrder) => {
  const submit = vi.fn();
  render(
    <OrderProvider adapters={createClientAdapters()}>
      <ReturnForm record={order} formId="verb-form" submit={submit} />
      <button type="submit" form="verb-form">
        Send
      </button>
    </OrderProvider>,
  );
  return submit;
};

describe('ReturnForm', () => {
  it('is the form the verb names', () => {
    expect(PRODUCT_RETURN_FORM).toBe('product-return');
  });

  it('offers each line with something left, and sends what came back and why', async () => {
    const submit = mount(
      anOrder([
        line('Lámpara', 3, { returnedQuantity: 1 }),
        line('Pantalla', 1, { returnedQuantity: 1 }),
      ]),
    );

    expect(screen.queryByLabelText('Pantalla')).toBeNull();
    expect(screen.queryByText(/Infinity/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Lámpara'), {
      target: { value: '2' },
    });
    fireEvent.blur(screen.getByLabelText('Lámpara'));
    await userEvent.type(
      screen.getByLabelText(/Motivo|Reason/),
      '  No encendía ',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit).toHaveBeenCalledWith({
      lines: [{ itemIndex: 0, quantity: 2 }],
      reason: 'No encendía',
    });
  });

  it('says so when nothing is left to return, and sends no line', async () => {
    const submit = mount(
      anOrder([line('Lámpara', 1, { returnedQuantity: 1 })]),
    );

    expect(screen.getByTestId('return-nothing-left')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(submit).toHaveBeenCalledWith({ lines: [], reason: '' });
  });
});
