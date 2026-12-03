'use client';

import { Button } from '@entifix/react-controls/primitives';
import { useState } from 'react';

export interface SignOutButtonProps {
  /** Already translated: the host owns the copy. */
  readonly label: string;
  /** Where this host mounts its logout handler. */
  readonly endpoint?: string;
  /** Where to land when the provider names no end-session page. */
  readonly fallback?: string;
}

/**
 * Ends the session here and at the provider (ADR 0093). The logout route
 * answers where the provider ends its own session; going there is what stops
 * the next sign-in from passing straight through the hosted login.
 */
export function SignOutButton({
  label,
  endpoint = '/api/auth/logout',
  fallback = '/',
}: SignOutButtonProps) {
  const [pending, setPending] = useState(false);
  const signOut = async () => {
    setPending(true);
    const answer = await fetch(endpoint, { method: 'POST' })
      .then(res => res.json() as Promise<{ endSessionUrl?: string }>)
      .catch(() => ({}) as { endSessionUrl?: string });
    window.location.assign(answer.endSessionUrl ?? fallback);
  };
  return (
    <Button
      variant="secondary"
      disabled={pending}
      onClick={() => void signOut()}
      data-testid="sign-out"
    >
      {label}
    </Button>
  );
}
