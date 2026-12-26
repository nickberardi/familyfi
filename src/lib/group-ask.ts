import { listText } from "@/i18n/format";
import type { Words } from "@/i18n/words";
import { deviceName } from "./device-assign";
import { formatClock } from "./display";
import { groupHeaderActions, rulesToUnblock, unblocks, type GroupRun } from "./group-actions";
import { lengthText, minutesText } from "./lengths";
import { askSheetCustomOption, type CustomPause, type PauseSheetPicker } from "./pause-sheet";
import { ASK_AHEAD_MINUTES, activeWindowsEnd, askableWindows, ruleInternetWindows, type Rule } from "./rules";
import type { Device, Group, GroupAsk } from "./types";

/*
 * A child's ask for more time, as a parent sees and answers it on every client, on the child's own
 * group or on a Thing shared with children, which names the child who asked. The group's card
 * and page show a waiting ask as one line, which opens the answer sheet: yes as the child asked,
 * yes for another time, or Not now, each the ask's `answer` (`answerAsk` in `group-writes.ts`);
 * Unblock for a time the parent picks is the group card's own. Plain data, so the Watch can port it and
 * `tests/fixtures/display-vectors.json` can pin it.
 */

/**
 * What a choice on the answer sheet does: `asked` gives what the child asked for; `for` and `until`
 * lift the rule for another time (resolved at the tap, so a sheet left open never sends an end
 * already passed); `decline` is Not now. `unblock` is the group card's own Unblock button
 * (`groupHeaderActions`), run as if the parent tapped it (`answerAsk`); `unblockFor` is that
 * button's answer for the length the child asked: a break in a pause that alone blocks, or the
 * button's sheet answered with that length. `unblockDevice` ends the own block
 * of the one device the ask is about.
 */
export type AskSheetRequest =
  | { kind: "asked" }
  | { kind: "unblock"; run: GroupRun; ruleId?: string; name?: string }
  | { kind: "unblockFor"; run: "pauseRule" | "unblock" | "unblockNow"; ruleId?: string; name?: string; minutes: number }
  | { kind: "unblockDevice"; mac: string }
  | { kind: "for"; minutes: number } | { kind: "until"; until: string } | { kind: "decline" };

export type AskSheetOption = { label: string; note: string; request: AskSheetRequest };

export type AskSheetChoice = AskSheetOption | PauseSheetPicker;

/** The group's ask while it waits for an answer, else null. */
export function waitingAsk(group: Pick<Group, "ask">, now: Date): GroupAsk | null {
  const ask = group.ask;
  if (!ask || ask.state !== "waiting") return null;
  if (ask.expiresAt && Date.parse(ask.expiresAt) <= now.getTime()) return null;
  return ask;
}

function ruleOf<R extends Pick<Rule, "id">>(ask: GroupAsk, rules: R[]): R | undefined {
  return ask.about === "rule" ? rules.find((rule) => rule.id === ask.ruleId) : undefined;
}

/** What an ask needs of a device to name it. */
type AskDevice = Pick<Device, "mac" | "name" | "hostname">;

/**
 * What the child asked for, in one sentence: "Sam asked to be unblocked", "Sam asked for 30 more minutes".
 * On a shared Thing (`thing`, its name): "Cassie asked to unblock TV", "Cassie asked for 30 more minutes on
 * TV". About one device (`deviceMac`), its name and no length, since a yes ends the device's block for good:
 * "Sam asked to unblock Cassie’s iPad".
 */
function askedBy(name: string, ask: GroupAsk, devices: AskDevice[] | undefined, thing: string | null, words: Words): string {
  const { t } = words;
  if (ask.about === "pause") {
    if (ask.deviceMac) return askedAboutDevice(name, ask, devices, words);
    const length = ask.minutes ? minutesText(ask.minutes, words) : null;
    if (thing) return length ? t("groups.askByUnblockFor", { name, thing, length }) : t("groups.askByUnblock", { name, thing });
    return length ? t("groups.askByUnpauseFor", { name, length }) : t("groups.askByUnpause", { name });
  }
  // More time, as the alert says.
  const length = ask.minutes ? lengthText(ask.minutes, words) : null;
  if (thing) return length ? t("groups.askByMoreOnFor", { name, length, thing }) : t("groups.askByMoreOn", { name, thing });
  return length ? t("groups.askByMoreFor", { name, length }) : t("groups.askByMore", { name });
}

