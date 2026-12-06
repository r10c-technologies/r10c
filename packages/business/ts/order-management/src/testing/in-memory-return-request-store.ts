import { Effect } from 'effect';

import { ReturnRequest, ReturnRequestLine } from '../entities/return-request';
import type {
  ReturnRequestDecision,
  ReturnRequestStore,
} from '../ports/return-request-store';

/** The events the in-memory store announced, as the Mongo store's outbox would. */
export interface AnnouncedRequest {
  readonly name: 'order.return-requested' | 'order.return-request-decided';
  readonly requestId: string;
  readonly status: string;
  readonly version: number;
}

/**
 * A {@link ReturnRequestStore} held in memory, for the specs of whatever
 * consumes the port. It runs `describeReturnRequestStoreContract`, so it is
 * held to the Mongo store's rules rather than being a more forgiving copy.
 */
/** A detached copy: what a read hands out never moves with the store. */
const copy = (request: ReturnRequest): ReturnRequest =>
  Object.assign(new ReturnRequest(), {
    id: request.id,
    orderId: request.orderId,
    orderNumber: request.orderNumber,
    vendorId: request.vendorId,
    groupId: request.groupId,
    lines: request.lines.map(line =>
      Object.assign(new ReturnRequestLine(), {
        itemIndex: line.itemIndex,
        name: line.name,
        quantity: line.quantity,
      }),
    ),
    reason: request.reason,
    note: request.note,
    status: request.status,
    mode: request.mode,
    returnId: request.returnId,
    declineReason: request.declineReason,
    requestedAt: request.requestedAt,
    decidedAt: request.decidedAt,
    version: request.version,
  });

export const makeInMemoryReturnRequestStore = (): ReturnRequestStore & {
  readonly announced: AnnouncedRequest[];
} => {
  const requests = new Map<string, ReturnRequest>();
  const announced: AnnouncedRequest[] = [];
  const announce = (name: AnnouncedRequest['name'], request: ReturnRequest) =>
    announced.push({
      name,
      requestId: String(request.id),
      status: request.status,
      version: request.version,
    });

  return {
    announced,
    open: request =>
      Effect.sync(() => {
        const open = Array.from(requests.values()).some(
          stored =>
            stored.orderId === request.orderId && stored.status === 'requested',
        );
        if (open) return { _tag: 'alreadyOpen' as const };
        const stored = copy(request);
        stored.status = 'requested';
        stored.version = 1;
        requests.set(String(stored.id), stored);
        announce('order.return-requested', stored);
        return { _tag: 'opened' as const, request: copy(stored) };
      }),

    get: requestId =>
      Effect.sync(() => {
        const request = requests.get(requestId);
        return request === undefined ? undefined : copy(request);
      }),

    forOrders: orderIds =>
      Effect.sync(() =>
        Array.from(requests.values())
          .filter(request => orderIds.includes(request.orderId))
          .sort((a, b) => Number(b.requestedAt) - Number(a.requestedAt))
          .map(copy),
      ),

    decide: (requestId, decision: ReturnRequestDecision) =>
      Effect.sync(() => {
        const request = requests.get(requestId);
        if (request === undefined || request.status !== 'requested')
          return undefined;
        request.status = decision.status;
        request.decidedAt = decision.at;
        if (decision.mode !== undefined) request.mode = decision.mode;
        if (decision.returnId !== undefined)
          request.returnId = decision.returnId;
        if (decision.declineReason !== undefined)
          request.declineReason = decision.declineReason;
        request.version += 1;
        announce('order.return-request-decided', request);
        return copy(request);
      }),

    lapse: (returnId, at) =>
      Effect.sync(() => {
        const request = Array.from(requests.values()).find(
          one => one.returnId === returnId && one.status === 'accepted',
        );
        if (request === undefined) return false;
        request.status = 'lapsed';
        request.decidedAt = at;
        request.version += 1;
        announce('order.return-request-decided', request);
        return true;
      }),

    reopen: requestId =>
      Effect.sync(() => {
        const request = requests.get(requestId);
        if (request === undefined || request.status !== 'accepted')
          return false;
        request.status = 'requested';
        request.mode = undefined;
        request.returnId = undefined;
        request.decidedAt = undefined;
        request.version += 1;
        announce('order.return-request-decided', request);
        return true;
      }),
  };
};
