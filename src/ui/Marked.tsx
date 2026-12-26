import { Fragment, type ReactNode } from "react";

/** Stands in a sentence for the part drawn its own way, such as an address in mono: pass it as the entry's value, and what to draw as `value`. */
export const VALUE = "\uE000";

/**
 * A sentence from the language files with parts drawn their own way: each `[marked]` part of the entry
 * through `mark` (a bold lead, a link, a port in mono), and `VALUE` as `value`. Anything a person typed
 * goes in as `value`, never inside the marks, so brackets in an address stay as they are.
 */
export function Marked({ text, mark, value }: { text: string; mark?: (text: string) => ReactNode; value?: ReactNode }) {
  return text.split(/(\[[^\]]+\]|\uE000)/).map((part, index) => (
    <Fragment key={index}>{part === VALUE ? value : mark && part.startsWith("[") ? mark(part.slice(1, -1)) : part}</Fragment>
  ));
}
