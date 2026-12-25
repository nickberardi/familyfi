import type { AskAnsweredData, AskData, CheckupProblemData, GatewayChangedData, MePhoneData, MeRoutineData, NewDeviceData, RoutineChangedData, UpdateData } from "./alert-kinds";
import { WEEKDAY_NAMES, formatClock, zonedParts } from "./clock";
import type { RoutineOverride } from "./routine-pattern";

/**
 * The words of phone alerts and of the Alerts card. A push carries only codes (src/lib/alert-kinds.ts);
 * the phone writes the sentence from them, so the apps restate `alertText` in Swift and Kotlin and
 * familyfi-mobile checks the copies against this file. Plain words for parents (Unassigned, never
 * quarantined), and for children and teens in FamilyFi Me's kinds, `ask.answered` and `routine.changed`.
 */

export type AlertText = { title: string; body: string };

/** The line iOS shows when it cannot decrypt an alert (the relay sends only the code `A0` for it). */
export const ALERT_FALLBACK_TEXT = "Something in FamilyFi needs your attention.";

/** FamilyFi Me's line for the same: a child has nothing to look after. */
export const ME_ALERT_FALLBACK_TEXT = "There's news in FamilyFi Me.";

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** "30 minutes", "1 hour", "1 hour 30 minutes". */
export function minutesText(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const h = hours ? `${hours} ${hours === 1 ? "hour" : "hours"}` : "";
  const m = rest ? `${rest} ${rest === 1 ? "minute" : "minutes"}` : "";
  return [h, m].filter(Boolean).join(" ");
}

/** "15 more minutes", "1 more hour", "2 more hours", "1 hour 30 minutes more". */
export function lengthText(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const restWord = rest === 1 ? "minute" : "minutes";
  if (!hours) return `${rest} more ${restWord}`;
  if (!rest) return hours === 1 ? "1 more hour" : `${hours} more hours`;
  return `${hours} ${hours === 1 ? "hour" : "hours"} ${rest} ${restWord} more`;
}

/** What a yes does to the rule asked about, all of it and not one app: "Yes lifts all of Bedtime for Emma", "… on Den TV". */
export function yesLifts(rule: string | null, them: string, thing: string | null): string {
  return `Yes lifts ${rule ? `all of ${rule}` : "the rule"} ${thing ? `on ${thing}` : `for ${them}`}`;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 1;
}

/**
 * What the phone knows beside an alert: its own time zone and now, the overrides it held before this
 * push, and whether it blocks the child's apps itself (Screen Time on an iPhone or iPad), which it
 * stops doing only once FamilyFi Me is opened.
 */
export type AlertPhone = { timeZone: string; now: Date; previous?: RoutineOverride[]; blocksApps?: boolean };

/**
 * What a phone shows for an alert of `kind` with data `data`, or null for a kind it does not know
 * (which the server never sends it). `phone` is what the phone knows besides the push:
 * `ask.new` counts from its now, `ask.answered` says a yes's end on its clock, and `routine.changed`
 * says which rule was newly paused, or paused to a new end, and until when. The last two say less without it.
 */
