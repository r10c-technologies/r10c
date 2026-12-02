import { describe, expect, it } from 'vitest';

import { AccountMovement } from '../entities/account-movement/index.js';
import { Customer } from '../entities/customer/index.js';
import { CustomerAccount } from '../entities/customer-account/index.js';
import {
  composeStatementMail,
  fillStatementTemplate,
} from './statement-mail.js';

const AS_OF = new Date('2026-11-30T18:00:00.000Z');

// No default parameter: an `undefined` passed in must stay undefined.
const customer = (email: string | undefined) =>
  Object.assign(new Customer('Constructora <Sol>'), { id: 'k-1', email });
const EMAIL = 'compras@example.com';

const account = () => {
  const opened = new CustomerAccount('k-1', 'GTQ');
  opened.creditLimit = 500_000;
  opened.balance = 125_050;
  return opened;
};

const movements = [
  Object.assign(
    new AccountMovement(
      'k-1',
      'opening',
      100_000,
      'GTQ',
      new Date('2026-09-16T12:00:00Z'),
    ),
    { id: 'm-1' },
  ),
  Object.assign(
    new AccountMovement(
      'k-1',
      'charge',
      25_050,
      'GTQ',
      new Date('2026-11-29T15:00:00Z'),
    ),
    { id: 'm-2', orderNumber: 'R-0042' },
  ),
];

const aging = {
  current: 25_050,
  days31to60: 0,
  days61to90: 100_000,
  over90: 0,
};

describe('the statement mail', () => {
  it('writes the account, its aging and every line, from the vendor the customer knows', () => {
    const mail = composeStatementMail({
      customer: customer(' compras@example.com '),
      account: account(),
      movements,
      aging,
      overdue: 100_000,
      asOf: AS_OF,
      vendorName: 'Ferretería Demo',
      language: 'es',
    });

    expect(mail?.text).toMatch(/Vencido: Q\s?1,000\.00/);
    expect(mail?.to).toBe('compras@example.com');
    expect(mail?.subject).toBe('Tu estado de cuenta con Ferretería Demo');
    expect(mail?.text).toContain('Hola, Constructora <Sol>:');
    expect(mail?.text).toMatch(/Saldo: Q\s?1,250\.50/);
    expect(mail?.text).toMatch(/Límite de crédito: Q\s?5,000\.00/);
    expect(mail?.text).toMatch(/Crédito disponible: Q\s?3,749\.50/);
    expect(mail?.text).toMatch(/De 61 a 90 días: Q\s?1,000\.00/);
    expect(mail?.text).toMatch(/16\/09\/2026 · Saldo inicial — Q\s?1,000\.00/);
    expect(mail?.text).toMatch(
      /Venta al crédito · pedido R-0042 — Q\s?250\.50/,
    );
    // The customer's name is text in the HTML, never markup.
    expect(mail?.html).toContain('Hola, Constructora &lt;Sol&gt;:');
    expect(mail?.html).not.toContain('<Sol>');
  });

  it('writes in English, and without a vendor name it could not read', () => {
    const mail = composeStatementMail({
      customer: customer(EMAIL),
      account: account(),
      movements: [],
      aging,
      overdue: 0,
      asOf: AS_OF,
      vendorName: '  ',
      language: 'en',
    });

    expect(mail?.subject).toBe('Your statement');
    expect(mail?.text).toContain('This is your statement as of');
    expect(mail?.text).toContain('No movements yet.');
  });

  it('writes a negative balance as the credit the customer holds', () => {
    const held = account();
    held.balance = -30_000;
    const mail = composeStatementMail({
      customer: customer(EMAIL),
      account: held,
      movements: [],
      aging: { current: 0, days31to60: 0, days61to90: 0, over90: 0 },
      overdue: 0,
      asOf: AS_OF,
      vendorName: 'Ferretería Demo',
      language: 'es',
    });

    expect(mail?.text).toMatch(/Saldo a favor: Q\s?300\.00/);
    expect(mail?.text).not.toMatch(/Saldo: /);
  });

  it('says an account was never opened, and writes nothing to nobody', () => {
    const closed = composeStatementMail({
      customer: customer(EMAIL),
      account: undefined,
      movements: [],
      aging,
      overdue: 0,
      asOf: AS_OF,
      vendorName: undefined,
      language: 'es',
    });

    expect(closed?.text).toContain(
      'Todavía no tienes una cuenta de crédito abierta.',
    );
    expect(closed?.text).not.toContain('Saldo:');
    for (const email of [undefined, '   '])
      expect(
        composeStatementMail({
          customer: customer(email),
          account: account(),
          movements,
          aging,
          overdue: 0,
          asOf: AS_OF,
          vendorName: 'Ferretería Demo',
          language: 'es',
        }),
      ).toBeUndefined();
  });
});

describe('a template', () => {
  it('fills what it is given and leaves an unknown placeholder as written', () => {
    expect(fillStatementTemplate('{{a}} y {{b}}', { a: 'uno' })).toBe(
      'uno y {{b}}',
    );
  });
});
