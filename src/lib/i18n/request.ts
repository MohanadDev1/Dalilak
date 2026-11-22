import { getRequestConfig } from "next-intl/server";

import { isValidLocale, routing } from "./routing";

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale =
    requested && isValidLocale(requested) ? requested : routing.defaultLocale;

  const messages = (await import(`../../../messages/${locale}.json`)).default;

  return {
    locale,
    messages,
    timeZone: "Asia/Aden",
  };
});
