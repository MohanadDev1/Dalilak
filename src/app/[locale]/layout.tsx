import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import {
  getMessages,
  getTranslations,
  setRequestLocale,
} from "next-intl/server";

import { SmoothScrollProvider } from "@/components/shared/smooth-scroll-provider";
import { ThemeProvider } from "@/components/shared/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { siteConfig } from "@/config/site";
import { SUPPORTED_LOCALES } from "@/lib/constants";
import { fontVariables } from "@/lib/fonts";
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
  const messages = await getMessages();

  return (
    <html
      lang={locale}
      dir={direction}
      className={fontVariables}
      suppressHydrationWarning
    >
      <head>
        {/* Preload Cairo (the platform typeface) to avoid a visible font swap. */}
        <link
          rel="preload"
          href="/fonts/cairo-arabic.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        <link
          rel="preload"
          href="/fonts/cairo-latin.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        {/* Apply the saved theme before first paint to prevent a light flash. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased selection:bg-brand/25 selection:text-foreground">
        <NextIntlClientProvider locale={locale} messages={messages}>
          <ThemeProvider
            locale={locale}
            direction={direction}
          >
            <SmoothScrollProvider>
              <TooltipProvider delayDuration={200}>{children}</TooltipProvider>
            </SmoothScrollProvider>
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
