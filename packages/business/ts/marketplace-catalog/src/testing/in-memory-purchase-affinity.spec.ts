import { makeInMemoryPurchaseAffinity } from './in-memory-purchase-affinity.js';
import { describePurchaseAffinityContract } from './purchase-affinity.contract.js';

describePurchaseAffinityContract('the in-memory affinity', () =>
  Promise.resolve(makeInMemoryPurchaseAffinity()),
);
