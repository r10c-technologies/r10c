import { demoDigest } from '@r10c/utils-ts-fleet';
import { type Db, MongoClient } from 'mongodb';

/**
 * What `demo:stage` left on the lab, found the way the stage named it
 * (ADR 0095 §1): a moment's checkout group by the digest of its receipt
 * nonce, and the orders placed into it. Read only — the walk changes nothing
 * the stage put there, so it runs any number of times after one stage.
 */
const MONGO_URI =
  process.env['MONGO_URI'] ??
  'mongodb://admin:password@127.0.0.1:30017/?directConnection=true';

let client: MongoClient | undefined;

const orderDb = async (): Promise<Db> => {
  client ??= new MongoClient(MONGO_URI);
  await client.connect();
  return client.db('order');
};

export const closeStage = async () => {
  await client?.close();
  client = undefined;
};

/** The one order a staged moment's checkout placed, or a failure naming it. */
export const stagedOrder = async (moment: string) => {
  const db = await orderDb();
  const group = await db
    .collection('checkout-group')
    .findOne({ cancelDigest: await demoDigest(moment) });
  if (group === null)
    throw new Error(
      `Nothing staged for '${moment}': run \`pnpm run demo:stage\` on this lab first.`,
    );
  const order = await db
    .collection('product-order')
    .findOne({ groupId: group['id'] });
  if (order === null) throw new Error(`'${moment}' placed no order.`);
  return {
    groupId: String(group['id']),
    orderId: String(order['id']),
    number: String(order['number']),
  };
};

/** The open return request on a staged moment's order. */
export const stagedReturnRequest = async (moment: string) => {
  const { orderId } = await stagedOrder(moment);
  const request = await (
    await orderDb()
  )
    .collection('return-request')
    .findOne({ orderId, status: 'requested' });
  if (request === null)
    throw new Error(`'${moment}' has no open return request.`);
  return String(request['id']);
};
