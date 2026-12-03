import { type Locale, localeHref } from '@entifix/core';
import { getServerTFor } from '@entifix/i18n';
import {
  Breadcrumbs,
  Card,
  Cluster,
  HeadingOne,
  HeadingTwo,
  MediaGallery,
  MediaImage,
  Money,
  Overline,
  QuantityInput,
  Stack,
  StatusTag,
  SubmitButton,
  Text,
} from '@entifix/react-controls/primitives';
import { UNIVERSAL_DEVICE_MODEL } from '@r10c/business-ts-catalog-contracts';
import {
  categoryName,
  DeviceModel,
  DictionaryTerm,
  ProductCategory,
} from '@r10c/business-ts-catalog-reference';
import { PublishedOffering } from '@r10c/business-ts-marketplace-catalog';
import {
  quantityMaximum,
  SALE_UNIT_SYMBOL_KEY,
  saleUnitScale,
} from '@r10c/business-ts-sales-vocabulary';
import {
  loadCategoryTrail,
  loadDeviceModels,
  loadDictionaryTerms,
} from '@r10c/implementation-catalog-reference-next';
import { loadOfferings } from '@r10c/implementation-marketplace-catalog-next';
import { cacheLife } from 'next/cache';
import { notFound } from 'next/navigation';

import { addToCart } from '../cart/cart-actions';
import { BoughtTogether, readTogether } from '../catalog/bought-together';
import { CATALOG_CACHE } from '../catalog/catalog-cache';
import { catalogCrumbs } from '../catalog/catalog-crumbs';
import { emptyPage, runRead } from '../catalog/catalog-reads';
import { characteristicLines } from '../catalog/characteristics';
import { DeliveryFacts } from '../catalog/delivery-facts';
import { loadCardNames, OfferingGrid } from '../catalog/offering-grid';
import {
  presentationLabel,
  priceBasisLabel,
  quantityLabel,
  saleRuleLabel,
} from '../catalog/price-basis';
import { type PriceTierRowView, PriceTiers } from '../catalog/price-tiers';
import { readProduct } from '../catalog/product-read';
import { RatingLine } from '../catalog/rating-line';
import { formatAverage, readOfferingRatings } from '../catalog/ratings-read';
import { SampleStoreNote } from '../catalog/sample-store-note';
import { variantChoices } from '../catalog/variant-choices';
import { VariantPicker } from '../catalog/variant-picker';
import { imageHosts, imageLoaderFor } from '../media/image-hosts';
import { storePaths } from '../routing/paths';
import { StoreLink } from '../routing/store-link';
import { storefrontOrigin } from '../seo/page-metadata';
import { jsonLdScript, productJsonLd } from '../seo/product-json-ld';
import { StoreShell } from './store-shell';

/** The gallery's column: half the 80rem frame from `sm`, the screen below. */
const GALLERY_SIZES = '(min-width: 40rem) 40rem, 100vw';

/** The related strip holds four: whole rows at two and at four columns. */
const RELATED_SIZE = 4;

/**
 * A product detail page — one published offering, cached on the catalog's
 * lifetime (`CATALOG_CACHE`).
 *
 * The buy box is a plain `<form>` posting to a Server Action. That is why
 * add-to-cart works on a **cached** page: the page itself carries no client
 * state, and the action writes the cookie server-side. Its button is
 * `SubmitButton`, a server component, and its count is an uncontrolled
 * `QuantityInput` — a client component, but one whose field is server-rendered
 * with its name and starting count, so the form posts with scripting off.
 */
async function RelatedOfferings({
  locale,
  categoryId,
  excludeOfferingIds,
}: {
  readonly locale: Locale;
  readonly categoryId: string | undefined;
  /** The offering in view, and what the strip above already shows. */
  readonly excludeOfferingIds: readonly string[];
}) {
  const t = getServerTFor(locale, 'r10c');
  if (!categoryId) return null;

  const page = await runRead(
    PublishedOffering,
    // Enough over what the strip holds that excluding the offering in view and
    // the "bought together" cards still leaves a whole row of four (#569).
    loadOfferings({
      categoryIds: [categoryId],
      pageSize: RELATED_SIZE + excludeOfferingIds.length,
    }),
    emptyPage<PublishedOffering>(),
  );
  const related = page.items
    .filter(item => !excludeOfferingIds.includes(item.offeringId))
    .slice(0, RELATED_SIZE);

  if (related.length === 0) return null;

  // Rendered inside `ProductContent`'s cache, whose explicit lifetime wins
  // over anything decided here — a failed read is kept as long as the page,
  // as the page's own seller line already is.
  const names = await loadCardNames(related);

  // A named region, so the strip is a landmark a screen-reader user can jump
  // to past the buy box.
  return (
    <section aria-labelledby="related-heading">
      <Stack gap="s">
        <HeadingTwo id="related-heading">
          {t('storefront.product.related')}
        </HeadingTwo>
        <OfferingGrid
          locale={locale}
          layout="strip"
          idScope="related"
          offerings={related}
          names={names}
          emptyLabel={t('storefront.category.empty')}
        />
      </Stack>
    </section>
  );
}

