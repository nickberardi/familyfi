import type { Words } from "@/i18n/words";
import { askedForMoreOn, askedToUnblock, yesUnblocks } from "@/lib/alert-copy";
import type { AskData } from "@/lib/alert-kinds";
import { formatShortClock } from "@/lib/clock";
import { knownName } from "@/lib/known-names";
import { lengthText, minutesText } from "@/lib/lengths";

/**
 * A child's ask, held open on a parent's iPhone (familyfi-mobile's ask alert, docs/design.md "A
 * child's ask, to a parent and back"): a navy card with the block's sign and line, who asked and for
 * how long, what a yes gives, and the button that gives it. Written from the alert's own codes
 * (`AskData`) on the phone, like every alert's words, so the push carries no sentence; the app
 * restates it in Swift (`AskCard.swift`), checked against `tests/fixtures/ask-card-vectors.json`.
 * Times are the phone's wall clock, as iOS shows an alert's own time.
 */
export type AskCard = {
  /** The block's sign: the pause, or the window's (the moon for Bedtime, the book for Homework time, else the clock). */
  sign: "pause" | "moon" | "book" | "clock";
  /** "Bedtime starts at 9 PM", "Bedtime" once on, "Emma is blocked", "TV is blocked". */
  line: string;
  /** "Emma asked for", "Emma asked to be unblocked", "Cassie asked to unblock TV". */
  title: string;
  /** What was asked, in the paused ink under the title: "30 more minutes", "for 2 hours"; null with no length. */
  asked: string | null;
  /** What a yes gives: "Yes lifts all of Bedtime for Emma until 9:30 PM.", or where to answer without a length. */
  body: string;
  /** The yes for the length asked, the alert's first button: "Allow 30 minutes"; null with no length, when only the app answers. */
  allow: string | null;
};

/** The sign of a window that has its own, by the name it was saved with; null is the clock. FamilyFi Me draws the same signs. */
export function windowSign(name: string): "moon" | "book" | null {
  const known = knownName(name);
  return known === "bedtime" ? "moon" : known === "homeworkTime" ? "book" : null;
}

export function askCardCopy({ t }: Words) {
  return {
    /** The alert's other two buttons: the answer sheet in the app, and Not now. */
    another: t("alerts.cardAnother"),
    notNow: t("alerts.cardNotNow"),
    /** Beside Not now with no length to allow: the app's answer sheet. */
    answer: t("alerts.cardAnswer"),
    /** What a phone says when a yes or Not now from the alert did not go through. */
    failed: { title: t("alerts.cardFailed"), body: t("alerts.openToAnswer") },
  } as const;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** What a yes does to the rule asked about, all of it and not one app: "Yes lifts all of Bedtime for Emma until 9:30 PM.", "… on Den TV until 9:30 PM." */
function yesLiftsUntil(rule: string | null, name: string | null, thing: string | null, time: string, { t }: Words): string {
  if (!rule) {
    if (thing) return t("alerts.cardYesLiftsRule", { thing, time });
    return name ? t("alerts.cardYesLiftsRuleFor", { name, time }) : t("alerts.cardYesLiftsRuleForUnnamed", { time });
  }
  if (thing) return t("alerts.cardYesLifts", { rule, thing, time });
  return name ? t("alerts.cardYesLiftsFor", { rule, name, time }) : t("alerts.cardYesLiftsForUnnamed", { rule, time });
}

export function askCard(data: Partial<AskData>, timeZone: string, now: Date, words: Words): AskCard {
  const { t } = words;
  const name = text(data.n);
  const thing = text(data.t);
  const minutes = typeof data.m === "number" && Number.isInteger(data.m) && data.m > 0 ? data.m : null;
  const length = minutes ? minutesText(minutes, words) : null;
  const allow = length ? t("alerts.cardAllow", { length }) : null;
  const end = typeof data.e === "number" && Number.isFinite(data.e) ? data.e * 1000 : null;
  if (data.a === "pause") {
    // A pause that ends before the length runs out is only ended, which the sheet offers as Unblock: the app answers.
    const fits = length !== null && (end === null || now.getTime() + minutes! * 60_000 < end);
    return {
      sign: "pause",
      line: thing ? t("alerts.cardBlocked", { thing }) : name ? t("alerts.cardPausedNamed", { name }) : t("alerts.cardPaused"),
      title: askedToUnblock(name, thing, null, words),
      asked: length ? t("alerts.cardAskedLength", { length }) : null,
      body: fits ? yesUnblocks(name, thing, length, words) : t("alerts.openToAnswer"),
      allow: fits ? allow : null,
    };
  }
  const rule = text(data.r);
  const from = typeof data.w === "number" && Number.isFinite(data.w) ? new Date(data.w * 1000) : null;
  const window = () => {
    if (!rule || !from) return rule ?? t("alerts.cardMoreTime");
    const time = formatShortClock(from, timeZone, words);
    return from.getTime() > now.getTime() ? t("alerts.cardStarts", { rule, time }) : t("alerts.cardStarted", { rule, time });
  };
  // A yes for the length asked counts from the window's start, or from now once it is on, as the
  // answer counts it (askableWindows). The server sends the start only for a window still to come, and
  // with neither start nor end (an older server) the card can't tell.
  const base = from ? Math.max(from.getTime(), now.getTime()) : end !== null ? now.getTime() : null;
  const back = minutes && base !== null ? base + minutes * 60_000 : null;
  // Past the window's end the sheet offers Until it ends instead, as the server caps it: the app answers.
  const until = back !== null && (end === null || back <= end) ? formatShortClock(new Date(back), timeZone, words) : null;
  return {
    sign: (rule && windowSign(rule)) || "clock",
    line: window(),
    // The card draws the length asked on the line under this one.
    title: thing ? askedForMoreOn(name, thing, words) : name ? t("alerts.cardAskedFor", { name }) : t("alerts.cardAskedForUnnamed"),
    asked: minutes ? lengthText(minutes, words) : thing ? null : t("alerts.cardAskedMoreTime"),
    body: until ? yesLiftsUntil(rule, name, thing, until, words) : t("alerts.openToAnswer"),
    allow: until ? allow : null,
  };
}
