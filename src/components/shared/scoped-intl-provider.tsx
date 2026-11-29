import type { ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";

import {
  BASE_CLIENT_NAMESPACES,
  pickMessages,
} from "@/lib/i18n/messages";
import type { Locale } from "@/types";

export interface ScopedIntlProviderProps {
  locale: Locale;
  /** Route-specific namespaces merged with `BASE_CLIENT_NAMESPACES`. */
  namespaces: readonly string[];
  children: ReactNode;
}

/**
 * Server Component wrapper that supplies only the required translation
 * namespaces to client subtrees inside a route group or page.
 */
export async function ScopedIntlProvider({
  locale,
  namespaces,
  children,
}: ScopedIntlProviderProps) {
  const allMessages = await getMessages({ locale });
  const merged = Array.from(
    new Set([...BASE_CLIENT_NAMESPACES, ...namespaces]),
  );

  return (
    <NextIntlClientProvider
      locale={locale}
      messages={pickMessages(allMessages, merged)}
    >
      {children}
    </NextIntlClientProvider>
  );
}
