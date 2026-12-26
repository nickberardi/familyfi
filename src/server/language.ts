import { headers } from "next/headers";

import { chooseLocale, offeredLanguages, parseAcceptLanguage } from "@/i18n/languages";
import { wordsFor } from "@/i18n/tables";
import type { Words } from "@/i18n/words";

import { familyfiMode } from "./env";

/** The language to answer a web request in, from its `Accept-Language`. Draft languages are offered only in development. */
export function localeFor(acceptLanguage: string | null, source: Record<string, string | undefined> = process.env): string {
  const mode = familyfiMode(source);
  return chooseLocale(parseAcceptLanguage(acceptLanguage), offeredLanguages(mode === "dev" || mode === "test"));
}

/**
 * The words for the web request being answered, for a Server Component or `generateMetadata`. Asked
 * for each request, and never kept: the next one may be someone else's. A Client Component uses `useWords()`.
 */
export async function serverWords(): Promise<Words> {
  return wordsFor(localeFor((await headers()).get("accept-language")));
}
