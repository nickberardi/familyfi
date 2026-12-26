/**
 * The names FamilyFi itself gives a rule or a window: the rules setup suggests (`setup.ts`), the
 * one-tap presets (`internetRulePresets` in `rules.ts`) and the windows with a sign of their own
 * (`windowSign` in `ask-alert.ts`). A rule keeps the name it was made with whatever language is shown,
 * so code that asks whether a saved name is one of these asks here.
 *
 * A name stays listed when its wording changes: a household may still have a rule saved under it. The
 * name FamilyFi gives today comes from the language files, and `words-shell.test.ts` checks it is here.
 */
const KNOWN_NAMES = {
  childrensBedtime: ["Children’s bedtime"], // not shown: a saved name to compare with
  teensBedtime: ["Teens’ bedtime"], // not shown: a saved name to compare with
  bedtime: ["Bedtime"], // not shown: a saved name to compare with
  homework: ["Homework"], // not shown: a saved name to compare with
  homeworkTime: ["Homework time"], // not shown: a saved name to compare with
  dinner: ["Dinner"], // not shown: a saved name to compare with
  schoolMornings: ["School mornings"], // not shown: a saved name to compare with
  schoolNights: ["School nights"], // not shown: a saved name to compare with
} as const satisfies Record<string, readonly string[]>;

export type KnownName = keyof typeof KNOWN_NAMES;

/** Which of FamilyFi's own names this saved one is, or null when a family chose it. */
export function knownName(name: string): KnownName | null {
  const found = Object.entries<readonly string[]>(KNOWN_NAMES).find(([, names]) => names.includes(name));
  return found ? (found[0] as KnownName) : null;
}