export function alertText(kind: string, data: Record<string, unknown>, phone?: AlertPhone): AlertText | null {
  switch (kind) {
    case "device.new": {
      const { n, h } = data as Partial<NewDeviceData>;
      const many = count(n);
      if (many > 1) return { title: "New devices", body: `${many} new devices are waiting in Unassigned.` };
      const name = typeof h === "string" && h.trim() ? h.trim() : null;
      return { title: "New device", body: name ? `${name} is waiting in Unassigned.` : "A new device is waiting in Unassigned." };
    }
    case "ask.new": {
      const { n, t, a, r, m, w, e } = data as Partial<AskData>;
      const who = text(n) ?? "Your child";
      // Inside a sentence.
      const them = text(n) ?? "your child";
      // On a shared Thing: what the child asked to use. When only the child's own device is blocked: that device.
      const thing = text(t);
      const minutes = typeof m === "number" && Number.isInteger(m) && m > 0 ? m : null;
      const now = (phone?.now ?? new Date()).getTime();
      // When the length asked would end, from the window's start for one still to come. A yes gives less
      // once the block ends sooner, so the alert then leaves what it gives to the app.
      const back = minutes ? Math.max(typeof w === "number" ? w * 1000 : now, now) + minutes * 60_000 : null;
      const end = typeof e === "number" ? e * 1000 : null;
      const answer = "Open FamilyFi to answer.";
      if (a === "pause") {
        const title = thing ? `${who} asked to unblock ${thing}` : `${who} asked to be unblocked`;
        if (!minutes) return { title, body: answer };
        const length = minutesText(minutes);
        return { title: `${title} for ${length}`, body: end === null || back! < end ? `Yes unblocks ${thing ?? them} for ${length}.` : answer };
      }
      const rule = text(r);
      return {
        title: `${who} asked for ${minutes ? lengthText(minutes) : "more time"}${thing ? ` on ${thing}` : ""}`,
        body: minutes && rule && (end === null || back! <= end) ? `${yesLifts(rule, them, thing)} for ${minutesText(minutes)}.` : answer,
      };
    }
    case "me.protection": {
      const { p } = data as Partial<MePhoneData>;
      const phone = text(p) ?? "a FamilyFi Me phone";
      return { title: `Screen Time is off on ${phone}`, body: "Allow FamilyFi Me in Screen Time on that phone so it can block apps." };
    }
    case "me.quiet": {
      const { p } = data as Partial<MePhoneData>;
      const phone = text(p) ?? "A FamilyFi Me phone";
      return { title: `${phone} isn't checking in`, body: "It hasn't reached FamilyFi for a day. It may be off or offline." };
    }
    case "me.routine": {
      // `r` names the first rule refused (older servers leave it out); the child's Screen Time card lists them all.
      const { p, n, r } = data as Partial<MeRoutineData>;
      const phone = text(p) ?? "a FamilyFi Me phone";
      const child = text(n);
      const rule = text(r);
      const open = child ? `Open ${child}’s page to see why.` : "Open FamilyFi to see why.";
      return { title: `A rule didn’t start on ${phone}`, body: rule ? `Screen Time didn’t start ${rule}. ${open}` : open };
    }
    case "gateway.changed": {
      const rule = text((data as GatewayChangedData).r);
      return {
        title: "Rule changed in UniFi",
        body: rule ? `Checkup shows what someone changed in ${rule}.` : "Checkup shows what someone changed in one of your rules.",
      };
    }
    case "checkup.problem": {
      const many = count((data as Partial<CheckupProblemData>).n);
      return many > 1
        ? { title: `Checkup found ${many} problems`, body: "Open Checkup to fix them." }
        : { title: "Checkup found a problem", body: "Open Checkup to fix it." };
    }
    case "update.ready": {
      const version = text((data as UpdateData).v);
      return { title: "FamilyFi update ready", body: version ? `FamilyFi ${version} is ready to install.` : "A FamilyFi update is ready to install." };
    }
    case "update.installed": {
      const version = text((data as UpdateData).v);
      return { title: "FamilyFi updated", body: version ? `FamilyFi is now on ${version}.` : "FamilyFi installed its update." };
    }
    case "ask.answered": {
      // To the child who asked, in FamilyFi Me.
      const { a, b } = data as Partial<AskAnsweredData>;
      const by = text(b);
      if (a === "no") return { title: by ? `${by} said not this time` : "Not this time", body: "Open FamilyFi Me to see when you can ask again." };
      return { title: by ? `${by} said yes` : "You got a yes", body: yesText(data, phone) ?? "Open FamilyFi Me to see how long." };
    }
    case "routine.changed":
      // To the child, in FamilyFi Me: a quiet notice on the Lock Screen, never a sound.
      return { title: "Your routine changed", body: routineChangeText(data as Partial<RoutineChangedData>, phone) ?? "Open FamilyFi Me to see what changed." };
    case "sync.down":
      return { title: "Can't reach your gateway", body: "Your rules may not apply until FamilyFi reaches it again." };
    case "sync.up":
      return { title: "Gateway reached", body: "FamilyFi can reach your gateway again." };
    default:
      return null;
  }
}

/** The most calendar days ahead a lift's end is named by its weekday: past that, "Monday" could be either. */
const WEEKDAY_DAYS = 6;

/**
 * When a lift ends, on the phone's clock: "until 9:30 PM", "until tomorrow at 7:00 AM", "until Monday
 * at 5:00 PM"; null for one already past, or a week or more away.
 */
function untilText(until: Date, phone: AlertPhone): string | null {
  if (Number.isNaN(until.getTime()) || until.getTime() <= phone.now.getTime()) return null;
  const day = (date: Date) => {
    const parts = zonedParts(date, phone.timeZone);
    return Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000;
  };
  const ahead = day(until) - day(phone.now);
  if (ahead > WEEKDAY_DAYS) return null;
  const time = formatClock(until, phone.timeZone);
  if (ahead === 0) return `until ${time}`;
  return `until ${ahead === 1 ? "tomorrow" : WEEKDAY_NAMES[zonedParts(until, phone.timeZone).weekday]} at ${time}`;
}

/**
 * What a yes gave the child: "Bedtime is off until 9:30 PM.", "Bedtime is off on Den TV until 9:30
 * PM.", "You're unblocked until 9:30 PM."; on a phone that blocks the child's apps itself, what frees
 * them, "Open FamilyFi Me to use your apps until 9:30 PM.". With no end, the same without a time
 * ("Bedtime is off for now."). Null when the push doesn't say (an older server), or its end is past,
 * a week or more away, or read without a clock, and the alert says less.
 */