/**
 * Whether `offeringId` names a published offering: a plain boolean, so it can
 * be a cache entry where the offering itself (a class instance) cannot.
 */
async function isPublished(offeringId: string): Promise<boolean> {
  'use cache';
  cacheLife(CATALOG_CACHE);
  return (await readProduct(offeringId)) !== undefined;
}

/**
 * The `404` for an unknown id is the proxy's (`catalogSlugExists`): under
 * partial prerendering this route's static shell is sent before the page
 * runs, and the status goes with it. The check here is what still renders
 * the not-found page — with a `noindex` — when an offering is unpublished
 * between the proxy's answer and this render.
 */
export async function ProductPage({
  locale,
  offeringId,
}: {
  readonly locale: Locale;
  readonly offeringId: string;
}) {
  if (!(await isPublished(offeringId))) notFound();
  return <ProductContent locale={locale} offeringId={offeringId} />;
}

/** The page itself, cached per locale and offering. */
async function ProductContent({
  locale,
  offeringId,
}: {
  readonly locale: Locale;
  readonly offeringId: string;
}) {
  'use cache';
  cacheLife(CATALOG_CACHE);

  const t = getServerTFor(locale, 'r10c');
  const product = await readProduct(offeringId);
  // Unpublished between the check and this render: still a miss.
  if (!product) notFound();
  const {
    offering,
    brandName,
    sellerName,
    ships,
    sampleStore,
    siblings,
    components,
  } = product;
  // What one kit holds, by the kit's own count, named as published
  // (ADR 0086). A component taken down since is left off the list.
  const included = (offering.kitComponents ?? []).flatMap(component => {
    const published = components.find(
      one => one.offeringId === component.offeringId,
    );
    return published === undefined
      ? []
      : [{ offering: published, quantity: component.quantity }];
  });

  // What goes with it (ADR 0087), read inside this page's cache as the
  // related strip is: a failed read is a strip one card shorter, not a page.
  const together = await readTogether(offering);
  // How buyers rated it (ADR 0094), a hint read inside this page's cache: a
  // failed read, or an offering rated too few times, shows no line at all.
  const rating = (await readOfferingRatings([offeringId])).get(offeringId);
  const togetherNames = await loadCardNames(together);

  // The trail ends at the offering's own category, so it is also the
  // category line below: one vocabulary read, not two (ADR 0062).
  const trail = await runRead(
    ProductCategory,
    loadCategoryTrail(offering.categoryId, locale),
    [],
  );
  const category = trail.at(-1);
  // What the product fits, named as the operator's vocabulary names it: a
  // buyer arriving from search or a shared link checks compatibility here,
  // not only through the category's filter (ADR 0082 §10, #788). Absent, the
  // vendor has not said, and the page says nothing.
  const fitIds = offering.fitsDeviceModelIds ?? [];
  const fits = fitIds.includes(UNIVERSAL_DEVICE_MODEL)
    ? [t('storefront.product.fitsEveryPhone')]
    : fitIds.length === 0
      ? []
      : (
          await runRead(
            DeviceModel,
            loadDeviceModels(),
            emptyPage<DeviceModel>(),
          )
        ).items
          .filter(model => fitIds.includes(String(model.id)))
          .map(model => model.name);
  // What it has (ADR 0014): a term-backed row is labelled by the dictionary
  // in the shopper's language, so the terms are read only when one names a
  // term. A failed read labels them by the vendor's own words.
  const characteristics = offering.characteristics ?? [];
  const terms = characteristics.some(one => one.termCode !== undefined)
    ? (
        await runRead(
          DictionaryTerm,
          loadDictionaryTerms(),
          emptyPage<DictionaryTerm>(),
        )
      ).items
    : [];
  const characteristicRows = characteristicLines(
    characteristics,
    terms,
    locale,
    {
      yes: t('storefront.characteristics.yes'),
      no: t('storefront.characteristics.no'),
    },
  );
  const media = offering.media ?? [];
  // i18next 27's `TFunction` is not assignable to a plain translate
  // signature, so the labels get the call they declare.
  const translate = (key: string, values?: Readonly<Record<string, string>>) =>
    values ? t(key, values) : t(key);
  const priceBasis = priceBasisLabel(translate, locale)(offering);
  const saleRule = saleRuleLabel(translate, locale)(offering);
  const contains = presentationLabel(translate, locale)(offering);
  // The volume prices, the base first: below the first tier, then from each
  // (ADR 0082 §8). Empty when the price has none, and the table says nothing.
  const quantityOf = quantityLabel(translate, locale);
  const tiers = offering.tiers ?? [];
  const tierRows: readonly PriceTierRowView[] =
    tiers.length === 0
      ? []
      : [
          {
            quantity: t('storefront.price.tiers.base', {
              quantity: quantityOf(tiers[0]?.from ?? 0, offering.saleUnit),
            }),
            amount: offering.amount,
          },
          ...tiers.map(tier => ({
            quantity: t('storefront.price.tiers.from', {
              quantity: quantityOf(tier.from, offering.saleUnit),
            }),
            amount: tier.amount,
          })),
        ];
  const hosts = imageHosts();
  const url = `${storefrontOrigin()}${localeHref(locale, storePaths.offering(offering.offeringId))}`;

  return (
    <StoreShell locale={locale}>
      <script
        type="application/ld+json"
        // Escaped by `jsonLdScript`: every string in it is vendor-authored.
        dangerouslySetInnerHTML={{
          __html: jsonLdScript(
            productJsonLd({ offering, url, brandName, sellerName }),
          ),
        }}
      />
      <Stack gap="xl">
        <Breadcrumbs
          label={t('storefront.breadcrumbs.label')}
          items={catalogCrumbs({
            locale,
            home: t('storefront.breadcrumbs.home'),
            trail,
            leaf: offering.name,
          })}
        />

        {/*
          The buy column first and the pictures second, in the markup and on
          the screen: at 320px a full-width gallery above it put add-to-cart
          on the second screen (#529). From `sm` up the gallery is the right
          column, so the order a keyboard walks is still the order painted.
        */}
        <div className="grid grid-cols-1 gap-l sm:grid-cols-2">
          <Stack gap="s">
            <Stack gap="2xs">
              {brandName ? <Overline>{brandName}</Overline> : null}
              <HeadingOne>{offering.name}</HeadingOne>
              {rating === undefined ? null : (
                <RatingLine
                  testId="product-rating"
                  short={t('storefront.product.rating.short', {
                    average: formatAverage(rating.average, locale),
                    count: rating.count,
                  })}
                  spoken={t('storefront.product.rating.spoken', {
                    average: formatAverage(rating.average, locale),
                    count: rating.count,
                  })}
                />
              )}
              {/* The seller is a projection of their organization (ADR 0061).
                  A miss leaves the line off: an absent line is honest, a raw
                  organization id is not. */}
              {sellerName ? (
                <Text muted data-testid="seller">
                  {/* The seller's own page, the one they share (#675). */}
                  <StoreLink
                    locale={locale}
                    href={storePaths.seller(offering.vendorId)}
                    className="underline"
                  >
                    {t('storefront.product.soldBy', { seller: sellerName })}
                  </StoreLink>
                </Text>
              ) : null}
            </Stack>

            {sampleStore ? (
              <SampleStoreNote label={t('storefront.sampleStore.note')} />
            ) : null}

            <Cluster gap="s" justify="between">
              <Text weight="semibold" step={1}>
                <Money
                  amount={offering.amount}
                  currency={offering.currency}
                  unit="minor"
                  locale={locale}
                />
                {/* What the price buys, read with it as one phrase. */}
                {priceBasis === undefined ? null : (
                  <Text as="span" muted weight="normal" className="ms-2xs">
                    {priceBasis}
                  </Text>
                )}
              </Text>
              {offering.availableHint ? (
                <StatusTag tone="success">
                  {t('storefront.product.available')}
                </StatusTag>
              ) : (
                <StatusTag tone="neutral">
                  {t('storefront.product.unavailable')}
                </StatusTag>
              )}
            </Cluster>

            <VariantPicker
              axes={variantChoices(offering, siblings)}
              locale={locale}
              labels={{
                label: t('storefront.product.variant.label'),
                axis: axis => t(`storefront.product.variant.axis.${axis}`),
                unavailable: value =>
                  t('storefront.product.variant.unavailable', { value }),
              }}
            />

            {contains === undefined ? null : (
              <Text muted data-testid="presentation-contains">
                {contains}
              </Text>
            )}

            {included.length === 0 ? null : (
              <section
                aria-labelledby="kit-included"
                data-testid="kit-included"
              >
                <Text id="kit-included" className="font-semibold">
                  {t('storefront.product.kit.heading')}
                </Text>
                <ul className="m-0 ps-s">
                  {included.map(({ offering: part, quantity }) => (
                    <li key={part.offeringId}>
                      <StoreLink
                        locale={locale}
                        href={storePaths.offering(part.offeringId)}
                        className="underline underline-offset-2"
                      >
                        {t('storefront.product.kit.item', {
                          quantity,
                          name: part.name,
                        })}
                      </StoreLink>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <PriceTiers
              rows={tierRows}
              currency={offering.currency}
              locale={locale}
              {...(priceBasis === undefined ? {} : { priceBasis })}
              labels={{
                heading: t('storefront.price.tiers.heading'),
                caption: t('storefront.price.tiers.caption'),
                quantity: t('storefront.price.tiers.quantity'),
                price: t('storefront.price.tiers.price'),
              }}
            />

            {/*
              A real form, not an onClick. It submits without JavaScript, and on
              a cached page there is no other way to reach the server. Named,
              so it is a `form` landmark a buyer — and a test — can tell apart
              from the related cards' own add buttons below. A seller who does
              not ship gets none: the checkout would refuse the basket (ADR 0076
              §8). An unread seller keeps it, and the checkout decides.
            */}
            {ships === false ? null : (
              <form
                action={addToCart}
                aria-label={t('storefront.product.buy')}
                className="flex flex-wrap items-end gap-s"
              >
                <input
                  type="hidden"
                  name="offeringId"
                  value={offering.offeringId}
                />
                <input type="hidden" name="locale" value={locale} />
                {/* In the offering's unit and scale, from its minimum by its
                    step (ADR 0082 §2): a quantity it does not sell is marked
                    here and refused by the action, never rounded. */}
                <Stack gap="3xs">
                  <QuantityInput
                    label={t('storefront.cart.quantity')}
                    name="quantity"
                    scale={saleUnitScale(offering.saleUnit)}
                    unit={translate(
                      `${SALE_UNIT_SYMBOL_KEY}.${offering.saleUnit}`,
                    )}
                    defaultValue={offering.quantityMinimum}
                    min={offering.quantityMinimum}
                    step={offering.quantityStep}
                    max={quantityMaximum(offering)}
                    {...(saleRule === undefined
                      ? {}
                      : { 'aria-describedby': 'buy-sale-rule' })}
                    className="touch-target"
                  />
                  {saleRule === undefined ? null : (
                    <Text id="buy-sale-rule" step={-1} muted>
                      {saleRule}
                    </Text>
                  )}
                </Stack>
                <SubmitButton
                  variant="primary"
                  size="lg"
                  className="touch-target"
                >
                  {t('storefront.product.addToCart')}
                </SubmitButton>
              </form>
            )}

            {ships === undefined ? null : (
              <DeliveryFacts
                ships={ships}
                labels={{
                  ships: t('storefront.product.delivery.ships'),
                  cod: t('storefront.product.delivery.cod'),
                  doesNotShip: t('storefront.product.delivery.doesNotShip'),
                  atTheDoor: t('storefront.product.delivery.atTheDoor'),
                  refuse: t('storefront.product.delivery.refuse'),
                  noReturns: t('storefront.product.delivery.noReturns'),
                }}
              />
            )}

            {offering.description ? (
              <Text muted className="max-w-(--measure)">
                {offering.description}
              </Text>
            ) : null}

            {characteristicRows.length > 0 ? (
              <Card>
                <Stack gap="2xs">
                  <Text weight="semibold" as="h2">
                    {t('storefront.characteristics.heading')}
                  </Text>
                  <dl
                    data-testid="product-characteristics"
                    className="grid grid-cols-[auto_1fr] gap-x-s gap-y-3xs"
                  >
                    {characteristicRows.map(row => (
                      <div key={row.label} className="contents">
                        <dt className="text-content-muted">{row.label}</dt>
                        <dd>{row.value}</dd>
                      </div>
                    ))}
                  </dl>
                </Stack>
              </Card>
            ) : null}

            <Card>
              <Stack gap="2xs">
                <Text weight="semibold" as="h2">
                  {t('storefront.product.details')}
                </Text>
                <dl className="grid grid-cols-[auto_1fr] gap-x-s gap-y-3xs">
                  {brandName ? (
                    <>
                      <dt className="text-content-muted">
                        {t('storefront.product.brand')}
                      </dt>
                      <dd>{brandName}</dd>
                    </>
                  ) : null}
                  {category ? (
                    <>
                      <dt className="text-content-muted">
                        {t('storefront.product.category')}
                      </dt>
                      <dd>{categoryName(category, locale)}</dd>
                    </>
                  ) : null}
                  {/*
                    Still the vendor's own reference, and still worth showing —
                    it is what a buyer quotes back. It is simply no longer the
                    address: two vendors publishing against one specification
                    share this string (ADR 0049).
                  */}
                  {offering.code ? (
                    <>
                      <dt className="text-content-muted">
                        {t('storefront.product.reference')}
                      </dt>
                      <dd>{offering.code}</dd>
                    </>
                  ) : null}
                  {sellerName ? (
                    <>
                      <dt className="text-content-muted">
                        {t('storefront.product.seller')}
                      </dt>
                      <dd>{sellerName}</dd>
                    </>
                  ) : null}
                  {fits.length > 0 ? (
                    <>
                      <dt className="text-content-muted">
                        {t('storefront.product.fits')}
                      </dt>
                      <dd data-testid="product-fits">{fits.join(', ')}</dd>
                    </>
                  ) : null}
                </dl>
              </Stack>
            </Card>
          </Stack>
          {media.length > 0 ? (
            <MediaGallery
              items={media.map((item, index) => ({
                id: `media-${index + 1}`,
                src: item.url,
                alt: item.alt,
              }))}
              labels={{
                region: t('storefront.product.gallery'),
                previous: t('storefront.product.galleryPrevious'),
                next: t('storefront.product.galleryNext'),
                position: (index, total) =>
                  t('storefront.product.galleryPosition', { index, total }),
              }}
              sizes={GALLERY_SIZES}
              // Each picture through the optimizer when its host allows, at
              // the column's width (#571). The gallery marks the first one the
              // priority: what the page is about is fetched first and at once,
              // and the rest wait.
              renderMedia={(item, slide) => (
                <MediaImage
                  // The slide owns the ratio: `aspect-auto!` outranks the
                  // one `MediaImage` reserves inline (#566).
                  className="aspect-auto! h-full w-full object-cover"
                  src={item.src}
                  alt={item.alt}
                  sizes={slide.sizes}
                  priority={slide.priority}
                  loader={imageLoaderFor(item.src, hosts)}
                />
              )}
            />
          ) : (
            // No pictures: the same square, so the page keeps its shape.
            <div
              className="flex aspect-square items-center justify-center rounded-xl bg-primary/10 text-primary"
              aria-hidden="true"
            >
              <span className="text-step-4 font-semibold">
                {offering.name.charAt(0)}
              </span>
            </div>
          )}
        </div>

        {/* Above the related strip: what goes with this product, before what
            merely resembles it (ADR 0087). One form adds it all. */}
        <BoughtTogether
          locale={locale}
          offerings={together}
          names={togetherNames}
          idScope="together"
          heading={t('storefront.product.together.heading')}
          {...(ships === false
            ? {}
            : {
                addAll: [
                  offering.offeringId,
                  ...together.map(one => one.offeringId),
                ],
              })}
        />

        <RelatedOfferings
          locale={locale}
          categoryId={category ? String(category.id) : undefined}
          excludeOfferingIds={[
            offering.offeringId,
            ...together.map(one => one.offeringId),
          ]}
        />
      </Stack>
    </StoreShell>
  );
}
