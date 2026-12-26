/** "10:30 PM–7 AM" or "22:30–07:00", then a number and the word after it: "2 devices", "10:30 PM". */
const PAIRS = /([\d:]+(?: [AP]M)?–[\d:]+(?: [AP]M)?|[\d:]+ \p{L}+)/u;

/**
 * A line of facts whose time ranges and counts never break over two lines ("2 / devices"). Only how
 * it is drawn: the text itself gets no special space or hyphen, so it still copies, searches and
 * compares as written.
 */
export function Unbroken({ children }: { children: string }) {
  // Split by a group, so every second part is a pair.
  return children.split(PAIRS).map((part, index) =>
    index % 2 ? (
      <span key={index} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}
