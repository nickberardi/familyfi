"use client";

import { useWords } from "@/i18n/WordsProvider";
import { settingsCopy } from "@/lib/settings-copy";

/** The web's add row field: Settings' full-size input, where Enter adds the member. */
export function AddMemberField({ value, onChange, onSubmit }: { value: string; onChange: (next: string) => void; onSubmit: () => void; disabled?: boolean }) {
  const { addMemberPlaceholder } = settingsCopy(useWords());
  return (
    <input
      className="ff-input flex-1 font-normal"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onSubmit();
        }
      }}
      placeholder={addMemberPlaceholder}
    />
  );
}
