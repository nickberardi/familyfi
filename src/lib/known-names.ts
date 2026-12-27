import KNOWN_NAMES from "@/i18n/known-names.json";

/**
 * The names FamilyFi itself gives a rule or a window: the rules setup suggests (`setup.ts`), the
 * one-tap presets (`internetRulePresets` in `rules.ts`) and the windows with a sign of their own
 * (`windowSign` in `ask-alert.ts`). A rule keeps the name it was made with whatever language is shown,
 * so code that asks whether a saved name is one of these asks here.
 *
 * `known-names.json` holds them in every language, older wordings included; `pnpm run i18n` writes it.
 */
export type KnownName = keyof typeof KNOWN_NAMES;

/** Which of FamilyFi's own names this saved one is, or null when a family chose it. */
export function knownName(name: string): KnownName | null {
  const found = Object.entries<readonly string[]>(KNOWN_NAMES).find(([, names]) => names.includes(name));
  return found ? (found[0] as KnownName) : null;
}
