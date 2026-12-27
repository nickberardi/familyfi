import { isEnglish } from "@/i18n/format";
import { useWords } from "@/i18n/WordsProvider";

/** "10:30 PM–7 AM" or "22:30–07:00", then a number and the word after it: "2 devices", "10:30 PM". */
const PAIRS = /(\d[\d:]*(?: [AP]M)?–\d[\d:]*(?: [AP]M)?|\d[\d:]* \p{L}+)/u;
/** The same, with the dot before a fact kept to its first word ("· 2 devices", "· Konto"), so no line ends in a dot. A very long word may still break. */
const DOTTED = /((?:· )?\d[\d:]*(?: [AP]M)?–\d[\d:]*(?: [AP]M)?|(?:· )?\d[\d:]* \p{L}+|· \S{1,20}(?=\s|$))/u;

/**
 * A line of facts whose time ranges and counts never break over two lines ("2 / devices"). Only how
 * it is drawn: the text itself gets no special space or hyphen, so it still copies, searches and
 * compares as written. In a longer language, whose lines run over more often, `whole` keeps all of a
 * short text together ("· 14:05"), and a dot starts the line of the fact after it. English keeps its pairs whole and breaks elsewhere as before.
 */
export function Unbroken({ children, whole = false }: { children: string; whole?: boolean }) {
  const english = isEnglish(useWords());
  if (whole) return english ? children : <span className="whitespace-nowrap">{children}</span>;
  // Split by a group, so every second part is a pair.
  return children.split(english ? PAIRS : DOTTED).map((part, index) =>
    index % 2 ? (
      <span key={index} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}
