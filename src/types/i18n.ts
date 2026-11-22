import type arMessages from "../../messages/ar.json";
import type enMessages from "../../messages/en.json";
import type { Locale } from "./index";

/**
 * Compile-time verification that `ar.json` and `en.json` share the exact same
 * nested message key schema. If a key is added to one file and omitted from the
 * other, `npm run typecheck` fails immediately.
 */
type DeepStringRecord<T> = {
  [K in keyof T]: T[K] extends string ? string : DeepStringRecord<T[K]>;
};

type VerifyEnMatchesAr =
  DeepStringRecord<typeof enMessages> extends DeepStringRecord<typeof arMessages>
    ? true
    : never;

type VerifyArMatchesEn =
  DeepStringRecord<typeof arMessages> extends DeepStringRecord<typeof enMessages>
    ? true
    : never;

const _assertEnMatchesAr: VerifyEnMatchesAr = true;
const _assertArMatchesEn: VerifyArMatchesEn = true;
void _assertEnMatchesAr;
void _assertArMatchesEn;

export type IntlMessages = typeof arMessages;

declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: IntlMessages;
  }
}
