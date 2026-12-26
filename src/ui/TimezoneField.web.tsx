"use client";

import { useWords } from "@/i18n/WordsProvider";
import { TIMEZONES, settingsCopy } from "@/lib/settings-copy";

/** The web's timezone field: type any zone, with the common ones suggested. */
export function TimezoneField({ value, onChange }: { value: string; onChange: (next: string) => void; disabled?: boolean }) {
  const { timezone } = settingsCopy(useWords());
  return (
    <label className="min-w-[220px] flex-1 text-[14px] font-semibold text-[var(--ff-muted)]">
      {timezone}
      <input
        list="ff-tz"
        className="ff-input mt-1 font-normal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <datalist id="ff-tz">
        {TIMEZONES.map((zone) => (
          <option key={zone} value={zone} />
        ))}
      </datalist>
    </label>
  );
}
