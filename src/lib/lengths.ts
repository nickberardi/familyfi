import { ENGLISH, type Words } from "@/i18n/words";

function split(minutes: number): { hours: number; rest: number } {
  return { hours: Math.floor(minutes / 60), rest: minutes % 60 };
}

/** "30 minutes", "1 hour", "1 hour 30 minutes". */
export function minutesText(minutes: number, words: Words = ENGLISH): string {
  const { t } = words;
  const { hours, rest } = split(minutes);
  const h = hours ? t("lengths.hours", { count: hours }) : "";
  const m = rest ? t("lengths.minutes", { count: rest }) : "";
  return h && m ? t("lengths.hoursAndMinutes", { hours: h, minutes: m }) : h || m;
}

/** "15 more minutes", "1 more hour", "2 more hours", "1 hour 30 minutes more". */
export function lengthText(minutes: number, words: Words = ENGLISH): string {
  const { t } = words;
  const { hours, rest } = split(minutes);
  if (!hours) return t("lengths.moreMinutes", { count: rest });
  if (!rest) return t("lengths.moreHours", { count: hours });
  return t("lengths.moreHoursAndMinutes", { hours: t("lengths.hours", { count: hours }), minutes: t("lengths.minutes", { count: rest }) });
}
