import { describeCustomerImportCommandsContract } from './customer-import-commands.contract.js';
import { makeInMemoryCustomerImportCommands } from './in-memory-customer-import.js';

describeCustomerImportCommandsContract('the in-memory import commands', () => {
  const commands = makeInMemoryCustomerImportCommands();
  return {
    commands,
    ledger: commands.ledger,
    customer: (organizationId, customerId) =>
      Promise.resolve(commands.customer(organizationId, customerId)),
    seed: (organizationId, customer) => {
      commands.seed(organizationId, customer);
      return Promise.resolve();
    },
  };
});
