import { weekdayName } from "@/i18n/format";
import type { Words } from "@/i18n/words";
import type { AskAnsweredData, AskData, CheckupProblemData, GatewayChangedData, MePhoneData, MeRoutineData, NewDeviceData, RoutineChangedData, UpdateData } from "./alert-kinds";
import { formatClock, zonedParts } from "./clock";
import { lengthText, minutesText } from "./lengths";
import type { RoutineOverride } from "./routine-pattern";

/**
 * The words of phone alerts and of the Alerts card. A push carries only codes (src/lib/alert-kinds.ts);
 * the phone writes the sentence from them, so the apps restate `alertText` in Swift and Kotlin and
 * familyfi-mobile checks the copies against this file. Plain words for parents (Unassigned, never
 * quarantined), and for children and teens in FamilyFi Me's kinds, `ask.answered` and `routine.changed`.
 */

export type AlertText = { title: string; body: string };

export { lengthText, minutesText };

/** The line iOS shows when it cannot decrypt an alert (the relay sends only the code `A0` for it). */
export function alertFallbackText({ t }: Words): string {
  return t("alerts.fallback");
}

/** FamilyFi Me's line for the same: a child has nothing to look after. */
export function meAlertFallbackText({ t }: Words): string {
  return t("alerts.fallbackMe");
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 1;
}

/** "Emma asked to unblock TV for 2 hours", "Emma asked to be unblocked": `thing` is a shared Thing's name, null for the child's own internet. */
export function askedToUnblock(name: string | null, thing: string | null, length: string | null, { t }: Words): string {
  if (thing) {
    if (name) return length ? t("alerts.askUnblockFor", { name, thing, length }) : t("alerts.askUnblock", { name, thing });
    return length ? t("alerts.askUnblockUnnamedFor", { thing, length }) : t("alerts.askUnblockUnnamed", { thing });
  }
  if (name) return length ? t("alerts.askUnpauseFor", { name, length }) : t("alerts.askUnpause", { name });
  return length ? t("alerts.askUnpauseUnnamedFor", { length }) : t("alerts.askUnpauseUnnamed");
}

/** What a yes gives for a length, off a block: "Yes unblocks TV for 2 hours.", or the child's own internet. */
export function yesUnblocks(name: string | null, thing: string | null, length: string, { t }: Words): string {
  if (thing) return t("alerts.cardYesUnblocks", { thing, length });
  return name ? t("alerts.cardYesUnpauses", { name, length }) : t("alerts.cardYesUnpausesUnnamed", { length });
}

/** What a yes for a length does to the rule asked about, all of it and not one app: "Yes lifts all of Bedtime for Emma for 30 minutes.", "… on Den TV for 30 minutes." */
function yesLiftsFor(name: string | null, thing: string | null, rule: string, length: string, { t }: Words): string {
  if (thing) return t("alerts.askYesLifts", { rule, thing, length });
  return name ? t("alerts.askYesLiftsFor", { rule, name, length }) : t("alerts.askYesLiftsForUnnamed", { rule, length });
}

/** "Emma asked for 30 more minutes", "Emma asked for 30 more minutes on TV": `length` is `lengthText`'s. */
function askedForLength(name: string | null, thing: string | null, length: string, { t }: Words): string {
  if (thing) return name ? t("alerts.askMoreOnFor", { name, thing, length }) : t("alerts.askMoreUnnamedOnFor", { thing, length });
  return name ? t("alerts.askMoreFor", { name, length }) : t("alerts.askMoreUnnamedFor", { length });
}

/** "Emma asked for more time". */
function askedForMore(name: string | null, { t }: Words): string {
  return name ? t("alerts.askMore", { name }) : t("alerts.askMoreUnnamed");
}

/** "Emma asked for more time on TV". */
export function askedForMoreOn(name: string | null, thing: string, { t }: Words): string {
  return name ? t("alerts.askMoreOn", { name, thing }) : t("alerts.askMoreUnnamedOn", { thing });
}

/**
 * What the phone knows beside an alert: its own time zone and now, the overrides it held before this
 * push, and whether it blocks the child's apps itself (Screen Time on an iPhone or iPad), which it
 * stops doing only once FamilyFi Me is opened.
 */
export type AlertPhone = { timeZone: string; now: Date; previous?: RoutineOverride[]; blocksApps?: boolean };

/**
 * What a phone shows for an alert of `kind` with data `data`, or null for a kind it does not know
 * (which the server never sends it). `phone` is what the phone knows besides the push, or null:
 * `ask.new` counts from its now, `ask.answered` says a yes's end on its clock, and `routine.changed`
 * says which rule was newly paused, or paused to a new end, and until when. The last two say less without it.
 */
