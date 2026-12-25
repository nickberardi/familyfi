import { ENGLISH, type Words } from "@/i18n/words";

/*
 * Lengths of time, in the words given (English when none are). `words` may also be a number so
 * either function can be passed straight to `map`, which hands over the index; that reads as English.
 */

function split(minutes: number): { hours: number; rest: number } {
  return { hours: Math.floor(minutes / 60), rest: minutes % 60 };
}

/** "30 minutes", "1 hour", "1 hour 30 minutes". */
export function minutesText(minutes: number, words: Words | number = ENGLISH): string {
  const { t } = typeof words === "number" ? ENGLISH : words;
  const { hours, rest } = split(minutes);
  const h = hours ? t("lengths.hours", { count: hours }) : "";
  const m = rest ? t("lengths.minutes", { count: rest }) : "";
  return h && m ? t("lengths.hoursAndMinutes", { hours: h, minutes: m }) : h || m;
}

/** "15 more minutes", "1 more hour", "2 more hours", "1 hour 30 minutes more". */
export function lengthText(minutes: number, words: Words | number = ENGLISH): string {
  const { t } = typeof words === "number" ? ENGLISH : words;
  const { hours, rest } = split(minutes);
  if (!hours) return t("lengths.moreMinutes", { count: rest });
  if (!rest) return t("lengths.moreHours", { count: hours });
  return t("lengths.moreHoursAndMinutes", { hours: t("lengths.hours", { count: hours }), minutes: t("lengths.minutes", { count: rest }) });
}
