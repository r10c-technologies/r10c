import type { Locale } from '@entifix/core';
import { getServerTFor } from '@entifix/i18n';
import { Stack, SubmitButton, Text } from '@entifix/react-controls/primitives';

import { rateOrder } from '../cart/rating-action';
import { starsField } from '../cart/rating-outcome';
import type { ReceiptOrder } from '../cart/receipt-state';

const STARS = [1, 2, 3, 4, 5] as const;

/**
 * Where a buyer rates what one delivered vendor order brought them (ADR
 * 0094): one to five stars per line, no text, so nothing needs moderating. A
 * native radio group per line inside a `<details>` disclosure and a plain
 * form post, so it works with scripting off and every control keeps its own
 * accessible name. Rating a line again replaces the earlier rating.
 */
export function RatingPanel({
  locale,
  order,
  names,
}: {
  readonly locale: Locale;
  readonly order: ReceiptOrder;
  /** Each line's name, by its offering, as the card shows it. */
  readonly names: ReadonlyMap<string, string>;
}) {
  const t = getServerTFor(locale, 'r10c');
  // One group per offering: two lines of one offering are one rating.
  const offerings = Array.from(
    new Set(order.lines.map(line => line.offeringId)),
  );
  return (
    <details data-testid={`rating-${order.vendorId}`}>
      <summary className="touch-target cursor-pointer underline">
        {t('storefront.order.rating.open')}
      </summary>
      <form action={rateOrder}>
        <Stack gap="2xs">
          <input type="hidden" name="locale" value={locale} />
          <input type="hidden" name="orderId" value={order.orderId} />
          <Text muted>{t('storefront.order.rating.intro')}</Text>
          {offerings.map(offeringId => (
            <fieldset
              key={offeringId}
              className="flex flex-col gap-3xs"
              data-testid="rating-line"
            >
              <legend className="text-step--1 font-semibold">
                {names.get(offeringId) ?? offeringId}
              </legend>
              <div className="flex flex-wrap gap-2xs">
                {STARS.map(stars => (
                  <label
                    key={stars}
                    className="touch-target inline-flex items-center gap-3xs"
                  >
                    <input
                      type="radio"
                      name={starsField(offeringId)}
                      value={String(stars)}
                      className="size-5"
                    />
                    <span aria-hidden="true">{'★'.repeat(stars)}</span>
                    <span className="sr-only">
                      {t('storefront.order.rating.stars', { stars })}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <div>
            <SubmitButton variant="secondary">
              {t('storefront.order.rating.submit')}
            </SubmitButton>
          </div>
        </Stack>
      </form>
    </details>
  );
}