function askedAboutDevice(name: string, ask: GroupAsk, devices: AskDevice[] = [], words: Words): string {
  const device = devices.find((item) => item.mac === ask.deviceMac);
  return device ? words.t("groups.askByUnblock", { name, thing: deviceName(device, words) }) : words.t("groups.askByUnblockOne", { name });
}

/**
 * The line on the group's card and page while an ask waits, which opens the answer sheet: "Asked
 * to be unblocked", "Asked for 30 more minutes". On a shared Thing it names the child who
 * asked: "Cassie asked to unblock it". Null with nothing waiting.
 */
export function groupAskLine(group: Pick<Group, "ask">, now: Date, devices: AskDevice[] | undefined, words: Words): string | null {
  const { t } = words;
  const ask = waitingAsk(group, now);
  if (!ask) return null;
  if (ask.from) {
    // A Thing's own card already names it.
    const { name } = ask.from;
    if (ask.about !== "pause" || ask.deviceMac) return askedBy(name, ask, devices, null, words);
    return ask.minutes ? t("groups.askByUnblockItFor", { name, length: minutesText(ask.minutes, words) }) : t("groups.askByUnblockIt", { name });
  }
  if (ask.about === "pause") {
    if (ask.deviceMac) {
      const device = devices?.find((item) => item.mac === ask.deviceMac);
      return device ? t("groups.askLineUnblock", { device: deviceName(device, words) }) : t("groups.askLineUnblockOne");
    }
    return ask.minutes ? t("groups.askLineUnpauseFor", { length: minutesText(ask.minutes, words) }) : t("groups.askLineUnpause");
  }
  return ask.minutes ? t("groups.askLineMoreFor", { length: lengthText(ask.minutes, words) }) : t("groups.askLineMore");
}

/** The answer sheet's title: "Sam asked to be unblocked"; on a shared Thing "Cassie asked to unblock TV". */
export function askSheetTitle(group: Pick<Group, "name">, ask: GroupAsk, devices: AskDevice[] | undefined, words: Words): string {
  // A shared Thing with no name reads as the child's own ask does.
  return ask.from ? askedBy(ask.from.name, ask, devices, group.name || null, words) : askedBy(group.name, ask, devices, null, words);
}

/**
 * When it was asked, and until when it waits: "Asked at 9:41 PM. It closes at 10:41 PM if no one
 * answers.", and why there is nothing to allow when the rule's window is no longer on.
 */
export function askSheetBody(ask: GroupAsk, rules: Rule[], timezone: string, now: Date, ahead: number = ASK_AHEAD_MINUTES, words: Words): string {
  const { t } = words;
  const clock = (iso: string) => ({ time: formatClock(new Date(iso), timezone, words) });
  const sentences = [t("groups.askAt", clock(ask.at)), ...(ask.expiresAt ? [t("groups.askCloses", clock(ask.expiresAt))] : [])];
  // Time off a rule whose window is no longer on (nor about to start): nothing to allow, so only Not now is offered.
  if (ask.about === "rule" && askSheetOptions(ask, rules, timezone, now, undefined, ahead, words).length === 0) {
    const rule = ruleOf(ask, rules);
    // An always-on rule has no window to lift time off, as the server refuses it.
    const always = rule && activeWindowsEnd(ruleInternetWindows(rule), now, timezone) === null;
    if (!rule) sentences.push(t("groups.askThatRuleNotOn"));
    else sentences.push(always ? t("groups.askRuleAlways", { rule: rule.name }) : t("groups.askRuleNotOn", { rule: rule.name }));
  }
  return sentences.join(" ");
}

