import { chooseLocale, offeredLanguages, parseAcceptLanguage } from "@/i18n/languages";

import { familyfiMode } from "./env";

/** The language to answer a web request in, from its `Accept-Language`. Draft languages are offered only in development. */
export function localeFor(acceptLanguage: string | null, source: Record<string, string | undefined> = process.env): string {
  const mode = familyfiMode(source);
  return chooseLocale(parseAcceptLanguage(acceptLanguage), offeredLanguages(mode === "dev" || mode === "test"));
}
