import { tableFor } from "@/i18n/tables";
import { createWords, type Table } from "@/i18n/words";

const OPEN = "⟦";
const CLOSE = "⟧";

/** English with every entry between marks, so text that did not come from the language files shows. */
export const MARKED = createWords(
  "en",
  Object.fromEntries(
    Object.entries(tableFor("en")).map(([area, entries]) => [area, Object.fromEntries(Object.entries(entries).map(([key, text]) => [key, `${OPEN}${text}${CLOSE}`]))]),
  ) as Table,
);

/** The text without its marks. */
export function unmarked(text: string): string {
  return text.replaceAll(OPEN, "").replaceAll(CLOSE, "");
}

/** The parts of a text outside every mark. */
export function outsideMarks(text: string): string {
  let depth = 0;
  let outside = "";
  for (const letter of text) {
    if (letter === OPEN) depth += 1;
    else if (letter === CLOSE) depth -= 1;
    else if (!depth) outside += letter;
  }
  return outside;
}

/** Every string in a value, however deep. */
export function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}