/**
 * The answer sheet's quick choices. To unblock: Unblock, the group card's own Unblock button, which
 * does what a tap on it does: ends a pause that alone blocks at once, or opens its sheet, which asks
 * how long, for the Block button rule alone ("Unblock Video for TV?") or for everything blocking the
 * group; nothing while the card's button is not Unblock. Its note says what it lifts. Without the
 * group (`group`) it is a yes with no end. To time off a rule:
 * what the child asked for, and the rest of the window when that is longer, each never past the
 * window's end, as the server caps it; nothing while the rule's window is not on, since then there is
 * nothing to lift. About one device blocked on its own: ending that block alone, with no length,
 * since it does not come back; a rule that is on still blocks the device. A window starting within the household's `ahead` minutes counts as on (`askableWindows`): an ask from
 * the heads-up's countdown, whose time counts from the window's start. Not now comes last (`askSheetChoices`).
 */
export function askSheetOptions(
  ask: GroupAsk,
  rules: Rule[],
  timezone: string,
  now: Date,
  group: Group | undefined,
  ahead: number = ASK_AHEAD_MINUTES,
  words: Words,
): AskSheetOption[] {
  const { t } = words;
  const clock = (at: Date) => ({ time: formatClock(at, timezone, words) });
  const allow = (minutes: number) => t("groups.askAllow", { length: minutesText(minutes, words) });
  if (ask.about === "pause") {
    if (ask.deviceMac) return [{ label: t("groups.actionUnblock"), note: t("groups.askEndsItsBlock"), request: { kind: "unblockDevice", mac: ask.deviceMac } }];
    if (!group) return [{ label: t("groups.actionUnblock"), note: t("groups.askEndsNow"), request: { kind: "asked" } }];
    const { action } = groupHeaderActions(group, rules, timezone, now, undefined, words);
    if (!unblocks(action)) return [];
    const request: AskSheetRequest = { kind: "unblock", run: action.run, ...(action.ruleId ? { ruleId: action.ruleId, name: action.name ?? "" } : {}) };
    if (action.run === "unblockNow") {
      const endsNow: AskSheetOption = { label: t("groups.actionUnblock"), note: t("groups.askEndsNow"), request };
      if (!ask.minutes) return [endsNow];
      // A yes for the child's length gives the block a break, and it blocks again after, until its own end.
      const back = new Date(now.getTime() + ask.minutes * 60_000);
      const end = group.suspension.until ? Date.parse(group.suspension.until) : null;
      if (end !== null && back.getTime() >= end) return [endsNow];
      const asked: AskSheetRequest = { kind: "unblockFor", run: "unblockNow", minutes: ask.minutes };
      return [{ label: allow(ask.minutes), note: t("groups.sheetNoteBlocksAgainAt", clock(back)), request: asked }, endsNow];
    }
    const lifted = action.run === "pauseRule" ? (action.name ?? "") : listText([...new Set(rulesToUnblock(group, rules, timezone, now).map((rule) => rule.name))], words);
    const { active } = group.suspension;
    const chosen = active ? t("groups.askEndsAndLifts", { rules: lifted }) : t("groups.askLifts", { rules: lifted });
    const choose: AskSheetOption = { label: t("groups.actionUnblock"), note: chosen, request };
    // What the child asked for first: the card's own sheet answered with their length.
    if (!ask.minutes || (action.run !== "pauseRule" && action.run !== "unblock")) return [choose];
    const until = { rules: lifted, ...clock(new Date(now.getTime() + ask.minutes * 60_000)) };
    const rule = action.ruleId ? { ruleId: action.ruleId, name: action.name ?? "" } : {};
    const asked: AskSheetRequest = { kind: "unblockFor", run: action.run, ...rule, minutes: ask.minutes };
    return [{ label: allow(ask.minutes), note: active ? t("groups.askEndsAndLiftsUntil", until) : t("groups.askLiftsUntil", until), request: asked }, choose];
  }
  const rule = ruleOf(ask, rules);
  // The window on now, or the one starting within five minutes, whose time counts from its start.
  const window = rule ? askableWindows(ruleInternetWindows(rule), now, timezone, ahead) : undefined;
  const end = window?.end;
  // Not on now nor about to be, or always on: no window to lift time off, and the server refuses it.
  if (!rule || !window || !end) return [];
  const asked = ask.minutes ? new Date(window.from.getTime() + ask.minutes * 60_000) : null;
  // What the child asked for, unless it runs past the window's end: then it is the rest of the window.
  const fits = asked && (!end || asked.getTime() <= end.getTime());
  const options: AskSheetOption[] = [];
  if (ask.minutes && asked && fits) {
    options.push({ label: allow(ask.minutes), note: t("groups.sheetNoteUntil", clock(asked)), request: { kind: "asked" } });
  }
  if (end && (!fits || asked!.getTime() < end.getTime())) {
    options.push({ label: t("groups.sheetUntilEnds", { name: rule.name }), note: t("groups.sheetNoteUntil", clock(end)), request: { kind: "until", until: end.toISOString() } });
  }
  return options;
}

