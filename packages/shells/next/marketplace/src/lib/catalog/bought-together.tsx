import { type Locale, localeHref } from '@entifix/core';
import { getServerTFor } from '@entifix/i18n';
import {
  HeadingTwo,
  Stack,
  SubmitButton,
} from '@entifix/react-controls/primitives';
import {
  BOUGHT_TOGETHER_SIZE,
  boughtTogether,
  PublishedOffering,
} from '@r10c/business-ts-marketplace-catalog';
import {
  getCompatible,
  getOffering,
  getOfferingsByIds,
} from '@r10c/implementation-marketplace-catalog-next';
import { cacheLife } from 'next/cache';

import { addAllToCart } from '../cart/cart-actions';
import { storePaths } from '../routing/paths';
import { CATALOG_CACHE } from './catalog-cache';
import { runRead } from './catalog-reads';
import { readLearnedCompanions, takeInTurns } from './companions-read';
import { type CardNames, loadCardNames, OfferingGrid } from './offering-grid';

/**
 * The offerings a "bought together" strip shows beside `offering`, in the
 * order `boughtTogether` decides — what the vendor authored, what orders
 * taught, what fits the same phone — read as published, so one taken down or
 * another seller's never shows. `exclude` is what the cart already holds.
 */
export const readTogether = async (
  offering: PublishedOffering,
  exclude: readonly string[] = [],
): Promise<readonly PublishedOffering[]> => {
  const learned = await readLearnedCompanions(offering.offeringId);
  const [named, compatible] = await Promise.all([
    runRead(
      PublishedOffering,
      getOfferingsByIds(offering.vendorId, [
        ...(offering.suggestedOfferingIds ?? []),
        ...learned,
      ]),
      [],
    ),
    runRead(PublishedOffering, getCompatible(offering), []),
  ]);
  const byId = new Map(
    [...named, ...compatible].map(one => [one.offeringId, one]),
  );
  return boughtTogether({
    offering,
    learned,
    candidates: Array.from(byId.values()),
    exclude,
  }).flatMap(id => {
    const one = byId.get(id);
    return one === undefined ? [] : [one];
  });
};

/**
 * A "bought together" strip: a named region of cards, each with its own add,
 * and — when `addAll` names what to add — one form that adds them all in one
 * submit, with no script (`addAllToCart`). `idScope` keeps two strips on one
 * page from sharing an id (#726).
 */
export function BoughtTogether({
  locale,
  offerings,
  names,
  idScope,
  heading,
  addAll,
  returnTo,
}: {
  readonly locale: Locale;
  readonly offerings: readonly PublishedOffering[];
  readonly names: CardNames;
  readonly idScope: string;
  readonly heading: string;
  /** The ids one submit adds; absent or fewer than two draws no form. */
  readonly addAll?: readonly string[];
  readonly returnTo?: string;
}) {
  const t = getServerTFor(locale, 'r10c');
  if (offerings.length === 0) return null;
  const headingId = `${idScope}-heading`;
  return (
    <section aria-labelledby={headingId} data-testid={idScope}>
      <Stack gap="s">
        <HeadingTwo id={headingId}>{heading}</HeadingTwo>
        <OfferingGrid
          locale={locale}
          layout="strip"
          idScope={idScope}
          offerings={offerings}
          names={names}
          emptyLabel={t('storefront.category.empty')}
          {...(returnTo === undefined ? {} : { returnTo })}
        />
        {addAll === undefined || addAll.length < 2 ? null : (
          <form action={addAllToCart}>
            {addAll.map(id => (
              <input key={id} type="hidden" name="offeringId" value={id} />
            ))}
            <input type="hidden" name="locale" value={locale} />
            <SubmitButton variant="secondary" className="touch-target">
              {t('storefront.product.together.addAll', {
                count: addAll.length,
              })}
            </SubmitButton>
          </form>
        )}
      </Stack>
    </section>
  );
}

/** How many of the cart's lines its "complete your order" strip asks about. */
const CART_ASKS = 3;

/**
 * "Completa tu compra": what goes with what the cart holds, nothing it
 * already holds (ADR 0087 §6). It asks about the first lines only, and takes
 * their suggestions in turns, so one line cannot fill the strip alone.
 *
 * Its own cache entry, keyed by the ids: the cart page reads a cookie and is
 * never cached, while what goes with a set of products is the catalog's and
 * keeps the catalog's lifetime. Each card's add lands back on the cart.
 */
export async function CompleteYourOrder({
  locale,
  heldIds,
}: {
  readonly locale: Locale;
  readonly heldIds: readonly string[];
}) {
  'use cache';
  cacheLife(CATALOG_CACHE);

  const t = getServerTFor(locale, 'r10c');
  const held = (
    await Promise.all(
      heldIds
        .slice(0, CART_ASKS)
        .map(id => runRead(PublishedOffering, getOffering(id), undefined)),
    )
  ).filter((one): one is PublishedOffering => one !== undefined);
  const lists = await Promise.all(held.map(one => readTogether(one, heldIds)));
  const chosen = takeInTurns(lists, BOUGHT_TOGETHER_SIZE);
  const names = await loadCardNames(chosen);
  return (
    <BoughtTogether
      locale={locale}
      offerings={chosen}
      names={names}
      idScope="complete"
      heading={t('storefront.cart.complete')}
      returnTo={localeHref(locale, storePaths.cart())}
    />
  );
}
