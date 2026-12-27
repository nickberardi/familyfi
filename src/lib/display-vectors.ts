/**
 * Runs `tests/fixtures/display-vectors.json` against the display logic: one runner per function,
 * the modules whose every export needs a vector, and one vector's replay. familyfi's unit test and
 * the Expo app (in Node and on device, where the JavaScript engine's Intl differs) share it.
 */
import type { Words } from "@/i18n/words";
import * as apiCompat from "./api-compat";
import * as blockSwitchModule from "./block-switch";
import * as groupActionsModule from "./group-actions";
import * as deviceActions from "./device-actions";
import * as display from "./display";
import * as familyNext from "./family-next";
import * as groupAsk from "./group-ask";
import * as groupSchedule from "./group-schedule";
import * as pauseSheet from "./pause-sheet";
import type { PauseSheetOption } from "./pause-sheet";
import * as ruleActions from "./rule-actions";
import * as ruleWindows from "./rule-windows";
import * as watchApp from "./watch-app-copy";
import type { Rule } from "./rules";
import type { Device, Group } from "./types";

/** `language` and `hour12` are set together, on a case in another language than English; one without them is in English on a 12-hour clock. */
export type Vector = { fn: string; name: string; language?: string; hour12?: boolean; input: Record<string, unknown>; expected: unknown };
/** `devices`: what one device shows, apart from `vectors` because the watches replay those and have no device screens. */
export type VectorFile = { version: number; vectors: Vector[]; devices?: Vector[] };

/* Every argument arrives as plain JSON, so each runner names its inputs and rebuilds instants. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each runner reads the fields its function takes
type Input = Record<string, any>;
const at = (value: string) => new Date(value);
const iso = (value: Date | null) => (value === null ? null : value.toISOString());

/** Among the `devices` vectors it also gets the household's devices, and each one's badge from the group's rules. */
const cardNoteLine = (i: Input, words: Words) =>
  i.devices
    ? display.cardNoteLine(i.group, i.windows, i.devices, at(i.now), (device) => deviceActions.deviceStatus(device, i.group as Group, i.rules as Rule[], i.timeZone, at(i.now), words).badge, words)
    : display.cardNoteLine(i.group, i.windows, undefined, undefined, undefined, words);

