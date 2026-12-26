import type { Words } from "@/i18n/words";
import { daysLabel, windowTimes } from "./display";
import { FAMILYFI_POLICY_PREFIX, rulePolicyNames, websitesPolicyName } from "./policy-names";
import { windowOverlaps } from "./rule-windows";
import { ruleCategoryWebsites, type CategoryWebsites, type FilterValue, type RuleKind, type RuleWindow } from "./rules";

/** A rule as the editor holds it. A window without an id has not been saved yet. */
export type RuleDraft = {
  id: string;
  name: string;
  useGeneratedName: boolean;
  kind: RuleKind;
  /** A filter rule's selections, by the filter plugin's item ids. */
  filterValues?: Record<string, FilterValue>;
  groupIds: string[];
  mode: "always" | "scheduled";
  windows: RuleWindow[];
};

/** `verb` is a code; a screen shows `ruleWriteVerb`. */
export type RuleWrite = { verb: "NEW" | "CHANGE" | "DELETE" | "KEEP"; name: string; detail: string };

/** The tag a write takes in the preview: "NEW". */
export function ruleWriteVerb(verb: RuleWrite["verb"], { t }: Words): string {
  return verb === "NEW" ? t("rules.writeNew") : verb === "CHANGE" ? t("rules.writeChange") : verb === "DELETE" ? t("rules.writeDelete") : t("rules.writeKeep"); // not shown: codes
}

const sameList = (a: readonly (string | number)[], b: readonly (string | number)[]) =>
  [...a].sort().join() === [...b].sort().join();

/** A rule's selections in one order, whichever order they were picked in. */
const sortedValues = (values: Record<string, FilterValue> = {}) =>
  Object.entries(values)
    .map(([id, value]) => [id, Array.isArray(value) ? [...value].sort() : value] as const)
    .sort(([a], [b]) => a.localeCompare(b));

/**
 * What saving the draft will write to UniFi, policy by policy, against the rule as it
 * was saved (null for a new rule). A window keeps its policy through an edit, so a
 * rename or a new time is a change to that policy, not a delete and a create.
 */
export function ruleWritePlan(saved: RuleDraft | null, draft: RuleDraft, categoryWebsites: CategoryWebsites = {}, words: Words): RuleWrite[] {
  const writes = windowWrites(saved, draft, rulePolicyNames(draft), saved ? rulePolicyNames(saved) : [], words);
  // The websites policies its categories add (the Categories page) follow the category policies, window by window.
  const websites = ruleCategoryWebsites(draft, categoryWebsites).length > 0;
  const savedWebsites = saved !== null && ruleCategoryWebsites(saved, categoryWebsites).length > 0;
  if (websites) {
    const before = savedWebsites ? saved : null;
    writes.push(
      ...windowWrites(before, draft, rulePolicyNames(draft).map(websitesPolicyName), before ? rulePolicyNames(before).map(websitesPolicyName) : [], words),
    );
  } else if (savedWebsites) {
    rulePolicyNames(saved).forEach((name) => writes.push({ verb: "DELETE", name: websitesPolicyName(name), detail: words.t("rules.writeBlocksChanged") }));
  }
  return writes;
}

function windowWrites(saved: RuleDraft | null, draft: RuleDraft, names: string[], savedNames: string[], words: Words): RuleWrite[] {
  const { t } = words;
  const blocksChanged =
    saved !== null &&
    (saved.kind !== draft.kind || JSON.stringify(sortedValues(saved.filterValues)) !== JSON.stringify(sortedValues(draft.filterValues)));
  const groupsChanged = saved !== null && !sameList(saved.groupIds, draft.groupIds);
  const shared = [...(blocksChanged ? [t("rules.writeBlocksChanged")] : []), ...(groupsChanged ? [t("rules.writeGroupsChanged")] : [])];
  const change = (name: string, before: string, reasons: string[]): RuleWrite => {
    const why = [...(before !== name ? [t("rules.writeRenamed", { name: before })] : []), ...reasons, ...shared];
    return why.length ? { verb: "CHANGE", name, detail: why.join(" · ") } : { verb: "KEEP", name, detail: t("rules.writeNoChange") }; // not shown: a code
  };
  const writes: RuleWrite[] = [];

  if (draft.mode === "always") {
    const name = names[0] ?? `${FAMILYFI_POLICY_PREFIX}${draft.name}`;
    if (saved?.mode === "always") writes.push(change(name, savedNames[0]!, []));
    else writes.push({ verb: "NEW", name, detail: t("rules.writeAlwaysOn") }); // not shown: a code
    if (saved?.mode === "scheduled") {
      savedNames.forEach((before) => writes.push({ verb: "DELETE", name: before, detail: t("rules.writeReplacedByAlways") }));
    }
    return writes;
  }

  if (saved?.mode === "always") writes.push({ verb: "DELETE", name: savedNames[0]!, detail: t("rules.writeReplacedByWindows") });
  const savedWindows = saved?.mode === "scheduled" ? saved.windows : [];
  draft.windows.forEach((window, index) => {
    const name = names[index]!;
    const at = window.id ? savedWindows.findIndex((item) => item.id === window.id) : -1;
    if (at < 0) {
      writes.push({ verb: "NEW", name, detail: `${windowTimes(window.start, window.end, words)} · ${daysLabel(window.days, words)}` }); // not shown: a code
      return;
    }
    const before = savedWindows[at]!;
    const timesChanged = before.start !== window.start || before.end !== window.end || !sameList(before.days, window.days);
    const times = { before: windowTimes(before.start, before.end, words), after: windowTimes(window.start, window.end, words) };
    const schedule = sameList(before.days, window.days)
      ? t("rules.writeSchedule", times)
      : t("rules.writeScheduleDays", { ...times, days: daysLabel(window.days, words) });
    writes.push(change(name, savedNames[at]!, timesChanged ? [schedule] : []));
  });
  savedWindows.forEach((window, index) => {
    if (draft.windows.some((item) => item.id === window.id)) return;
    writes.push({ verb: "DELETE", name: savedNames[index]!, detail: t("rules.writeWindowRemoved") });
  });
  return writes;
}

/** One sentence per pair of windows that block at the same time on some day. */
export function overlapNotices(windows: RuleWindow[], { t }: Words): string[] {
  const title = (window: RuleWindow, index: number) => window.name.trim() || t("rules.windowNumber", { number: index + 1 });
  return windowOverlaps(windows).map(([a, b]) => t("rules.windowsOverlap", { first: title(windows[a]!, a), second: title(windows[b]!, b) }));
}
