import type { ReactNode } from "react";

/** A part of a sentence in bold: the web's usual `mark` for `Marked`. */
export function bold(text: string): ReactNode {
  return <span className="font-semibold">{text}</span>;
}