export const RUNNERS: Record<string, (input: Input, words: Words) => unknown> = {
  minutesFromHhmm: (i) => display.minutesFromHhmm(i.value),
  localNowPercent: (i) => display.localNowPercent(i.timeZone, at(i.now)),
  roleLabel: (i, words) => display.roleLabel(i.role, words),
  initials: (i) => display.initials(i.name),
  deviceKindLabel: (i, words) => display.deviceKindLabel(i.hostname, words),
  deviceIcon: (i) => display.deviceIcon(i.hostname),
  formatHhmm: (i, words) => display.formatHhmm(i.value, words),
  formatClock: (i, words) => display.formatClock(at(i.date), i.timeZone, words),
  daysLabel: (i, words) => display.daysLabel(i.days, words),
  windowTimes: (i, words) => display.windowTimes(i.start, i.end, words),
  cardNoteLine,
  cardStateLabel: (i, words) => display.cardStateLabel(i.group, i.windows, i.timeZone, at(i.now), words),
  bedtimeEndDays: (i) => display.bedtimeEndDays(i.days, i.start, i.end),
  nextClockOnDays: (i) => iso(display.nextClockOnDays(i.timeZone, i.days, i.hhmm, at(i.now))),
  relativeDayLabel: (i, words) => display.relativeDayLabel(at(i.instant), i.timeZone, at(i.now), words),
  rulesBlockingGroup: (i) => groupActionsModule.rulesBlockingGroup(i.group, i.rules as Rule[], i.timeZone, at(i.now)),
  groupUnblock: (i) => groupActionsModule.groupUnblock(i.group, i.rules as Rule[], at(i.now)),
  groupRulePause: (i) => groupActionsModule.groupRulePause(i.group, i.rules as Rule[], at(i.now)),
  groupStatus: (i, words) => groupActionsModule.groupStatus(i.group as Group, i.rules as Rule[], i.timeZone, at(i.now), words),
  groupStatusColor: (i) => groupActionsModule.groupStatusColor(i.tone),
  groupStatusParts: (i, words) => groupActionsModule.groupStatusParts(i.group as Group, i.rules as Rule[], i.timeZone, at(i.now), words),
  groupBadge: (i, words) => groupActionsModule.groupBadge(i.badge, words),
  groupDetailColor: (i) => groupActionsModule.groupDetailColor(i.change),
  rulesToUnblock: (i) => groupActionsModule.rulesToUnblock(i.group, i.rules as Rule[], i.timeZone, at(i.now)),
  standingRule: (i) => groupActionsModule.standingRule(i.rule),
  // The Block button default: which rule the button stands for (its id, or null for all internet), and what may be picked.
  blockButtonRule: (i) => groupActionsModule.blockButtonRule(i.group, i.rules as Rule[])?.id ?? null,
  blockButtonChoice: (i) => groupActionsModule.blockButtonChoice(i.rule),
  groupHeaderActions: (i, words) => groupActionsModule.groupHeaderActions(i.group as Group, i.rules as Rule[], i.timeZone, at(i.now), undefined, words),
  groupRuleActions: (i, words) => groupActionsModule.groupRuleActions(i.group as Group, i.rules as Rule[], at(i.now), words),
  // Each rule goes by its own name, so a client without the gateway's catalog replays these as they are.
  groupScheduleRuleRows: (i, words) => groupSchedule.groupScheduleRuleRows(i.group as Group, i.rules as Rule[], i.timeZone, at(i.now), words),
  pauseSheetTitle: (i, words) => pauseSheet.pauseSheetTitle(i.group, i.mode, words),
  pauseSheetBody: (i, words) => pauseSheet.pauseSheetBody(i.group, i.mode, i.deviceNames, words),
  pauseSheetOptions: (i, words) => pauseSheet.pauseSheetOptions(i.group, i.windows, i.mode, i.timeZone, at(i.now), words),
  rulePauseSheetTitle: (i, words) => pauseSheet.rulePauseSheetTitle(i.rule, i.mode, words),
  rulePauseSheetBody: (i, words) => pauseSheet.rulePauseSheetBody(i.rule, i.mode, words),
  rulePauseSheetOptions: (i, words) => pauseSheet.rulePauseSheetOptions(i.rule, i.windows, i.mode, i.timeZone, at(i.now), i.wording, words),
  unblockSheetTitle: (i, words) => pauseSheet.unblockSheetTitle(i.group, i.mode, words),
  unblockSheetBody: (i, words) => pauseSheet.unblockSheetBody(i.group, i.blocking, i.mode, words),
  unblockSheetOptions: (i, words) => pauseSheet.unblockSheetOptions(i.unblock, i.blocking, i.mode, i.timeZone, at(i.now), words),
  pauseSheetCustom: (i, words) => pauseSheet.pauseSheetCustom(i.group, i.custom, i.mode, i.timeZone, at(i.now), words),
  rulePauseSheetCustom: (i, words) => pauseSheet.rulePauseSheetCustom(i.rule, i.custom, i.mode, i.timeZone, at(i.now), words),
  unblockSheetCustom: (i, words) => pauseSheet.unblockSheetCustom(i.unblock, i.custom, i.mode, i.timeZone, at(i.now), words),
  customPauseLabel: (i, words) => pauseSheet.customPauseLabel(i.custom, words),
  // JSON keeps an option's words and request only, and "current" alone doesn't say that it has no end.
  withCustomChoices: (i, words) =>
    pauseSheet.withCustomChoices(
      (i.options as PauseSheetOption[]).map((option) => (option.request.kind === "current" && option.note === words.t("groups.sheetNoEndTime") ? pauseSheet.offering(option, "noEnd") : option)),
      i.recent,
      words,
    ),
  // Each device keeps its last custom choice in this shape, so every client reads back the same.
  parseCustomPause: (i) => pauseSheet.parseCustomPause(i.stored),
  groupRuleSheetTitle: (i, words) => pauseSheet.groupRuleSheetTitle(i.group, i.name, i.mode, i.wording, words),
  groupRuleSheetBody: (i, words) => pauseSheet.groupRuleSheetBody(i.group, i.name, i.mode, i.wording, words),
  ruleActionSpecs: (i, words) => ruleActions.ruleActionSpecs(i.rule as Rule, i.timeZone, at(i.now), words),
  ruleStateLine: (i, words) => ruleActions.ruleStateLine(i.rule, i.timeZone, at(i.now), words),
  ruleGroupStateLines: (i, words) => ruleActions.ruleGroupStateLines(i.rule, i.groupNames, i.timeZone, at(i.now), words),
  windowTitle: (i) => ruleWindows.windowTitle(i.window),
  isWindowActive: (i) => ruleWindows.isWindowActive(i.window, at(i.now), i.timeZone),
  windowEndsAt: (i) => iso(ruleWindows.windowEndsAt(i.window, at(i.now), i.timeZone)),
  nextWindowStart: (i) => iso(ruleWindows.nextWindowStart(i.window, at(i.now), i.timeZone)),
  windowDayBands: (i) => ruleWindows.windowDayBands(i.window, i.weekday),
  windowOverlaps: (i) => ruleWindows.windowOverlaps(i.windows),
  internetState: (i) => ruleWindows.internetState(i.group, i.windows, at(i.now), i.timeZone),
  localWeekday: (i) => ruleWindows.localWeekday(at(i.now), i.timeZone),
  // A child's ask, as a parent answers it: the card's line and the answer sheet.
  waitingAsk: (i) => groupAsk.waitingAsk(i.group, at(i.now)),
  groupAskLine: (i, words) => groupAsk.groupAskLine(i.group, at(i.now), undefined, words),
  askSheetTitle: (i, words) => groupAsk.askSheetTitle(i.group, i.ask, undefined, words),
  askSheetBody: (i, words) => groupAsk.askSheetBody(i.ask, i.rules ?? [], i.timeZone, at(i.now), i.ahead, words),
  askSheetOptions: (i, words) => groupAsk.askSheetOptions(i.ask, i.rules as Rule[], i.timeZone, at(i.now), i.group, i.ahead, words),
  askSheetCustom: (i, words) => groupAsk.askSheetCustom(i.custom, i.ask, i.rules as Rule[], i.timeZone, at(i.now), i.ahead, words),
  askDeclineOption: (i, words) => groupAsk.askDeclineOption(i.timeZone, at(i.now), i.waitMinutes, words),
  askSheetChoices: (i, words) => groupAsk.askSheetChoices(i.ask, i.rules as Rule[], i.timeZone, at(i.now), i.waitMinutes, i.group, i.ahead, words),
  askSheetCustomOption: (i, words) => pauseSheet.askSheetCustomOption(i.custom, i.timeZone, at(i.now), words),
  watchNoun: (i, words) => watchApp.watchNoun(i.platform, words),
  watchPhoneNoun: (i, words) => watchApp.watchPhoneNoun(i.platform, words),
  watchAppCopy: (i, words) => watchApp.watchAppCopy(i.platform, words),
  watchShownHouse: (i) => watchApp.watchShownHouse(i.houseIds, i.phoneHouseId, i.choice),
  // The system's Block switches (a Quick Settings tile, a Control Center control) port these.
  blockSwitch: (i, words) => blockSwitchModule.blockSwitch(i.group as Group, i.rules as Rule[], i.timeZone, at(i.now), words),
  blockSwitchWrite: (i) => blockSwitchModule.blockSwitchWrite(i.group as Group, i.rules as Rule[], at(i.now), i.turnOn),
  unblockAnswer: (i, words) => blockSwitchModule.unblockAnswer(i.group as Group, i.rules as Rule[], i.timeZone, at(i.now), words),
  resumeAnswer: (i, words) => blockSwitchModule.resumeAnswer({ group: i.group as Group | undefined, ruleId: i.ruleId }, i.rules as Rule[], i.timeZone, at(i.now), words),
  ruleUnblockAnswer: (i, words) => blockSwitchModule.ruleUnblockAnswer(i.group, i.choice, at(i.until), i.timeZone, words),
  quickSettingsTileCopy: (_, words) => blockSwitchModule.quickSettingsTileCopy(words),
  // The watches decide from `/health` whether to show the household, so each ports the check.
  apiCompatibility: (i) => apiCompat.apiCompatibility(i.health, i.client),
  // A parent's watch face, Smart Stack card and Tile: what changes next across the family.
  familyTimeline: (i, words) => familyNext.familyTimeline(i.groups as Group[], i.rules as Rule[], i.timeZone, at(i.now), i.hours, words),
};

