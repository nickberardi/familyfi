import { ENGLISH, type Words } from "@/i18n/words";
import { minutesText } from "@/lib/lengths";

/** The waits the asks card offers for an unanswered ask, in minutes (the server takes 5 to 1440). */
export const ASK_TIMEOUT_CHOICES = [5, 15, 30, 60, 120, 240, 1440] as const;
/** The waits the asks card offers after Not now, in minutes (the server takes 0 to 1440). */
export const ASK_WAIT_CHOICES = [0, 15, 30, 60, 120] as const;
/** How long before a block the heads-up comes, in minutes (the server takes 0, off, to 30). */
export const ASK_AHEAD_CHOICES = [0, 2, 5, 10, 15] as const;

/**
 * A wait as Settings lists it: "Right away", "For 15 minutes", "For an hour", "For a day". A value
 * set elsewhere that is not a choice is listed too, so the menu shows what is set.
 */
export function askWaitLabel(minutes: number, kind: "timeout" | "wait" | "ahead", words: Words = ENGLISH): string {
  const { t } = words;
  // The heads-up: "Off", "5 minutes before".
  if (kind === "ahead") return minutes === 0 ? t("waits.off") : t("waits.before", { length: minutesText(minutes, words) });
  if (minutes === 0) return kind === "wait" ? t("waits.rightAway") : t("waits.never");
  // The wait reads with its label: "After Not now, they can ask again after 30 minutes".
  if (minutes === 1440) return t(kind === "wait" ? "waits.afterDay" : "waits.forDay");
  if (minutes === 60) return t(kind === "wait" ? "waits.afterHour" : "waits.forHour");
  return t(kind === "wait" ? "waits.after" : "waits.for", { length: minutesText(minutes, words) });
}

/** Settings' choices for one of the waits, with the value set now among them. */
export function askWaitChoices(kind: "timeout" | "wait" | "ahead", current: number | undefined, words: Words = ENGLISH): { value: number; label: string }[] {
  const values: number[] = [...(kind === "timeout" ? ASK_TIMEOUT_CHOICES : kind === "ahead" ? ASK_AHEAD_CHOICES : ASK_WAIT_CHOICES)];
  if (current !== undefined && !values.includes(current)) values.push(current);
  return values.sort((a, b) => a - b).map((value) => ({ value, label: askWaitLabel(value, kind, words) }));
}