export function alertText(kind: string, data: Record<string, unknown>, phone: AlertPhone | null, words: Words): AlertText | null {
  const { t } = words;
  switch (kind) {
    case "device.new": {
      const { n, h } = data as Partial<NewDeviceData>;
      const many = count(n);
      if (many > 1) return { title: t("alerts.newDevices"), body: t("alerts.newDevicesBody", { count: many }) };
      const name = text(h);
      return { title: t("alerts.newDevice"), body: name ? t("alerts.newDeviceNamed", { name }) : t("alerts.newDeviceUnnamed") };
    }
    case "ask.new": {
      const { n, t: on, a, r, m, w, e } = data as Partial<AskData>;
      const name = text(n);
      // On a shared Thing: what the child asked to use. When only the child's own device is blocked: that device.
      const thing = text(on);
      const minutes = typeof m === "number" && Number.isInteger(m) && m > 0 ? m : null;
      const length = minutes ? minutesText(minutes, words) : null;
      const now = (phone?.now ?? new Date()).getTime();
      // When the length asked would end, from the window's start for one still to come. A yes gives less
      // once the block ends sooner, so the alert then leaves what it gives to the app.
      const back = minutes ? Math.max(typeof w === "number" ? w * 1000 : now, now) + minutes * 60_000 : null;
      const end = typeof e === "number" ? e * 1000 : null;
      const answer = t("alerts.openToAnswer");
      if (a === "pause") {
        const title = askedToUnblock(name, thing, length, words);
        return { title, body: length && (end === null || back! < end) ? yesUnblocks(name, thing, length, words) : answer };
      }
      const rule = text(r);
      return {
        title: minutes ? askedForLength(name, thing, lengthText(minutes, words), words) : thing ? askedForMoreOn(name, thing, words) : askedForMore(name, words),
        body: length && rule && (end === null || back! <= end) ? yesLiftsFor(name, thing, rule, length, words) : answer,
      };
    }
    case "me.protection": {
      const phone = text((data as Partial<MePhoneData>).p);
      return { title: phone ? t("alerts.screenTimeOff", { phone }) : t("alerts.screenTimeOffUnnamed"), body: t("alerts.screenTimeOffBody") };
    }
    case "me.quiet": {
      const phone = text((data as Partial<MePhoneData>).p);
      return { title: phone ? t("alerts.phoneQuiet", { phone }) : t("alerts.phoneQuietUnnamed"), body: t("alerts.phoneQuietBody") };
    }
    case "me.routine": {
      // `r` names the first rule refused (older servers leave it out); the child's Screen Time card lists them all.
      const { p, n, r } = data as Partial<MeRoutineData>;
      const phone = text(p);
      const name = text(n);
      const rule = text(r);
      const why = () => {
        if (rule) return name ? t("alerts.ruleNotStartedRuleBody", { rule, name }) : t("alerts.ruleNotStartedRuleUnnamedBody", { rule });
        return name ? t("alerts.ruleNotStartedBody", { name }) : t("alerts.ruleNotStartedUnnamedBody");
      };
      return { title: phone ? t("alerts.ruleNotStarted", { phone }) : t("alerts.ruleNotStartedUnnamed"), body: why() };
    }
    case "gateway.changed": {
      const rule = text((data as GatewayChangedData).r);
      return { title: t("alerts.ruleChanged"), body: rule ? t("alerts.ruleChangedBody", { rule }) : t("alerts.ruleChangedUnnamedBody") };
    }
    case "checkup.problem": {
      const many = count((data as Partial<CheckupProblemData>).n);
      return many > 1
        ? { title: t("alerts.checkupProblems", { count: many }), body: t("alerts.checkupProblemsBody") }
        : { title: t("alerts.checkupProblem"), body: t("alerts.checkupProblemBody") };
    }
    case "update.ready": {
      const version = text((data as UpdateData).v);
      return { title: t("alerts.updateReady"), body: version ? t("alerts.updateReadyBody", { version }) : t("alerts.updateReadyUnnamedBody") };
    }
    case "update.installed": {
      const version = text((data as UpdateData).v);
      return { title: t("alerts.updateInstalled"), body: version ? t("alerts.updateInstalledBody", { version }) : t("alerts.updateInstalledUnnamedBody") };
    }
    case "ask.answered": {
      // To the child who asked, in FamilyFi Me.
      const { a, b } = data as Partial<AskAnsweredData>;
      const name = text(b);
      if (a === "no") return { title: name ? t("alerts.answeredNo", { name }) : t("alerts.answeredNoUnnamed"), body: t("alerts.answeredNoBody") };
      return { title: name ? t("alerts.answeredYes", { name }) : t("alerts.answeredYesUnnamed"), body: yesText(data, phone, words) ?? t("alerts.answeredYesBody") };
    }
    case "routine.changed":
      // To the child, in FamilyFi Me: a quiet notice on the Lock Screen, never a sound.
      return { title: t("alerts.routineChanged"), body: routineChangeText(data as Partial<RoutineChangedData>, phone, words) ?? t("alerts.routineChangedBody") };
    case "sync.down":
      return { title: t("alerts.gatewayDown"), body: t("alerts.gatewayDownBody") };
    case "sync.up":
      return { title: t("alerts.gatewayBack"), body: t("alerts.gatewayBackBody") };
    default:
      return null;
  }
}

