import { MongoClientTag } from '@entifix/mongo';
import { revised, seedCollection } from '@r10c/shells-effect-service';
import type { SeededVendor } from '@r10c/utils-ts-fleet';
import { Effect } from 'effect';

import {
  CUSTOMER_ACCOUNT_COLLECTION,
  CUSTOMER_COLLECTION,
  SALES_CHANNEL_COLLECTION,
} from './sales-channel-index';
import { CUSTOMER_TEMP_DATA, salesChannelTempData } from './sales-temp-data';

/**
 * Seeds the demo vendor's channels on first boot.
 *
 * The `sales` store is **tenant plane**, so this writes into one organization's
 * own database — `sales_<organizationId>`, a third database beside the catalog's
 * `tenant_<organizationId>` and stock's `stock_<organizationId>`. Same plane,
 * same partitioning, different stores with different writing slices, which is
 * what makes one-writer a property of the connection rather than of review
 * ([ADR 0020](../../../docs/adr/0020-stores-and-slices.md)). Mongo creates it
 * lazily on this first write.
 *
 * ⚠️ **A lab with no channel cannot ring up a sale at all**, because the till
 * asks for one and `POST /api/sales-channel/:id/sell` refuses without it. That is the
 * difference between this seed and stock's: stock's makes the lab *useful*,
 * this one makes a whole screen reachable.
 */
// Every seeded vendor gets the same two channels, their ids private to each
// vendor's own `sales_<organizationId>`; its customers are its own vertical's.
export const seedSales = (tenantDbName: string, vendor: SeededVendor) =>
  Effect.gen(function* () {
    const client = yield* MongoClientTag;
    const db = client.db(tenantDbName);

    yield* seedCollection(
      db,
      SALES_CHANNEL_COLLECTION,
      revised(salesChannelTempData),
    );
    const customers = CUSTOMER_TEMP_DATA[vendor.organizationId] ?? [];
    yield* seedCollection(
      db,
      CUSTOMER_COLLECTION,
      revised(customers.map(({ customer }) => customer)),
    );
    // An account opened at its limit and owing nothing: a balance is moved by
    // the ledger alone, so the seed never writes one above zero.
    yield* seedCollection(
      db,
      CUSTOMER_ACCOUNT_COLLECTION,
      customers.flatMap(({ customer, creditLimit }) =>
        creditLimit === undefined
          ? []
          : [
              {
                id: customer['id'],
                balance: 0,
                creditLimit,
                currency: 'GTQ',
                version: 0,
              },
            ],
      ),
    );
  });
