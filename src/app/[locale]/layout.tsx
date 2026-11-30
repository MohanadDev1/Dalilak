import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import {
  getMessages,
  getTranslations,
  setRequestLocale,
} from "next-intl/server";

import { ClientErrorObserver } from "@/components/shared/client-error-observer";
import { NavigationProgress } from "@/components/shared/navigation-progress";
import { ThemeProvider } from "@/components/shared/theme-provider";
import { siteConfig } from "@/config/site";
import { SUPPORTED_LOCALES } from "@/lib/constants";
import { fontVariables } from "@/lib/fonts";
import { BASE_CLIENT_NAMESPACES, pickMessages } from "@/lib/i18n/messages";
import { getLocaleDirection, isValidLocale } from "@/lib/i18n/routing";

export function generateStaticParams() {
  return SUPPORTED_LOCALES.map((locale) => ({ locale }));
}

/**
 * Synchronously resolves the active theme before first paint (zero FOUC):
 * 1. Uses the user's saved manual preference in `localStorage` (`dalilak-theme`, with fallback to legacy `masarak-theme`) if set.
 * 2. Otherwise follows the operating system's `prefers-color-scheme: dark` preference.
 */
const THEME_INIT_SCRIPT = `(function(){try{var s=localStorage.getItem('dalilak-theme')||localStorage.getItem('masarak-theme');var d=s==='dark'||(s!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);document.documentElement.style.colorScheme=d?'dark':'light';}catch(e){}})();`;

interface LocaleLayoutProps {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: Omit<LocaleLayoutProps, "children">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale)
    ? locale
    : siteConfig.defaultLocale;

  const tCommon = await getTranslations({
    locale: resolvedLocale,
    namespace: "Common",
  });

  const appName = tCommon("appName");
  const description = tCommon("description");

  return {
    metadataBase: new URL(siteConfig.url),
    title: {
      default: `${appName} | ${tCommon("tagline")}`,
      template: `%s | ${appName}`,
    },
    description,
    alternates: {
      canonical: `/${resolvedLocale}`,
      languages: {
        ar: "/ar",
        en: "/en",
      },
    },
    openGraph: {
      title: appName,
      description,
      locale: resolvedLocale === "ar" ? "ar_YE" : "en_US",
      type: "website",
      images: [
        {
          url: "/brand/dalilak-logo.png",
          width: 967,
          height: 309,
          alt: appName,
        },
      ],
    },
  };
}

export default async function LocaleLayout({
  children,
  params,
}: LocaleLayoutProps) {
  const { locale } = await params;

  if (!isValidLocale(locale)) {
    notFound();
  }

  setRequestLocale(locale);

  const direction = getLocaleDirection(locale);
  const [headerStore, allMessages] = await Promise.all([
    headers(),
    getMessages(),
  ]);
  const nonce = headerStore.get("x-nonce") ?? undefined;
  const baseMessages = pickMessages(allMessages, BASE_CLIENT_NAMESPACES);
  const primaryFontHref =
    locale === "ar" ? "/fonts/cairo-arabic.woff2" : "/fonts/cairo-latin.woff2";

  return (
    <html
      lang={locale}
      dir={direction}
      className={fontVariables}
      suppressHydrationWarning
    >
      <head>
        {/* Preload only the active locale's Cairo subset; secondary script loads on demand via unicode-range. */}
        <link
          rel="preload"
          href={primaryFontHref}
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        {/* Apply the saved theme before first paint to prevent a light flash. */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }}
        />
      </head>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased selection:bg-brand/25 selection:text-foreground">
        <NextIntlClientProvider locale={locale} messages={baseMessages}>
          <ThemeProvider
            locale={locale}
            direction={direction}
          >
            <ClientErrorObserver />
            <NavigationProgress />
            {children}
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
