import { AsyncLocalStorage } from "node:async_hooks";
import { headers } from "next/headers";

import { ENGLISH } from "@/i18n/english";
import { prefersHour12 } from "@/i18n/format";
import { chooseLocale, offeredLanguages, parseAcceptLanguage } from "@/i18n/languages";
import { wordsFor } from "@/i18n/tables";
import type { Words } from "@/i18n/words";

import { familyfiMode } from "./env";

/** The languages this server answers in. Draft languages are offered only in development. */
export function languagesOffered(source: Record<string, string | undefined> = process.env): string[] {
  const mode = familyfiMode(source);
  return offeredLanguages(mode === "dev" || mode === "test");
}

/** The language to answer a web request in, from its `Accept-Language`. */
export function localeFor(acceptLanguage: string | null, source: Record<string, string | undefined> = process.env): string {
  const tag = chooseLocale(parseAcceptLanguage(acceptLanguage), languagesOffered(source));
  return isTag(tag) ? tag : tag.split("-")[0]!;
}

/** Whether `Intl` takes the tag. It throws on one that only looks right, such as `de-a1`, which a request can send. */
function isTag(tag: string): boolean {
  try {
    return Intl.getCanonicalLocales(tag).length === 1;
  } catch {
    return false;
  }
}

/** The addresses AI assistants call. They read FamilyFi's answers in English and put them in the person's language themselves. */
const FOR_ASSISTANTS = /^\/api\/v1\/(mcp|oauth)(\/|$)/;

export function answersInEnglish(request: Request): boolean {
  return FOR_ASSISTANTS.test(new URL(request.url).pathname);
}

/** The words an API answer's text is written in: the language the request asks for, on that language's clock. */
export function wordsForRequest(request: Request): Words {
  if (answersInEnglish(request)) return ENGLISH;
  const locale = localeFor(request.headers.get("accept-language"));
  return wordsFor(locale, prefersHour12(locale));
}

const requestWords = new AsyncLocalStorage<Words>();

/** Runs work, and everything it awaits, with `currentWords()` in the request's language. The guards do this for every route they let in. */
export function withRequestWords<T>(request: Request, work: () => Promise<T>): Promise<T> {
  return requestWords.run(wordsForRequest(request), work);
}

/**
 * The words of the request being answered, for text a `src/server` function puts in the answer.
 * Text that is saved, logged or sent to a phone never uses them: whoever reads it did not ask.
 * Outside a request it throws, except in production, which logs the mistake and writes English.
 */
export function currentWords(): Words {
  const words = requestWords.getStore();
  if (words) return words;
  const error = new Error("currentWords() was called outside a request. Run the work in withRequestWords(), or pass ENGLISH.");
  if (process.env.NODE_ENV !== "production") throw error;
  console.error(error);
  return ENGLISH;
}

/**
 * The words for the web page being drawn, for a Server Component or `generateMetadata`. Asked
 * for each request, and never kept: the next one may be someone else's. A Client Component uses `useWords()`.
 */
export async function serverWords(): Promise<Words> {
  const locale = localeFor((await headers()).get("accept-language"));
  return wordsFor(locale, prefersHour12(locale));
}
