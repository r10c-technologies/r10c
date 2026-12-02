import { ReturnRequest } from '@r10c/business-ts-order-management';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { createClientAdapters } from './adapters/create-client-adapters.js';
import { OrderProvider } from './order-context.js';
import {
  AcceptReturnRequestForm,
  DeclineReturnRequestForm,
  RETURN_REQUEST_ACCEPT_FORM,
  RETURN_REQUEST_DECLINE_FORM,
} from './return-request-forms.js';

const request = Object.assign(new ReturnRequest(), { id: 'rq-1' });

const mount = (Form: typeof AcceptReturnRequestForm) => {
  const submit = vi.fn();
  render(
    <OrderProvider adapters={createClientAdapters()}>
      <Form record={request} formId="verb-form" submit={submit} />
      <button type="submit" form="verb-form">
        Send
      </button>
    </OrderProvider>,
  );
  return submit;
};

describe('the return-request forms', () => {
  it('are the forms the verbs name', () => {
    expect([RETURN_REQUEST_ACCEPT_FORM, RETURN_REQUEST_DECLINE_FORM]).toEqual([
      'return-request-accept',
      'return-request-decline',
    ]);
  });

  it('accepts over the counter unless a pickup is chosen', async () => {
    const submit = mount(AcceptReturnRequestForm);

    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await userEvent.click(screen.getByTestId('return-request-mode-pickup'));
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit.mock.calls).toEqual([
      [{ mode: 'counter' }],
      [{ mode: 'pickup' }],
    ]);
  });

  it('declines with the reason typed, trimmed', async () => {
    const submit = mount(DeclineReturnRequestForm);

    await userEvent.type(screen.getByRole('textbox'), '  Usado ');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit).toHaveBeenCalledWith({ reason: 'Usado' });
  });
});
