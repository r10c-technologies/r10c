import type { PropsWithChildren } from 'react';

import { PushProviders } from './push-providers';

/**
 * The order-status route's push channel and pending-flow store. It sits on
 * `order/status` rather than on `[flowId]`, so moving from one flow to the
 * next keeps the tab's stream open.
 */
export default function OrderStatusLayout({ children }: PropsWithChildren) {
  return <PushProviders>{children}</PushProviders>;
}
