import { VendorPayout } from '@r10c/business-ts-settlement-management';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DisbursementForm } from './payout-forms.js';

describe('the disbursement form', () => {
  it('records the transfer’s reference against the amount it pays', () => {
    const payout = new VendorPayout('run-1', 'acme', 2300, 'GTQ');
    payout.id = 'p-1';
    const submit = vi.fn();
    render(
      <>
        <DisbursementForm record={payout} formId="f" submit={submit} />
        <button type="submit" form="f">
          Send
        </button>
      </>,
    );

    expect(screen.getByTestId('disbursement-amount').textContent).toContain(
      '23',
    );
    fireEvent.change(screen.getByLabelText('Referencia de la transferencia'), {
      target: { value: 'TRF-1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(submit).toHaveBeenCalledWith({ transferReference: 'TRF-1' });
  });
});
