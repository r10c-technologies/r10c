import { Effect } from 'effect';

import { AccountMovement } from '../entities/account-movement';
import { CustomerAccount } from '../entities/customer-account';
import {
  AccountCurrencyMismatch,
  CreditLimitExceeded,
  PaymentExceedsBalance,
} from '../failures/sales-failures';
import type {
  ChargeRequest,
  CustomerLedger,
  MovementOutcome,
  PaymentRequest,
} from '../ports/customer-ledger';
import type { AccountMovementKind } from '../values/account-movement-kind';

interface Book {
  readonly accounts: Map<string, CustomerAccount>;
  readonly movements: AccountMovement[];
  readonly commands: Map<string, AccountMovement>;
}

/**
 * The in-memory ledger, and the one write the port does not offer: an opening
 * balance, which only a customer import posts, inside its own unit
 * (ADR 0088 §8). The in-memory import commands post it through here, so the
 * statement a spec reads back is the one the import wrote.
 */
export interface InMemoryCustomerLedger extends CustomerLedger {
  readonly postOpening: (
    organizationId: string,
    customerId: string,
    opening: {
      readonly amount: number;
      readonly currency: string;
      readonly at: Date;
    },
  ) => void;
}

/**
 * A {@link CustomerLedger} held in memory, for the specs of whatever consumes
 * the port. It runs `describeCustomerLedgerContract`, so it is held to the
 * same rules as the Mongo ledger rather than being a more forgiving copy.
 */
