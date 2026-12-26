import { useWords } from "@/i18n/WordsProvider";
import { settingsCopy, settingsTab, settingsTabs, type SettingsTab } from "@/lib/settings-copy";

import { useUI } from "./UIContext";

/** Settings' Household, Gateway and Maintenance tabs, the same on the web and in the app. */
export function SettingsTabs({ value, onChange }: { value: SettingsTab; onChange: (next: SettingsTab) => void }) {
  const ui = useUI();
  const words = useWords();
  return <ui.Segmented name={settingsCopy(words).tabs} value={value} segments={settingsTabs(words)} onChange={(next) => onChange(settingsTab(next))} testID="settings-tabs" />;
}