/** The most calendar days ahead a lift's end is named by its weekday: past that, "Monday" could be either. */
const WEEKDAY_DAYS = 6;

/**
 * When a lift ends, on the phone's clock, as a complete phrase for a sentence: "until 9:30 PM",
 * "until tomorrow at 7:00 AM", "until Monday at 5:00 PM"; null for one already past, or a week or
 * more away.
 */
function untilText(until: Date, phone: AlertPhone, words: Words): string | null {
  if (Number.isNaN(until.getTime()) || until.getTime() <= phone.now.getTime()) return null;
  const day = (date: Date) => {
    const parts = zonedParts(date, phone.timeZone);
    return Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000;
  };
  const ahead = day(until) - day(phone.now);
  if (ahead > WEEKDAY_DAYS) return null;
  const time = formatClock(until, phone.timeZone, words);
  if (ahead === 0) return words.t("alerts.untilToday", { time });
  if (ahead === 1) return words.t("alerts.untilTomorrow", { time });
  return words.t("alerts.untilWeekday", { day: weekdayName(zonedParts(until, phone.timeZone).weekday, "long", words), time });
}

/**
 * What a yes gave the child: "Bedtime is off until 9:30 PM.", "Bedtime is off on Den TV until 9:30
 * PM.", "You're unblocked until 9:30 PM."; on a phone that blocks the child's apps itself, what frees
 * them, "Open FamilyFi Me to use your apps until 9:30 PM.". With no end, the same without a time
 * ("Bedtime is off for now."). Null when the push doesn't say (an older server), or its end is past,
 * a week or more away, or read without a clock, and the alert says less.
 */
function yesText(data: Record<string, unknown>, phone: AlertPhone | null, words: Words): string | null {
  const { t } = words;
  const { r, t: on, u } = data as Partial<AskAnsweredData>;
  if (u !== null && typeof u !== "number") return null;
  const until = u !== null && phone ? untilText(new Date(u * 1000), phone, words) : null;
  // An end this can't say. Null for `u` is a yes with no end.
  if (u !== null && until === null) return null;
  const rule = text(r);
  const thing = text(on);
  if (phone?.blocksApps && !thing) return until ? t("alerts.answeredApps", { until }) : t("alerts.answeredAppsNoEnd");
  if (rule && thing) return until ? t("alerts.answeredOffOn", { rule, thing, until }) : t("alerts.answeredOffOnNoEnd", { rule, thing });
  if (rule) return until ? t("alerts.answeredOff", { rule, until }) : t("alerts.answeredOffNoEnd", { rule });
  if (thing) return until ? t("alerts.answeredThingUnblocked", { thing, until }) : t("alerts.answeredThingUnblockedNoEnd", { thing });
  return until ? t("alerts.answeredUnblocked", { until }) : t("alerts.answeredUnblockedNoEnd");
}

/** Whether two overrides are the same: a push carries every override, so one the phone held comes again. */
function sameOverride(a: RoutineOverride, b: RoutineOverride): boolean {
  if (a.kind === "lift" && b.kind === "lift") return a.ruleId === b.ruleId && a.until === b.until;
  if (a.kind === "pause" && b.kind === "pause") return a.from === b.from && a.until === b.until;
  return false;
}

/** Whether an override has ended by `now`: one the phone held that ended is no change. */
function ended(override: RoutineOverride, now: Date): boolean {
  if (override.until === null) return false;
  const until = new Date(override.until).getTime();
  return !Number.isNaN(until) && until <= now.getTime();
}

/**
 * "Homework is paused until 5:00 PM.": a change the phone can tell for sure from what it held before
 * this push (`phone.previous`), one rule newly paused (or its pause moved to a new end) until later today on the phone's clock and
 * nothing else among the overrides changed, named in the push's routines; "… until tomorrow at
 * 7:00 AM." or "… until Monday at 5:00 PM." for an end within the week. A push carries every
 * override, so one the phone already held is no news. Null otherwise (nothing held to compare with,
 * no new override or several, another override gone before its end, a pause, no end, an end a week
 * or more away, routines left out, or no clock), and the alert says less.
 */
