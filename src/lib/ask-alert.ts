import { ENGLISH, type Words } from "@/i18n/words";
import { minutesText } from "@/lib/alert-copy";
import type { AskData } from "@/lib/alert-kinds";
import { lengthText } from "@/lib/child-day";
import { formatShortClock } from "@/lib/clock";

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
  /** "Bedtime starts at 9 PM", "Bedtime" once on, "Emma is paused", "TV is blocked". */
  line: string;
  /** "Emma asked for", "Emma asked to be unpaused", "Cassie asked to unblock TV". */
  title: string;
  /** What was asked, in the paused ink under the title: "30 more minutes", "for 2 hours"; null with no length. */
  asked: string | null;
  /** What a yes gives: "Yes gives Emma until 9:30 PM.", or where to answer without a length. */
  body: string;
  /** The yes for the length asked, the alert's first button: "Allow 30 minutes"; null with no length, when only the app answers. */
  allow: string | null;
};

/** The saved window names that have a sign. A window keeps the name it was created with, whatever language is shown. */
const SIGN_NAMES = {
  moon: ["Bedtime"], // not shown: a saved name to compare with
  book: ["Homework time"], // not shown: a saved name to compare with
} as const satisfies Record<string, readonly string[]>;

/** The sign of a window that has its own, by name; null is the clock. FamilyFi Me draws the same signs. */
export function windowSign(name: string): "moon" | "book" | null {
  const is = (names: readonly string[]) => names.includes(name);
  if (is(SIGN_NAMES.moon)) return "moon";
  return is(SIGN_NAMES.book) ? "book" : null;
}

/** The alert's other two buttons: the answer sheet in the app, and Not now. */
export const ASK_CARD_ANOTHER = "Another time…";
export const ASK_CARD_NOT_NOW = "Not now";
/** The buttons with no length to allow: the app's answer sheet, and Not now. */
export const ASK_CARD_ANSWER = "Answer…";

/** What a phone says when a yes or Not now from the alert did not go through. */
export const ASK_CARD_FAILED = { title: "Couldn't answer from the alert", body: "Open FamilyFi to answer." };

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function askCard(data: Partial<AskData>, timeZone: string, now: Date, words: Words = ENGLISH): AskCard {
  const name = text(data.n);
  const who = name ?? "Your child";
  // Inside a sentence.
  const them = name ?? "your child";
  const thing = text(data.t);
  const minutes = typeof data.m === "number" && Number.isInteger(data.m) && data.m > 0 ? data.m : null;
  const allow = minutes ? `Allow ${minutesText(minutes, words)}` : null;
  const end = typeof data.e === "number" && Number.isFinite(data.e) ? data.e * 1000 : null;
  if (data.a === "pause") {
    // A pause that ends before the length runs out is only ended, which the sheet offers as Unblock: the app answers.
    const fits = minutes !== null && (end === null || now.getTime() + minutes * 60_000 < end);
    return {
      sign: "pause",
      line: thing ? `${thing} is blocked` : name ? `${name} is paused` : "Paused",
      title: thing ? `${who} asked to unblock ${thing}` : `${who} asked to be unpaused`,
      asked: minutes ? `for ${minutesText(minutes, words)}` : null,
      body: fits ? `Yes ${thing ? `unblocks ${thing}` : `unpauses ${them}`} for ${minutesText(minutes!, words)}.` : "Open FamilyFi to answer.",
      allow: fits ? allow : null,
    };
  }
  const rule = text(data.r);
  const from = typeof data.w === "number" && Number.isFinite(data.w) ? new Date(data.w * 1000) : null;
  const line = rule && from ? `${rule} ${from.getTime() > now.getTime() ? "starts" : "started"} at ${formatShortClock(from, timeZone, words)}` : (rule ?? "More time");
  // A yes for the length asked counts from the window's start, or from now once it is on, as the
  // answer counts it (askableWindows). The server sends the start only for a window still to come, and
  // with neither start nor end (an older server) the card can't tell.
  const base = from ? Math.max(from.getTime(), now.getTime()) : end !== null ? now.getTime() : null;
  const back = minutes && base !== null ? base + minutes * 60_000 : null;
  // Past the window's end the sheet offers Until it ends instead, as the server caps it: the app answers.
  const until = back !== null && (end === null || back <= end) ? formatShortClock(new Date(back), timeZone, words) : null;
  return {
    sign: (rule && windowSign(rule)) || "clock",
    line,
    title: thing ? `${who} asked for more time on ${thing}` : `${who} asked for`,
    asked: minutes ? lengthText(minutes, words) : thing ? null : "more time",
    body: until ? (thing ? `Yes lifts ${rule} on ${thing} until ${until}.` : `Yes gives ${them} until ${until}.`) : "Open FamilyFi to answer.",
    allow: until ? allow : null,
  };
}
