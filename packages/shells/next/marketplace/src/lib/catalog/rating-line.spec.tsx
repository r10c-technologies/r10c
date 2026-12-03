import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RatingLine } from './rating-line';

describe('RatingLine (ADR 0094)', () => {
  it('paints the short line and speaks the whole phrase', () => {
    render(
      <RatingLine
        short="★ 4,5 (3 valoraciones)"
        spoken="4,5 de 5 estrellas, 3 valoraciones"
        testId="card-rating"
      />,
    );

    const line = screen.getByTestId('card-rating');
    expect(line.querySelector('[aria-hidden="true"]')?.textContent).toBe(
      '★ 4,5 (3 valoraciones)',
    );
    expect(line.querySelector('.sr-only')?.textContent).toBe(
      '4,5 de 5 estrellas, 3 valoraciones',
    );
  });
});
