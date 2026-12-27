"use client";

import Link from "next/link";

import { useWords } from "@/i18n/WordsProvider";
import { CANCEL_BUTTON } from "@/components/ui/buttons";

/**
 * A choice sheet's rows (Block, Pause, Unblock, a child's ask, a category): each choice a full-width
 * row with its label in the accent on the left and its note in grey on the right, then Cancel
 * alone at the right of the footer (docs/design.md, Choice sheets).
 */
const ROW = "flex w-full items-baseline gap-2.5 border-t border-[var(--ff-line)] px-[18px] py-3 text-left disabled:opacity-[var(--ff-disabled-opacity)]";

/** Outside English a short label stays on one line and its note wraps instead; a long label takes up to 65%. */
function RowText({ label, note }: { label: string; note: string }) {
  return (
    <>
      <span className="flex-1 text-[15px] font-semibold text-[var(--ff-accent)] [&:not(:lang(en))]:max-w-[65%] [&:not(:lang(en))]:flex-[1_0_auto]">{label}</span>
      <span className="text-[14px] text-[var(--ff-muted)] [&:not(:lang(en))]:ml-auto">{note}</span>
    </>
  );
}

/** A choice that acts in place, or opens a picker under it (`expanded`). */
export function ChoiceRow({
  label,
  note,
  name,
  onPress,
  expanded,
  disabled,
  testID,
}: {
  label: string;
  note: string;
  /** Its accessible name, when the label alone should name it. */
  name?: string;
  onPress: () => void;
  expanded?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  return (
    <button type="button" aria-label={name} aria-expanded={expanded} disabled={disabled} data-testid={testID} className={ROW} onClick={onPress}>
      <RowText label={label} note={note} />
    </button>
  );
}

/** A choice that goes to another page, such as the rule editor. */
export function ChoiceLinkRow({ label, note, href, onNavigate, testID }: { label: string; note: string; href: string; onNavigate: () => void; testID?: string }) {
  return (
    <Link href={href} aria-label={label} data-testid={testID} className={ROW} onClick={onNavigate}>
      <RowText label={label} note={note} />
    </Link>
  );
}

/** The sheet's foot: Cancel alone at the right, under a hairline. */
export function ChoiceSheetFooter({ onCancel }: { onCancel: () => void }) {
  const { t } = useWords();
  return (
    <div className="flex justify-end border-t border-[var(--ff-line)] px-[18px] pt-3 pb-[18px]">
      <button type="button" className={CANCEL_BUTTON} onClick={onCancel} data-testid="choice-sheet-cancel">
        {t("shell.cancel")}
      </button>
    </div>
  );
}
