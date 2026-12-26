"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

import { createWords, ENGLISH, type Table, type Words } from "./words";

const WordsContext = createContext<Words>(ENGLISH);

/**
 * Gives everything inside it one language's text and clock. The locale and its table come in as
 * props, so the browser's code carries no language but English.
 */
export function WordsProvider({ locale, table, hour12 = true, children }: { locale: string; table: Table; hour12?: boolean; children: ReactNode }) {
  const [words, setWords] = useState(() => createWords(locale, table, hour12));
  // Made again only for another locale or clock: a refreshed page passes an equal table as a new object.
  if (words.locale !== locale || words.hour12 !== hour12) setWords(createWords(locale, table, hour12));
  return <WordsContext value={words}>{children}</WordsContext>;
}

/** The language to draw in; English outside a provider. */
export function useWords(): Words {
  return useContext(WordsContext);
}
