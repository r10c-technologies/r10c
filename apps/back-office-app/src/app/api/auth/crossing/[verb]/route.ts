/**
 * `POST /api/auth/crossing/:verb` — an operator goes into a shop (`open`,
 * `act`) or leaves it (`end`) (ADR 0012); sets the new session's cookies.
 */
export { crossingRoute as POST } from '@r10c/shells-next-auth/server';
