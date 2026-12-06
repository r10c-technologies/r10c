import { describeEntityColumns } from '@entifix/core';
import { OrderItem, ProductOrder } from '@r10c/business-ts-order-management';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { OrderItemsCell, PRODUCT_ORDER_LIST_VIEW } from './order-list-cells.js';

const orderWith = (...names: string[]) =>
  Object.assign(new ProductOrder(), {
    items: names.map(name => new OrderItem('product-offering-1', name, 1)),
  });

describe('OrderItemsCell', () => {
  it('names a single product by the name it was sold under', () => {
    render(<OrderItemsCell order={orderWith('Lámpara Aurora')} />);

    expect(screen.getByText('Lámpara Aurora')).toBeInTheDocument();
  });

  it('names the first product and counts the rest', () => {
    render(
      <OrderItemsCell order={orderWith('Lámpara Aurora', 'Foco', 'Cable')} />,
    );

    expect(screen.getByText('Lámpara Aurora y 2 más')).toBeInTheDocument();
  });

  it('renders nothing for an order with no lines', () => {
    const { container } = render(<OrderItemsCell order={orderWith()} />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe('PRODUCT_ORDER_LIST_VIEW', () => {
  it('keeps the members a row is scanned by', () => {
    for (const member of [
      'number',
      'status',
      'items',
      'totalAmount',
      'placedAt',
      'paymentMethod',
    ])
      expect(PRODUCT_ORDER_LIST_VIEW.hiddenColumns).not.toContain(member);
  });
});

describe('PRODUCT_ORDER_LIST_VIEW', () => {
  // A row is scanned by names: an id column reads as a UUID (b0-04, #566).
  it('draws no column that holds another record’s id', () => {
    const shown = describeEntityColumns(ProductOrder)
      .filter(column => column.presentation !== 'none')
      .map(column => column.name)
      .filter(name => !PRODUCT_ORDER_LIST_VIEW.hiddenColumns?.includes(name));
    expect(shown.filter(name => /Id$/.test(name))).toEqual([]);
  });
});

describe('PRODUCT_ORDER_LIST_VIEW', () => {
  // EntityTable throws on a hidden column that is no column — a member drawn
  // nowhere (`display: 'none'`) included — and takes the whole list down.
  it('hides only columns the list draws', () => {
    const drawn = describeEntityColumns(ProductOrder)
      .filter(column => column.presentation !== 'none')
      .map(column => column.name);
    expect(
      PRODUCT_ORDER_LIST_VIEW.hiddenColumns?.filter(
        name => !drawn.includes(name),
      ),
    ).toEqual([]);
  });
});
