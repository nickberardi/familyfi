/**
 * Laying a language's text: its region over its language over English. It imports no text, so an app
 * uses it with its own files.
 */
import { canonicalTag } from "./languages";
import type { Area, Table } from "./words";

/** A language's text in `files`, in `areas` or in all of them. */
export function layered(files: Record<string, Table>, locale: string, areas?: readonly Area[]): Table {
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
