/** Loading a language's text: its region over its language over English. */
import { canonicalTag } from "./languages";
import deLengths from "./de/lengths.json";
import deWaits from "./de/waits.json";
import enLengths from "./en/lengths.json";
import enWaits from "./en/waits.json";
import { createWords, type Table, type Words } from "./words";

/**
 * Every language's files. A region (`de-AT`) gets an entry only for the text that differs from its
 * language's.
 */
const FILES: Record<string, Table> = {
  en: { lengths: enLengths, waits: enWaits },
  de: { lengths: deLengths, waits: deWaits },
};

export function tableFor(locale: string, files: Record<string, Table> = FILES): Table {
  const tag = canonicalTag(locale);
  const table: Table = {};
  for (const layer of ["en", tag?.split("-")[0], tag]) {
    for (const [area, entries] of Object.entries((layer && files[layer]) || {})) {
      table[area] = { ...table[area], ...entries };
    }
  }
  return table;
}

export function wordsFor(locale: string): Words {
  // i18next finds text and plural rules by the tag's usual casing, and English text needs English rules.
  const tag = canonicalTag(locale);
  return createWords(tag && FILES[tag.split("-")[0]] ? tag : "en", tableFor(locale));
}
