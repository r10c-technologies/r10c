import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import type { PublishedPriceReader } from '../values/published-price';

/** What a subject asked the published catalog for: one offering, or a SKU. */
export type CatalogLookup =
  | { readonly offeringId: string }
  | { readonly vendorId: string; readonly sku: string };

/**
 * How the published catalog behind a subject answers a lookup: a status and
 * the first record it lists, or `undefined` for a catalog that cannot be
 * reached at all.
 */
export type CatalogScript = (lookup: CatalogLookup) =>
  | {
      readonly status: number;
      readonly record?: Readonly<Record<string, unknown>>;
    }
  | undefined;

/**
 * What every {@link PublishedPriceReader} must guarantee: a listed offering
 * reads back as its vendor, amount and currency, and anything that is not a
 * whole price — unlisted, refused, or a record missing a member — reads as no
 * price, so a sale is refused rather than priced at nothing. A catalog it
 * cannot reach, or one answering `5xx`, is an `unavailable` failure, not an
 * absent price.
 *
 * `make` returns a subject whose catalog answers as `catalog` says.
 */
export const describePublishedPriceReaderContract = (
  name: string,
  make: (
    catalog: CatalogScript,
  ) => PublishedPriceReader | Promise<PublishedPriceReader>,
) => {
  describe(`${name} honours the PublishedPriceReader contract`, () => {
    const read = async (
      answer: ReturnType<CatalogScript>,
      ask: (
        reader: PublishedPriceReader,
      ) => ReturnType<PublishedPriceReader['priceOf']> = reader =>
        reader.priceOf('o-1'),
    ) => {
      const asked: CatalogLookup[] = [];
      const reader = await make(lookup => {
        asked.push(lookup);
        return answer;
      });
      const result = await Effect.runPromise(Effect.result(ask(reader)));
      return { result, asked };
    };
    const record = {
      vendorId: 'v-1',
      amount: 7,
      currency: 'GTQ',
      name: 'Mug',
      specificationId: 's-1',
      specificationVersion: 1,
      saleUnit: 'M',
      quantityStep: 500,
      quantityMinimum: 1000,
      pricePer: 100,
    };

    it('reads a listed offering as its price', async () => {
      const { result, asked } = await read({ status: 200, record });

      expect(asked).toEqual([{ offeringId: 'o-1' }]);
      expect(result).toMatchObject({
        success: {
          offeringId: 'o-1',
          vendorId: 'v-1',
          amount: 7,
          currency: 'GTQ',
          saleUnit: 'M',
          quantityStep: 500,
          quantityMinimum: 1000,
          pricePer: 100,
        },
      });
    });

    it('reads no price for an unlisted offering, a refusal, or a partial record', async () => {
      const answers = [
        { status: 200 },
        { status: 404 },
        {
          status: 200,
          record: { vendorId: 'v-1', amount: '7', currency: 'GTQ' },
        },
      ];

      for (const answer of answers) {
        expect((await read(answer)).result).toMatchObject({
          success: undefined,
        });
      }
    });

    it('reports a catalog it cannot reach, or that fails, as unavailable', async () => {
      for (const answer of [undefined, { status: 503 }]) {
        for (const ask of [
          undefined,
          (reader: PublishedPriceReader) => reader.bySku('v-1', 'TOR-14'),
        ]) {
          expect((await read(answer, ask)).result).toMatchObject({
            failure: { category: 'unavailable', code: 'upstreamUnavailable' },
          });
        }
      }
    });

    it('reads a vendor’s offering by its SKU as the price of the offering it names', async () => {
      const bySku = (reader: PublishedPriceReader) =>
        reader.bySku('v-1', 'TOR-14');
      const { result, asked } = await read(
        { status: 200, record: { ...record, offeringId: 'o-9' } },
        bySku,
      );

      expect(asked).toEqual([{ vendorId: 'v-1', sku: 'TOR-14' }]);
      expect(result).toMatchObject({
        success: { offeringId: 'o-9', vendorId: 'v-1', amount: 7 },
      });
      // A record that names no offering is no price to set a customer's by.
      for (const answer of [{ status: 200, record }, { status: 404 }]) {
        expect((await read(answer, bySku)).result).toMatchObject({
          success: undefined,
        });
      }
    });
  });
};
