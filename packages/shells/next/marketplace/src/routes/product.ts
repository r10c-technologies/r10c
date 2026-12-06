// The product route's entry: only what its `page.tsx` takes (#566).
//
// A route imports its own entry, never `/server`: whatever a page's server
// module reaches, its `'use client'` modules included, is shipped as a client
// reference with that page, rendered or not. Through one barrel every page
// shipped every other page's islands — the order-status island and the
// `effect` behind it on the home page.

export { ProductPage } from '../lib/pages/product-page';
export { productMetadata } from '../lib/seo/route-metadata';
