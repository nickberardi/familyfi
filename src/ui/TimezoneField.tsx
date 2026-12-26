"use client";

import { useWords } from "@/i18n/WordsProvider";
import { TIMEZONES, settingsCopy } from "@/lib/settings-copy";

import { FormField } from "./FormField";
import { useUI } from "./UIContext";

/** The household's time zone, from the platform's menu; a zone set elsewhere stays on offer. */
export function TimezoneField({ value, onChange, disabled }: { value: string; onChange: (next: string) => void; disabled?: boolean }) {
  const ui = useUI();
  const { timezone } = settingsCopy(useWords());
  const zones: readonly string[] = TIMEZONES.includes(value as (typeof TIMEZONES)[number]) || !value ? TIMEZONES : [value, ...TIMEZONES];
  return (
    <FormField label={timezone}>
      <ui.Select label={timezone} value={value} options={zones.map((zone) => ({ value: zone, label: zone }))} onChange={onChange} disabled={disabled} variant="field" testID="settings-timezone" />
    </FormField>
  );
}