export const makeInMemoryCustomerLedger = (
  now: () => Date = () => new Date(),
): InMemoryCustomerLedger => {
  const books = new Map<string, Book>();
  let sequence = 0;

  const bookOf = (organizationId: string) => {
    let book = books.get(organizationId);
    if (book === undefined) {
      book = { accounts: new Map(), movements: [], commands: new Map() };
      books.set(organizationId, book);
    }
    return book;
  };

  const copy = (account: CustomerAccount) => {
    const out = new CustomerAccount(account.id, account.currency);
    out.balance = account.balance;
    out.creditLimit = account.creditLimit;
    out.version = account.version;
    return out;
  };

  const append = (
    book: Book,
    customerId: string,
    kind: AccountMovementKind,
    amount: number,
    currency: string,
    extra: Partial<
      Pick<AccountMovement, 'orderId' | 'orderNumber' | 'reference'>
    >,
  ) => {
    const movement = new AccountMovement(
      customerId,
      kind,
      amount,
      currency,
      now(),
    );
    sequence += 1;
    movement.id = `account-movement-${String(sequence)}`;
    if (extra.orderId !== undefined) movement.orderId = extra.orderId;
    if (extra.orderNumber !== undefined)
      movement.orderNumber = extra.orderNumber;
    if (extra.reference !== undefined) movement.reference = extra.reference;
    book.movements.push(movement);
    // Every write that reaches here was checked against an existing account.
    const account = book.accounts.get(customerId) as CustomerAccount;
    account.balance += amount;
    account.version += 1;
    book.accounts.set(customerId, account);
    return movement;
  };

  /** Write, and remember the command; the caller answers a seen one first. */
  const claimed = (
    book: Book,
    commandId: string | undefined,
    write: () => Effect.Effect<AccountMovement, never>,
  ): Effect.Effect<MovementOutcome> =>
    write().pipe(
      Effect.tap(movement =>
        Effect.sync(() => {
          if (commandId !== undefined) book.commands.set(commandId, movement);
        }),
      ),
      Effect.map(movement => ({ _tag: 'recorded' as const, movement })),
    );

  return {
    postOpening: (organizationId, customerId, opening) => {
      const book = bookOf(organizationId);
      if (!book.accounts.has(customerId))
        book.accounts.set(
          customerId,
          new CustomerAccount(customerId, opening.currency),
        );
      append(
        book,
        customerId,
        'opening',
        opening.amount,
        opening.currency,
        {},
      ).recordedAt = opening.at;
    },

    account: (organizationId, customerId) =>
      Effect.sync(() => {
        const account = bookOf(organizationId).accounts.get(customerId);
        return account === undefined ? undefined : copy(account);
      }),

    setLimit: (organizationId, customerId, creditLimit, currency) =>
      Effect.suspend(() => {
        const book = bookOf(organizationId);
        const account =
          book.accounts.get(customerId) ??
          new CustomerAccount(customerId, currency);
        if (account.currency !== currency)
          return Effect.fail(
            new AccountCurrencyMismatch({
              customerId,
              currency,
              account: account.currency,
            }),
          );
        account.creditLimit = creditLimit;
        book.accounts.set(customerId, account);
        return Effect.succeed(copy(account));
      }),

    charge: (organizationId, request: ChargeRequest, commandId) =>
      Effect.suspend(
        (): Effect.Effect<
          MovementOutcome,
          CreditLimitExceeded | AccountCurrencyMismatch
        > => {
          const book = bookOf(organizationId);
          const seen =
            commandId === undefined ? undefined : book.commands.get(commandId);
          if (seen !== undefined)
            return Effect.succeed<MovementOutcome>({
              _tag: 'replayed',
              movement: seen,
            });
          const account = book.accounts.get(request.customerId);
          if (account !== undefined && account.currency !== request.currency)
            return Effect.fail(
              new AccountCurrencyMismatch({
                customerId: request.customerId,
                currency: request.currency,
                account: account.currency,
              }),
            );
          const available =
            account === undefined
              ? 0
              : Math.max(0, account.creditLimit - account.balance);
          if (request.amount > available)
            return Effect.fail(
              new CreditLimitExceeded({
                customerId: request.customerId,
                requested: request.amount,
                available,
              }),
            );
          return claimed(book, commandId, () =>
            Effect.succeed(
              append(
                book,
                request.customerId,
                'charge',
                request.amount,
                request.currency,
                {
                  orderId: request.orderId,
                  ...(request.orderNumber === undefined
                    ? {}
                    : { orderNumber: request.orderNumber }),
                },
              ),
            ),
          );
        },
      ),

    reverseCharge: (organizationId, chargeId) =>
      Effect.sync(() => {
        const book = bookOf(organizationId);
        const charge = book.movements.find(
          movement => movement.id === chargeId && movement.kind === 'charge',
        );
        const reversed = book.movements.some(
          movement =>
            movement.kind === 'charge-reversal' &&
            movement.reference === chargeId,
        );
        if (charge === undefined || reversed) return 'not-charged' as const;
        append(
          book,
          charge.customerId,
          'charge-reversal',
          -charge.amount,
          charge.currency,
          {
            // A charge always names its order.
            orderId: String(charge.orderId),
            ...(charge.orderNumber === undefined
              ? {}
              : { orderNumber: charge.orderNumber }),
            reference: chargeId,
          },
        );
        return 'reversed' as const;
      }),

    pay: (organizationId, request: PaymentRequest, commandId) =>
      Effect.suspend(
        (): Effect.Effect<
          MovementOutcome,
          PaymentExceedsBalance | AccountCurrencyMismatch
        > => {
          const book = bookOf(organizationId);
          const seen =
            commandId === undefined ? undefined : book.commands.get(commandId);
          if (seen !== undefined)
            return Effect.succeed<MovementOutcome>({
              _tag: 'replayed',
              movement: seen,
            });
          const account = book.accounts.get(request.customerId);
          if (account !== undefined && account.currency !== request.currency)
            return Effect.fail(
              new AccountCurrencyMismatch({
                customerId: request.customerId,
                currency: request.currency,
                account: account.currency,
              }),
            );
          const balance = account?.balance ?? 0;
          if (request.amount > balance)
            return Effect.fail(
              new PaymentExceedsBalance({
                customerId: request.customerId,
                balance,
              }),
            );
          return claimed(book, commandId, () =>
            Effect.succeed(
              append(
                book,
                request.customerId,
                'payment',
                -request.amount,
                request.currency,
                {
                  ...(request.reference === undefined
                    ? {}
                    : { reference: request.reference }),
                },
              ),
            ),
          );
        },
      ),

    movements: (organizationId, customerId) =>
      Effect.sync(() =>
        bookOf(organizationId).movements.filter(
          movement => movement.customerId === customerId,
        ),
      ),
  };
};
