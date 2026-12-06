'use client';

import type { Locale } from '@entifix/core';
import type { LocaleCatalogs } from '@entifix/i18n';
import { I18nProvider } from '@entifix/react-controls/i18next';
import {
  type ThemeOption,
  ThemeProvider,
  ToastProvider,
  ToastRegion,
  useT,
} from '@entifix/react-controls/primitives';
import { installClientCatalog } from '@r10c/i18n-catalog/client';
import { type PropsWithChildren, useMemo } from 'react';

/**
 * Split out so the theme captions resolve against the locale `I18nProvider`
 * mounts — calling `useT` in `Providers` itself would read the fallback
 * instance, since that component sits *above* the provider it renders.
 *
 * The storefront's own brand set (values in ./themes.css), distinct from admin's.
 */
function ThemedProviders({ children }: PropsWithChildren) {
  const t = useT('controls');
  const themes = useMemo<ThemeOption[]>(
    () => [
      { id: 'marketplace', label: t('themes.marketplace') },
      { id: 'marketplace-dark', label: t('themes.marketplaceDark') },
    ],
    [t],
  );

  return (
    <ThemeProvider
      themes={themes}
      defaultTheme="marketplace"
      storageKey="r10c-marketplace-theme"
    >
      {children}
    </ThemeProvider>
  );
}

export function Providers({
  locale,
  catalog,
  children,
}: PropsWithChildren<{ locale: Locale; catalog: LocaleCatalogs }>) {
  // The layout cut this locale's client copy on the server; the browser
  // installs it before the provider below builds its instance, and bundles
  // no catalog of its own (#566).
  installClientCatalog(locale, catalog);
  return (
    <I18nProvider locale={locale}>
      <ThemedProviders>
        {/* No push channel here: only the order-status route follows a flow,
            and it mounts its own (order/status/push-providers.tsx), so no
            other page ships the stream or the store behind it (#566). */}
        <ToastProvider>
          {children}
          <ToastRegion />
        </ToastProvider>
      </ThemedProviders>
    </I18nProvider>
  );
}
