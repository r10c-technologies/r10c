'use client';

import {
  ANONYMOUS_WORKSPACE_SCOPE,
  PendingFlowsProvider,
} from '@entifix/next-shell/pending-flows';
import { makeEventSourcePushChannel } from '@entifix/react-integration/event-source';
import {
  heldCapabilities,
  StorefrontPushProvider,
} from '@r10c/shells-next-marketplace/push';
import type { PropsWithChildren } from 'react';

/**
 * The tab's one push stream, through the edge's `/api/realtime` route
 * (ADR 0072). A storefront visitor holds no session, so there is nothing to
 * refresh; what admits them to their own checkout's flow is the capability the
 * order-status page holds while it waits, presented on every (re)open.
 *
 * Built here rather than in the locale layout: this is the one route that
 * follows a flow — every flow-starting action redirects to it — so the
 * storefront's other pages ship neither the stream nor the store (#566).
 */
const pushChannel = makeEventSourcePushChannel({
  url: '/api/realtime/stream',
  refresh: () => Promise.resolve(),
  capabilities: heldCapabilities,
});

export function PushProviders({ children }: PropsWithChildren) {
  return (
    // Anonymous: the store keeps flow ids only, and a flow settles by push or
    // by the order-status page's own catch-up (ADR 0073).
    <PendingFlowsProvider
      scope={ANONYMOUS_WORKSPACE_SCOPE}
      channel={pushChannel}
    >
      {/* The same channel, for a receipt to follow its orders on. */}
      <StorefrontPushProvider channel={pushChannel}>
        {children}
      </StorefrontPushProvider>
    </PendingFlowsProvider>
  );
}
