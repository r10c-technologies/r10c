import { describeCustomerLedgerContract } from './customer-ledger.contract.js';
import { makeInMemoryCustomerLedger } from './in-memory-customer-ledger.js';

describeCustomerLedgerContract('the in-memory ledger', () =>
  makeInMemoryCustomerLedger(),
);
