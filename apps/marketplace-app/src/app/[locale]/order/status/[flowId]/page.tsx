import {
  isAdjustmentOutcome,
  isCancelOutcome,
  isEvidenceOutcome,
  isRatingOutcome,
  isReturnRequestOutcome,
  orderStatusMetadata,
  OrderStatusPage,
} from '@r10c/shells-next-marketplace/routes/order-status';

import { requireLocale } from '../../../locale-param';

/**
 * A blocking route, with no `loading.tsx` (#725). Anything under a Suspense
 * boundary — and a `loading.tsx` is one, for every route below it — arrives in
 * a hidden container that an inline script reveals, so with scripting off the
 * page would be blank. This route is on the buyer's path to an order, which
 * must work without JavaScript, so it renders whole before its first byte.
 */
export const instant = false;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  return orderStatusMetadata(await requireLocale(params));
}

/**
 * Where a buyer waits on their checkout and reads its receipt. `searchParams`
 * carries what a cancel attempt, a receipt upload, a return request, an
 * adjustment's answer (and the flow applying it) or a rating did,
 * for exactly one navigation; the receipt
 * and the flow ticket are the page's only state, both `httpOnly` cookies.
 */
export default async function OrderStatusRoute({
  params,
  searchParams,
}: {
  readonly params: Promise<{
    readonly locale: string;
    readonly flowId: string;
  }>;
  readonly searchParams?: Promise<
    Record<string, string | string[] | undefined>
  >;
}) {
  const { flowId } = await params;
  const query = await searchParams;
  const raw = query?.['cancel'];
  const outcome = typeof raw === 'string' ? raw : undefined;
  const rawEvidence = query?.['receipt'];
  const rawRequest = query?.['returnRequest'];
  const rawAdjustment = query?.['adjustment'];
  const rawRating = query?.['rating'];
  // The flow an accepted adjustment runs on: an id, which opens nothing
  // without the receipt's own capability.
  const rawAdjustmentFlow = query?.['flow'];
  const rawAdjustmentOrder = query?.['order'];

  return (
    <OrderStatusPage
      locale={await requireLocale(params)}
      flowId={decodeURIComponent(flowId)}
      // Narrowed against the closed set: the value decides a translation key.
      outcome={isCancelOutcome(outcome) ? outcome : undefined}
      evidenceOutcome={isEvidenceOutcome(rawEvidence) ? rawEvidence : undefined}
      returnRequestOutcome={
        isReturnRequestOutcome(rawRequest) ? rawRequest : undefined
      }
      adjustmentOutcome={
        isAdjustmentOutcome(rawAdjustment) ? rawAdjustment : undefined
      }
      adjustmentFlowId={
        typeof rawAdjustmentFlow === 'string' && rawAdjustmentFlow !== ''
          ? rawAdjustmentFlow
          : undefined
      }
      adjustmentOrderId={
        typeof rawAdjustmentOrder === 'string' && rawAdjustmentOrder !== ''
          ? rawAdjustmentOrder
          : undefined
      }
      ratingOutcome={isRatingOutcome(rawRating) ? rawRating : undefined}
    />
  );
}
