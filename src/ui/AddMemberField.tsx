"use client";

import { useWords } from "@/i18n/WordsProvider";
import { settingsCopy } from "@/lib/settings-copy";

import { useUI } from "./UIContext";

/** Household's add row field, as the platform's own text field; Return adds the member. */
export function AddMemberField({ value, onChange, onSubmit, disabled }: { value: string; onChange: (next: string) => void; onSubmit: () => void; disabled?: boolean }) {
  const ui = useUI();
  const { addMemberPlaceholder } = settingsCopy(useWords());
  return <ui.TextField label={addMemberPlaceholder} value={value} onChange={onChange} placeholder={addMemberPlaceholder} onSubmit={onSubmit} disabled={disabled} testID="settings-add-member" />;
}
