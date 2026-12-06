import { demoDigest, demoNonce } from '@r10c/utils-ts-fleet';
import { MongoClient } from 'mongodb';

/**
 * The receipt of a moment `demo:stage` placed, as the buyer's browser holds
 * it (ADR 0095 §1): the checkout group, found by the digest of the nonce the
 * stage derived from the moment's name, and that nonce. Read only.
 */
const MONGO_URI =
  process.env['MONGO_URI'] ??
  'mongodb://admin:password@127.0.0.1:30017/?directConnection=true';

let client: MongoClient | undefined;

export const closeStage = async () => {
  await client?.close();
  client = undefined;
};

export const stagedReceipt = async (moment: string) => {
  client ??= new MongoClient(MONGO_URI);
  await client.connect();
  const group = await client
    .db('order')
    .collection('checkout-group')
    .findOne({ cancelDigest: await demoDigest(moment) });
  if (group === null)
    throw new Error(
      `Nothing staged for '${moment}': run \`pnpm run demo:stage\` on this lab first.`,
    );
  return { groupId: String(group['id']), cancelNonce: await demoNonce(moment) };
};
