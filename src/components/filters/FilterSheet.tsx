"use client";
/**
 * The choice sheet behind a filter mark, drawn as the Block and Pause sheets are. What it says
 * and sends is shared with the native app (`src/lib/filter-sheet.ts`); the sheet is the web's own.
 */

import { useWords } from "@/i18n/WordsProvider";
import { Modal } from "@/components/ui/Modal";
import type { CategorySheetState } from "@/lib/category-marks";
import { useState } from "react";
import { applyFilterAction, filterChoiceHref, filterSheetCopy } from "@/lib/filter-sheet";
import { useAppData } from "@/components/AppDataProvider";
import type { Group } from "@/lib/types";
import { NetworkCheckDetails } from "@/components/upstream/NetworkCheckDetails";
import { FilterSheetContent } from "@/ui/FilterSheetContent";
import { ChoiceLinkRow, ChoiceRow, ChoiceSheetFooter } from "@/components/ui/ChoiceRows";

/** What a mark opens (`src/lib/category-marks.ts`). */
export type FilterSheetState = CategorySheetState;

export function FilterSheet({
  group,
  state,
  onClose,
}: {
  group: Group;
  state: FilterSheetState;
  onClose: () => void;
}) {
  const words = useWords();
  const { mutate, store } = useAppData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const copy = filterSheetCopy(group, state, undefined, words);
  const upstream = state.kind === "category" ? state.upstream : null;

  async function run() {
    if (busy || copy.action === "websites") return;
    setBusy(true);
    setError("");
    try {
      // The store reloads once the change lands. A write it refused stays open, saying why.
      const result = await applyFilterAction(mutate, group, state, copy.action, words);
      if (result === undefined) {
        setError(store.getState().error || words.t("rules.sheetFailed"));
        return;
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : words.t("rules.sheetFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal labelledBy="filter-sheet-title" size="confirm" onClose={onClose}>
      <FilterSheetContent copy={copy} error={error} details={upstream?.networks?.length ? <NetworkCheckDetails check={upstream} /> : undefined} />
      {copy.choices.map((choice) => {
        const href = filterChoiceHref(group, state, copy.action, choice, words);
        return href ? (
          <ChoiceLinkRow key={choice.id} label={choice.label} note={choice.note} href={href} onNavigate={onClose} testID={`filter-sheet-${choice.id}`} />
        ) : (
          <ChoiceRow key={choice.id} label={choice.label} note={choice.note} name={choice.label} disabled={busy} onPress={() => void run()} testID={`filter-sheet-${choice.id}`} />
        );
      })}
      <ChoiceSheetFooter onCancel={onClose} />
    </Modal>
  );
}