function routineChangeText(data: Partial<RoutineChangedData>, phone: AlertPhone | null, words: Words): string | null {
  const { overrides, routines } = data;
  if (!phone || !Array.isArray(phone.previous) || !Array.isArray(overrides) || !Array.isArray(routines)) return null;
  const previous = phone.previous;
  const added = overrides.filter((override) => !previous.some((held) => sameOverride(held, override)));
  if (added.length !== 1) return null;
  const [lift] = added;
  if (lift?.kind !== "lift" || typeof lift.until !== "string") return null;
  // Something else stopped early (a pause lifted, a rule back on): more than one change.
  const gone = previous.filter((held) => !overrides.some((override) => sameOverride(held, override)) && !ended(held, phone.now));
  if (gone.some((held) => held.kind !== "lift" || held.ruleId !== lift.ruleId)) return null;
  const rule = text(routines.find((routine) => routine?.ruleId === lift.ruleId)?.name);
  const until = untilText(new Date(lift.until), phone, words);
  return rule && until ? words.t("alerts.routineChangedPaused", { rule, until }) : null;
}

/**
 * The button an alert of a kind carries beside a tap, by kind. Each opens the app where the tap does,
 * so nothing changes the household from outside the app: Assign opens Unassigned.
 */
export function alertActions({ t }: Words): Partial<Record<string, string>> {
  return { "device.new": t("alerts.actionAssign") };
}

/** The name of each kind on an Alerts screen or card, where a parent, or a child in FamilyFi Me, turns it on or off. */
export function alertKindLabels({ t }: Words): Record<string, string> {
  return {
    "device.new": t("alerts.kindNewDevices"),
    "sync.down": t("alerts.kindGatewayDown"),
    "sync.up": t("alerts.kindGatewayBack"),
    "ask.new": t("alerts.kindAsks"),
    "me.protection": t("alerts.kindScreenTimeOff"),
    "me.quiet": t("alerts.kindPhoneQuiet"),
    "me.routine": t("alerts.kindRuleNotStarted"),
    "gateway.changed": t("alerts.kindRulesChanged"),
    "checkup.problem": t("alerts.kindCheckup"),
    "update.ready": t("alerts.kindUpdateReady"),
    "update.installed": t("alerts.kindUpdateInstalled"),
    "ask.answered": t("alerts.kindAnswered"),
    "routine.changed": t("alerts.kindRoutineChanged"),
  };
}

/** The Alerts card in Settings. */
export function alertsCardCopy({ t }: Words) {
  return {
    title: t("alerts.settingsTitle"),
    switchLabel: t("alerts.settingsSwitch"),
    description: t("alerts.settingsDescription"),
    disclosureTitle: t("alerts.settingsDisclosure"),
    disclosure: [t("alerts.settingsDisclosureRelay"), t("alerts.settingsDisclosureLocked"), t("alerts.settingsDisclosureApple")],
    /** Each paired app's own choice, as its tag on Pair Device. */
    accessOn: t("alerts.accessOn"),
    accessOff: t("alerts.accessOff"),
  } as const;
}

/** The sound switches: the FamilyFi app's Alerts screen, and FamilyFi Me's (`device` is FamilyFi Me's `THIS_DEVICE`: "this iPhone", "this iPad" or "this phone"). */
export function alertSoundCopy({ t }: Words) {
  return {
    section: t("alerts.sound"),
    askSwitch: t("alerts.soundAsks"),
    askNote: t("alerts.soundAsksNote"),
    meTitle: t("alerts.meTitle"),
    meIntro: (device: string) => t("alerts.meIntro", { device }),
    meSwitch: (device: string) => t("alerts.meSwitch", { device }),
    answerSwitch: t("alerts.soundAnswers"),
    answerNote: t("alerts.soundAnswersNote"),
    on: t("alerts.on"),
    off: t("alerts.off"),
    /**
     * Android's notification settings list each channel an alert with a sound posts to (familyfi-alerts'
     * AlertMessagingService, which restates these): asks in the FamilyFi app, answers in FamilyFi Me.
     */
    androidChannels: {
      asks: { name: t("alerts.channelAsks"), description: t("alerts.channelAsksNote") },
      "asks-quiet": { name: t("alerts.channelAsksQuiet"), description: t("alerts.channelAsksQuietNote") },
      "answers-yes": { name: t("alerts.channelYes"), description: t("alerts.channelYesNote") },
      "answers-no": { name: t("alerts.channelNo"), description: t("alerts.channelNoNote") },
      "answers-quiet": { name: t("alerts.channelAnswersQuiet"), description: t("alerts.channelAnswersQuietNote") },
    },
  };
}
