"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

import { ENGLISH } from "./english";
import { createWords, type Table, type Words } from "./words";

const WordsContext = createContext<Words>(ENGLISH);

/**
 * Gives everything inside it one language's text and clock. The locale and its table come in as
 * props, so the browser's code carries no language but English.
 */
export function WordsProvider({ locale, table, hour12 = true, children }: { locale: string; table: Table; hour12?: boolean; children: ReactNode }) {
  const [made, setMade] = useState(() => ({ locale, words: createWords(locale, table, hour12) }));
  // Made again only for another locale or clock: a refreshed page passes an equal table as a new object.
  // Compared with the locale asked for, since the words made for "" say "en".
  if (made.locale !== locale || made.words.hour12 !== hour12) setMade({ locale, words: createWords(locale, table, hour12) });
  return <WordsContext value={made.words}>{children}</WordsContext>;
}

/** The language to draw in; English outside a provider. */
export function useWords(): Words {
  return useContext(WordsContext);
}