/**
 * A parent's own time, from For… or Until…: lifted until then, or until the window ends if that is
 * sooner, as the server caps it. Null when the time can't be read or the rule's window is not on.
 */
export function askSheetCustom(
  custom: CustomPause,
  ask: GroupAsk,
  rules: Rule[],
  timezone: string,
  now: Date,
  ahead: number = ASK_AHEAD_MINUTES,
  words: Words,
): AskSheetOption | null {
  const rule = ruleOf(ask, rules);
  const window = rule ? askableWindows(ruleInternetWindows(rule), now, timezone, ahead) : undefined;
  const end = window?.end;
  const option = !window || !end ? null : askSheetCustomOption(custom, timezone, now, words);
  if (!window || !option || option.request.kind === "extend" || option.request.kind === "current") return null;
  // For… counts from the window's start when it has not started yet.
  const early = window.from.getTime() > now.getTime();
  const until = option.request.kind === "pauseFor" ? new Date(window.from.getTime() + option.request.minutes * 60_000) : new Date(option.request.until!);
  if (end && until.getTime() >= end.getTime()) {
    return { label: option.label, note: words.t("groups.sheetNoteUntil", { time: formatClock(end, timezone, words) }), request: { kind: "until", until: end.toISOString() } };
  }
  if (until.getTime() <= window.from.getTime()) return null;
  const request: AskSheetRequest =
    option.request.kind === "pauseFor" && !early ? { kind: "for", minutes: option.request.minutes } : { kind: "until", until: until.toISOString() };
  return { label: option.label, note: words.t("groups.sheetNoteUntil", { time: formatClock(until, timezone, words) }), request };
}

/** "Not now": the child can ask again after the household's wait. */
export function askDeclineOption(timezone: string, now: Date, waitMinutes: number | undefined, words: Words): AskSheetOption {
  const { t } = words;
  const again = (minutes: number) => t("groups.askAgainAt", { time: formatClock(new Date(now.getTime() + minutes * 60_000), timezone, words) });
  const note = waitMinutes === undefined ? t("groups.askAgainLater") : waitMinutes === 0 ? t("groups.askAgainNow") : again(waitMinutes);
  return { label: t("groups.askNotNow"), note, request: { kind: "decline" } };
}

/**
 * Every choice on the answer sheet, in order: the quick yeses, For… and Until… for a time of the
 * parent's own (only for time off a rule that is on now), and Not now last.
 */
export function askSheetChoices(
  ask: GroupAsk,
  rules: Rule[],
  timezone: string,
  now: Date,
  waitMinutes: number | undefined,
  group: Group | undefined,
  ahead: number = ASK_AHEAD_MINUTES,
  words: Words,
): AskSheetChoice[] {
  const options = askSheetOptions(ask, rules, timezone, now, group, ahead, words);
  const custom: PauseSheetPicker[] =
    ask.about === "rule" && options.length
      ? [
          { label: words.t("groups.sheetFor"), note: words.t("groups.sheetForNote"), picker: "for" },
          { label: words.t("groups.sheetUntil"), note: words.t("groups.sheetUntilNote"), picker: "until" },
        ]
      : [];
  return [...options, ...custom, askDeclineOption(timezone, now, waitMinutes, words)];
}