function yesText(data: Record<string, unknown>, phone: AlertPhone | undefined): string | null {
  const { r, t, u } = data as Partial<AskAnsweredData>;
  if (u !== null && typeof u !== "number") return null;
  const until = u === null ? "" : phone ? untilText(new Date(u * 1000), phone) : null;
  if (until === null) return null;
  const when = until && ` ${until}`;
  const rule = text(r);
  const thing = text(t);
  if (phone?.blocksApps && !thing) return `Open FamilyFi Me to use your apps${when}.`;
  if (rule) return `${rule} is off${thing ? ` on ${thing}` : ""}${when || " for now"}.`;
  return `${thing ? `${thing} is` : "You're"} unblocked${when}.`;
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
function routineChangeText(data: Partial<RoutineChangedData>, phone: AlertPhone | undefined): string | null {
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
  const name = text(routines.find((routine) => routine?.ruleId === lift.ruleId)?.name);
  const until = untilText(new Date(lift.until), phone);
  return name && until ? `${name} is paused ${until}.` : null;
}

/**
 * The button an alert of a kind carries beside a tap, by kind. Each opens the app where the tap does,
 * so nothing changes the household from outside the app: Assign opens Unassigned.
 */
export const ALERT_ACTIONS: Partial<Record<string, string>> = {
  "device.new": "Assign",
};

/** The name of each kind on an Alerts screen or card, where a parent, or a child in FamilyFi Me, turns it on or off. */
export const ALERT_KIND_LABELS: Record<string, string> = {
  "device.new": "New devices",
  "sync.down": "Can't reach your gateway",
  "sync.up": "Gateway back",
  "ask.new": "Asks for more time",
  "me.protection": "Screen Time off on a FamilyFi Me phone",
  "me.quiet": "FamilyFi Me phone not checking in",
  "me.routine": "A rule didn’t start on a FamilyFi Me phone",
  "gateway.changed": "Rules changed in UniFi",
  "checkup.problem": "Checkup problems",
  "update.ready": "FamilyFi update ready",
  "update.installed": "FamilyFi update installed",
  "ask.answered": "When a parent answers",
  "routine.changed": "When your routine changes",
};

/** The Alerts card in Settings. */
export const ALERTS_CARD_COPY = {
  title: "Alerts",
  switchLabel: "Send alerts to the FamilyFi app",
  description:
    "Tells the FamilyFi app on your devices about asks for more time, FamilyFi Me phones, new devices in Unassigned, your gateway, Checkup and FamilyFi updates.",
  disclosureTitle: "What leaves your home",
  disclosure: [
    "Alerts go through FamilyFi's push relay, which hands them to Apple or Google.",
    "Each alert is locked with a key that only that device and your FamilyFi hold. The relay sees an address for the device, whether it is an Apple or Android device, the locked alert, a random number for your FamilyFi and the time. It can't read the alert, and it keeps nothing.",
    "Apple or Google see that a device got an alert and when, not what it says or what kind it is.",
  ],
  /** Each paired app's own choice, as its tag on Pair Device. */
  accessOn: "Alerts on",
  accessOff: "Alerts off",
} as const;

/** The sound switches: the FamilyFi app's Alerts screen, and FamilyFi Me's (`device` is FamilyFi Me's `THIS_DEVICE`: "this iPhone", "this iPad" or "this phone"). */
export const ALERT_SOUND_COPY = {
  section: "Sound",
  askSwitch: "Play a sound for asks",
  askNote: "A short sound plays when your child asks for more time. On silent, the alert still shows, without the sound.",
  meTitle: "Alerts",
  meIntro: (device: string) => `Get an alert on ${device} when a parent answers your ask.`,
  meSwitch: (device: string) => `Alerts on ${device}`,
  answerSwitch: "Play a sound for answers",
  answerNote: "A happy sound for a yes, and a soft one for a no. On silent, the alert still shows, without the sound.",
  on: "On",
  off: "Off",
  /**
   * Android's notification settings list each channel an alert with a sound posts to (familyfi-alerts'
   * AlertMessagingService, which restates these): asks in the FamilyFi app, answers in FamilyFi Me.
   */
  androidChannels: {
    asks: { name: "Asks for more time", description: "When your child asks for more time, with a short sound." },
    "asks-quiet": { name: "Asks for more time, no sound", description: "While “Play a sound for asks” is off in FamilyFi." },
    "answers-yes": { name: "When a parent says yes", description: "With a happy sound." },
    "answers-no": { name: "When a parent says not this time", description: "With a soft sound." },
    "answers-quiet": { name: "When a parent answers, no sound", description: "While “Play a sound for answers” is off in FamilyFi Me." },
  },
};
