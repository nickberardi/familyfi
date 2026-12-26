/** Every language's text, for the server, and writing in any of them. */
import { canonicalTag } from "./languages";
import deLengths from "./de/lengths.json";
import deWaits from "./de/waits.json";
import { ENGLISH_TABLE } from "./english";
import { layered } from "./layers";
import { createWords, type Area, type Table, type Words } from "./words";

/**
 * Every language's files. A region (`de-AT`) gets an entry only for the text that differs from its
 * language's.
 */
export const FILES: Record<string, Table> = {
  en: ENGLISH_TABLE,
  de: { lengths: deLengths, waits: deWaits },
};

/** A language's text, in `areas` or in all of them. */
export function tableFor(locale: string, areas?: readonly Area[], files: Record<string, Table> = FILES): Table {
  return layered(files, locale, areas);
}

/**
 * What writes each language's text, made once. Kept by the files it reads (`de` for `de-AT` until that
 * region has its own), so the tags a request makes up never add to it.
 */
const writers = new Map<string, Words["t"]>();

/** A language's words. One FamilyFi has no text in is English, plural rules included. */
export function wordsFor(locale: string, hour12 = true): Words {
  const asked = canonicalTag(locale);
  const tag = asked && FILES[asked.split("-")[0]!] ? asked : "en";
  const files = FILES[tag] ? tag : tag.split("-")[0]!;
  let t = writers.get(files);
  if (!t) {
    t = createWords(files, tableFor(files)).t;
    writers.set(files, t);
  }
  return { locale: tag, hour12, t };
}
