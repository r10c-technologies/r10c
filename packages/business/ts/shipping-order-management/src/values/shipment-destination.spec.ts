import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { decodeShipmentDestination } from './shipment-destination.js';

const where = {
  departamento: '01',
  municipio: '0108',
  zona: 4,
  addressLine: '5a avenida 12-34',
  reference: 'portón negro',
};

describe('decodeShipmentDestination', () => {
  it('stores who receives the parcel and where, with no email', async () => {
    const row = await Effect.runPromise(
      decodeShipmentDestination({
        name: ' Ana ',
        phone: '5555 1234',
        destination: where,
      }),
    );

    expect([
      row.name,
      row.phone,
      row.departamento,
      row.municipio,
      row.zona,
      row.addressLine,
      row.reference,
    ]).toEqual([
      'Ana',
      '+50255551234',
      '01',
      '0108',
      4,
      '5a avenida 12-34',
      'portón negro',
    ]);
    expect('email' in row).toBe(false);
  });

  it('refuses with every field it got wrong, under /destination', async () => {
    const missing = await Effect.runPromise(
      Effect.flip(decodeShipmentDestination(undefined)),
    );
    const partial = await Effect.runPromise(
      Effect.flip(
        decodeShipmentDestination({
          name: 'Ana',
          phone: '5555-1234',
          destination: { ...where, municipio: '0201' },
        }),
      ),
    );

    expect(missing.errors.map(error => error.pointer)).toEqual([
      '/destination/name',
      '/destination/phone',
      '/destination/destination/departamento',
      '/destination/destination/municipio',
      '/destination/destination/addressLine',
    ]);
    expect(partial.errors.map(error => error.code)).toEqual([
      'municipioOutsideDepartamento',
    ]);
  });
});

describe('a destination as a dispatcher reads it (#783)', () => {
  it('names its departamento and municipio from their codes', async () => {
    const { ShipmentDestination } = await import('./shipment-destination.js');
    const { describeEntityColumns } = await import('@entifix/core');
    const where = new ShipmentDestination();
    where.departamento = '01';
    where.municipio = '0108';
    expect([where.departamentoName, where.municipioName]).toEqual([
      'Guatemala',
      'Mixco',
    ]);
    // A code the table does not know reads as itself.
    where.municipio = '9999';
    expect(where.municipioName).toBe('9999');
    where.departamento = '99';
    expect(where.departamentoName).toBe('99');

    const drawn = new Map(
      describeEntityColumns(ShipmentDestination).map(member => [
        member.name,
        member.presentation,
      ]),
    );
    expect(drawn.get('departamento')).toBe('none');
    expect(drawn.get('departamentoName')).toBeUndefined();
    // Derived, so readonly: never sent or stored.
    expect(
      describeEntityColumns(ShipmentDestination).find(
        member => member.name === 'municipioName',
      )?.readonly,
    ).toBe(true);
  });
});
