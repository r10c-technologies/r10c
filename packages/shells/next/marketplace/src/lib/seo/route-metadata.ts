import type { Locale } from '@entifix/core';
import { getServerTFor } from '@entifix/i18n';
import {
  categoryDescription,
  categoryName,
  ProductCategory,
} from '@r10c/business-ts-catalog-reference';
import { getCategoryByCode } from '@r10c/implementation-catalog-reference-next';
import type { Metadata } from 'next';
import { cacheLife } from 'next/cache';

import { CATALOG_CACHE } from '../catalog/catalog-cache';
import { runRead } from '../catalog/catalog-reads';
import { readProduct } from '../catalog/product-read';
import { findSeller } from '../catalog/seller-read';
import { storePaths } from '../routing/paths';
import { pageMetadata, storefrontOrigin } from './page-metadata';

/**
 * Each storefront route's `generateMetadata`, as the shell states it: the
 * app's route files call these and add nothing.
 *
 * The two that read are `'use cache'`d on the catalog's lifetime: they take
 * plain arguments and return plain objects, which is what a cache entry may
 * hold. The others read nothing but the locale.
 */

export const homeMetadata = (locale: Locale): Metadata =>
  pageMetadata({ locale, path: storePaths.home() });

export const searchMetadata = (locale: Locale): Metadata =>
  pageMetadata({
    locale,
    path: storePaths.search(),
    title: getServerTFor(locale, 'r10c')('storefront.search.heading'),
  });

export const cartMetadata = (locale: Locale): Metadata => ({
  ...pageMetadata({
    locale,
    path: storePaths.cart(),
    title: getServerTFor(locale, 'r10c')('storefront.cart.heading'),
  }),
  // A cart is one visitor's, and has nothing a search engine should list.
  robots: { index: false },
});

/**
 * The page a buyer waits on and reads their receipt from: titled like every
 * other page (WCAG 2.4.2, #789), and never listed — it is one buyer's order.
 */
export const orderStatusMetadata = (locale: Locale): Metadata => ({
  title: getServerTFor(locale, 'r10c')('storefront.order.title'),
  robots: { index: false },
});

export const checkoutReviewMetadata = (locale: Locale): Metadata => ({
  ...pageMetadata({
    locale,
    path: storePaths.checkoutReview(),
    title: getServerTFor(locale, 'r10c')('storefront.review.heading'),
  }),
  robots: { index: false },
});

export async function categoryMetadata(
  locale: Locale,
  code: string,
): Promise<Metadata> {
  'use cache';
  cacheLife(CATALOG_CACHE);
  const category = await runRead(
    ProductCategory,
    getCategoryByCode(code),
    undefined,
  );
  return pageMetadata({
    locale,
    path: storePaths.category(code),
    title: category && categoryName(category, locale),
    description: category && categoryDescription(category, locale),
  });
}

export async function productMetadata(
  locale: Locale,
  offeringId: string,
): Promise<Metadata> {
  'use cache';
  cacheLife(CATALOG_CACHE);
  const product = await readProduct(offeringId);
  return pageMetadata({
    locale,
    path: storePaths.offering(offeringId),
    title: product?.offering.name,
    description: product?.offering.description,
  });
}

/**
 * A seller's page (#675), with the Open Graph title and description a chat
 * app draws its preview from: the link is made to be pasted into WhatsApp,
 * and a bare URL there previews as nothing.
 */
export async function sellerMetadata(
  locale: Locale,
  vendorId: string,
): Promise<Metadata> {
  'use cache';
  cacheLife(CATALOG_CACHE);
  const seller = await findSeller(vendorId);
  if (seller === undefined)
    return pageMetadata({ locale, path: storePaths.seller(vendorId) });
  const t = getServerTFor(locale, 'r10c');
  const title = seller.name;
  const description = t('storefront.seller.description', {
    seller: seller.name,
  });
  return {
    ...pageMetadata({
      locale,
      path: storePaths.seller(vendorId),
      title,
      description,
    }),
    openGraph: {
      type: 'website',
      title,
      description,
      url: `${storefrontOrigin()}/${locale}${storePaths.seller(vendorId)}`,
    },
  };
}