/** One runner per function in the file's `devices`. */
export const DEVICE_RUNNERS: Record<string, (input: Input, words: Words) => unknown> = {
  deviceStatus: (i, words) => deviceActions.deviceStatus(i.device as Device, i.group as Group, i.rules as Rule[], i.timeZone, at(i.now), words),
  cardNoteLine,
  deviceHeaderActions: (i, words) => deviceActions.deviceHeaderActions(i.device as Device, i.group as Group, i.rules as Rule[], i.timeZone, at(i.now), words),
};

/** The modules whose every exported function must have a vector, or a reason in `EXCLUDED`. */
export const MODULES = { apiCompat, blockSwitch: blockSwitchModule, display, familyNext, groupActions: groupActionsModule, groupAsk, groupSchedule, pauseSheet, ruleActions, ruleWindows, watchApp };

/** Exported functions with no vector, each with the reason. */
export const EXCLUDED: Record<string, string> = {
  apiCompatCopy: "the apps' update screens, which no native code draws; tests/unit/words-shell.test.ts", // not shown: a reason, for tests
  ApiMismatchError: "the error pairing throws, which only the phone shows; tests/unit/companion-pairing.test.ts", // not shown: a reason, for tests
  cardState: "cardStateLabel's words with the fact in them, for groupStatus; both have vectors", // not shown: a reason, for tests
  onlineLabel: "how cardStateLabel and groupStatus join a fact to Online; both have vectors", // not shown: a reason, for tests
  windowFact: "a blocking window's fact in cardStateLabel and groupStatus; both have vectors", // not shown: a reason, for tests
  quickSettingsCopy: "the app's Quick Settings screen, which no native code draws; tests/unit/words-groups.test.ts", // not shown: a reason, for tests
  blockControlCopy: "the iPhone control's words, which no function writes; tests/unit/words-groups.test.ts", // not shown: a reason, for tests
  familyNextWords: "the words the watches draw around the timeline; familyTimeline's vectors cover those it says", // not shown: a reason, for tests
  groupPath: "an API path, not display text", // not shown: a reason, for tests
  deviceKind: "a code, never shown; deviceKindLabel and deviceIcon carry the same matching, with vectors; tests/unit/label-free-logic.test.ts", // not shown: a reason, for tests
  unblocks: "reads an action's run and shows nothing; the groupHeaderActions vectors pin each run; tests/unit/label-free-logic.test.ts", // not shown: a reason, for tests
  groupState: "codes, never shown; the groupStatus and groupStatusParts vectors carry its tone, badge and change", // not shown: a reason, for tests
  limitedGroupIds: "the Family page's heading, phone and web only, read from groupState; the groupStatusParts vectors cover Limited; tests/unit/group-page.test.ts", // not shown: a reason, for tests
  // The Watch lists a group's rules but draws no schedule bar.
  groupScheduleToday: "the schedule bar and today's list are phone and web only; tests/unit/group-schedule.test.ts", // not shown: a reason, for tests
  groupScheduleRules: "returns the rules themselves; the groupScheduleRuleRows vectors cover their titles and order", // not shown: a reason, for tests
  noEndTime: "a yes or no, not display text; one device's sheets, which the watches lack, are tested in tests/unit/group-pause-sheet.test.ts", // not shown: a reason, for tests
  offering: "keeps with an option what its words offer; tests/unit/group-pause-sheet.test.ts covers it, on real sheets", // not shown: a reason, for tests
  offersCustomPause: "a yes or no, not display text; the withCustomChoices vectors cover it, and tests/unit/words-groups.test.ts", // not shown: a reason, for tests
  withRequest: "one device's Unblock sheet, which the watches lack; tests/unit/device-block-writes.test.ts", // not shown: a reason, for tests
  timedLiftOptions: "the rulePauseSheetOptions and unblockSheetOptions vectors cover it; tests/unit/group-pause-sheet.test.ts covers one device's", // not shown: a reason, for tests
  // familyfi-mobile's parent watches replay these vectors, and never show FamilyFi Me's words.
  meWatchAppCopy: "FamilyFi Me's watch words; familyfi-mobile-me's tests check its Swift and Kotlin spell them; tests/unit/me-watch-app-copy.test.ts", // not shown: a reason, for tests
};

