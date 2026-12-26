"use client";

import { useEffect } from "react";
import { useWords } from "@/i18n/WordsProvider";
import { setApiWords } from "@/lib/api";

/** Tells the API calls, which run outside React, which language the page is in. */
export function ApiWords() {
  const words = useWords();
  useEffect(() => setApiWords(words), [words]);
  return null;
}
