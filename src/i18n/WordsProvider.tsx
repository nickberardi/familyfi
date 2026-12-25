"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

import { createWords, ENGLISH, type Table, type Words } from "./words";

const WordsContext = createContext<Words>(ENGLISH);

/**
 * Gives everything inside it one language's text. The locale and its table come in as props, so
 * the browser's code carries no language but English.
 */
export function WordsProvider({ locale, table, children }: { locale: string; table: Table; children: ReactNode }) {
  const [words, setWords] = useState(() => createWords(locale, table));
  // Made again only for another locale: a refreshed page passes an equal table as a new object.
  if (words.locale !== locale) setWords(createWords(locale, table));
  return <WordsContext value={words}>{children}</WordsContext>;
}

/** The language to draw in; English outside a provider. */
export function useWords(): Words {
  return useContext(WordsContext);
}
