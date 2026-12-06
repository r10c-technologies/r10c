// Client surface, published as `@r10c/shells-next-marketplace`.
//
// Deliberately almost empty: a storefront's job is to arrive as HTML, so a
// component earns a place here only by needing something the server does not
// have — the cart badge, which reads a cookie a prerendered page could not
// have known — and `storePaths`, which is plain data: the
// not-found page is a client component (a not-found boundary receives no
// params), and it builds its links from the same table every server page does.
//
// The push channel's context and the capabilities it presents for the flows a
// page waits on (ADR 0072) ship from `/push`, mounted only on the route that
// follows a flow, so no other page carries the push machinery (#566). Everything
// else ships from `/server`.

export * from './lib/cart/cart-badge';
export { storePaths } from './lib/routing/paths';
