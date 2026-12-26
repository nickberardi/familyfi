"use client";

import { useWords } from "@/i18n/WordsProvider";
import { settingsCopy } from "@/lib/settings-copy";

/** The web's Admin chip: a checkbox and its word, accented while on. */
export function AdminControl({ name, on, onPress, disabled, testID }: { name: string; on: boolean; onPress: () => void; disabled?: boolean; testID?: string }) {
  const words = useWords();
  const { admin } = settingsCopy(words);
  return (
    <button
      type="button"
      aria-label={words.t("settings.adminFor", { name })}
      aria-pressed={on}
      disabled={disabled}
      data-testid={testID}
      className="flex flex-none items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[14px] font-semibold disabled:opacity-40"
      style={{
        borderColor: on ? "var(--ff-accent-line)" : "var(--ff-control-line)",
        background: on ? "var(--ff-accent-wash)" : "var(--ff-ink-on-fill)",
        color: on ? "var(--ff-accent)" : "var(--ff-muted)",
      }}
      onClick={onPress}
    >
      <span
        className="inline-flex h-[15px] w-[15px] items-center justify-center rounded-[4px] border text-[10px] leading-none text-[var(--ff-ink-on-fill)]"
        style={{
          borderColor: on ? "var(--ff-accent)" : "var(--ff-disabled)",
          background: on ? "var(--ff-accent)" : "var(--ff-ink-on-fill)",
        }}
      >
        {on ? "✓" : ""}
      </span>
      {admin}
    </button>
  );
}
