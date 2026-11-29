import { Agreement } from '@r10c/business-ts-settlement-management';
import { render, screen } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import {
  AGREEMENT_COLUMNS,
  AgreementChannelRatesCell,
  AgreementRateCell,
} from './agreement-columns.js';

const agreementWith = (
  basisPoints: number,
  channels?: Agreement['channelCommissionBasisPoints'],
) => {
  const agreement = new Agreement();
  agreement.commissionBasisPoints = basisPoints;
  if (channels !== undefined) agreement.channelCommissionBasisPoints = channels;
  return agreement;
};

describe('the agreement list columns (#785)', () => {
  it('reads the default rate as a percentage, never in basis points', () => {
    render(<AgreementRateCell agreement={agreementWith(1250)} />);
    // In the host's number format (the decimal separator is the locale's).
    expect(screen.getByText(/^12[.,]5 %$/)).toBeInTheDocument();
  });

  it('names each channel rate in the vocabulary order', () => {
    render(
      <AgreementChannelRatesCell
        agreement={agreementWith(800, { counter: 0, storefront: 900 })}
      />,
    );
    expect(screen.getByText(/: 9 % · .*: 0 %$/)).toBeInTheDocument();
  });

  it('says there are no channel rates, rather than printing an object', () => {
    render(<AgreementChannelRatesCell agreement={agreementWith(800)} />);
    expect(screen.queryByText(/object/)).toBeNull();
    expect(document.body.textContent).not.toBe('');
  });

  it('heads both columns for the reader and renders their cells', () => {
    const agreement = agreementWith(800, { counter: 0 });
    for (const column of AGREEMENT_COLUMNS as ReactElement<{
      header: ReactNode;
      render: (item: Agreement) => ReactNode;
    }>[]) {
      const { unmount } = render(
        <>
          {column.props.header}
          {column.props.render(agreement)}
        </>,
      );
      expect(document.body.textContent).not.toMatch(/settlement\.agreement/);
      unmount();
    }
  });
});
