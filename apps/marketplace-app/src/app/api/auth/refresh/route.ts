import { createRefreshRoute } from '@entifix/next-shell/server';
import { AUTH_SERVICE_URL } from '@r10c/shells-next-auth/server';

/**
 * `POST /api/auth/refresh` — a fresh access token from the buyer's session.
 * The handler is shared; the storefront mounts its own because cookies are
 * per-origin, exactly as the back office does.
 */
export const POST = createRefreshRoute({ authServiceUrl: AUTH_SERVICE_URL });
