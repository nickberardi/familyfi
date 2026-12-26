/** Loading a language's text: its region over its language over English. */
import { canonicalTag } from "./languages";
import deLengths from "./de/lengths.json";
import deWaits from "./de/waits.json";
import { ENGLISH_TABLE } from "./english";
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
  const tag = canonicalTag(locale);
  const table: Table = {};
  for (const layer of ["en", tag?.split("-")[0], tag]) {
    for (const [area, entries] of Object.entries((layer && files[layer]) || {})) {
      if (areas && !areas.includes(area as Area)) continue;
      table[area] = { ...table[area], ...entries };
    }
  }
  return table;
}

export function wordsFor(locale: string): Words {
  // English text needs English plural rules.
  const tag = canonicalTag(locale);
  return createWords(tag && FILES[tag.split("-")[0]!] ? tag : "en", tableFor(locale));
}