export type Outcome =
  | { status: "pass"; vector: Vector }
  | { status: "skip"; vector: Vector; reason: string }
  | { status: "fail"; vector: Vector; actual: unknown };

/**
 * Runs one vector. `skip` names a vector a platform does not compare (a native client maps
 * `--ff-*` colours to its own tokens), or returns null. A JSON round trip drops undefined fields,
 * as the fixture's readers see them. A case is in English on a 12-hour clock unless it has a `language` and `hour12`: pass the `words` it is in.
 */
export function replay(vector: Vector, skip: (vector: Vector) => string | null = () => null, words: Words): Outcome {
  const reason = skip(vector);
  if (reason) return { status: "skip", vector, reason };
  const run = RUNNERS[vector.fn] ?? DEVICE_RUNNERS[vector.fn];
  if (!run) return { status: "fail", vector, actual: `no runner for ${vector.fn}` }; // not shown: for tests
  let actual: unknown;
  try {
    const raw = run(vector.input, words);
    actual = raw === undefined ? undefined : JSON.parse(JSON.stringify(raw));
  } catch (error) {
    return { status: "fail", vector, actual: `threw ${String(error)}` }; // not shown: for tests
  }
  return deepEqual(actual, vector.expected) ? { status: "pass", vector } : { status: "fail", vector, actual };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => bKeys.includes(key) && deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}
