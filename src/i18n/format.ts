/** Weekdays, dates, lists and sorting in the language shown. Clock times are in `@/lib/clock`. */
import type { Words } from "./words";

const ENGLISH_TAG = /^en(-|$)/i;

/**
 * The language dates and sorting follow. Every English is American English, as FamilyFi has always
 * written it, whatever region the browser names.
 */
export function dateLocale(words: Words): string {
  return isEnglish(words) ? "en-US" : words.locale;
}

/** Whether the text is read in English, in any region's. */
export function isEnglish(words: Words): boolean {
  return ENGLISH_TAG.test(words.locale);
}

/**
 * Whether a language's readers expect "8 PM" rather than "20:00", from its tag alone: `en` and `en-US`
 * do, `de`, `en-GB` and `en-DE` don't.
 */
export function prefersHour12(locale: string): boolean {
  return new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hour12 ?? false;
}

const weekdays = new Map<string, Intl.DateTimeFormat>();

/** "Mon" or "Monday"; 0 is Sunday. */
export function weekdayName(day: number, width: "short" | "long", words: Words): string {
  const locale = dateLocale(words);
  const key = `${locale}|${width}`;
  let format = weekdays.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, { weekday: width, timeZone: "UTC" });
    weekdays.set(key, format);
  }
  // 1 January 2023 was a Sunday.
  return format.format(new Date(Date.UTC(2023, 0, 1 + day)));
}

/**
 * "Dec 25, 2026", in the device's own time zone. In English it follows the device's own English, as
 * these dates did before other languages ("25 Dec 2026" on a British phone), and American English on
 * a device in another language, so an English sentence never holds a German month.
 */
export function dayText(iso: string, words: Words): string {
  return new Date(iso).toLocaleDateString(isEnglish(words) ? deviceEnglish() : words.locale, { month: "short", day: "numeric", year: "numeric" });
}

function deviceEnglish(): string {
  const { locale } = new Intl.DateTimeFormat().resolvedOptions();
  return ENGLISH_TAG.test(locale) ? locale : "en-US";
}

/** "A", "A and B", "A, B and C". Written here because the phones' Hermes has no `Intl.ListFormat`. */
export function listText(items: readonly string[], words: Words): string {
  if (items.length < 2) return items[0] ?? "";
  return words.t("time.listAnd", { items: items.slice(0, -1).join(", "), last: items[items.length - 1]! });
}

/** "A", "A or B", "A, B or C". */
export function listOrText(items: readonly string[], words: Words): string {
  if (items.length < 2) return items[0] ?? "";
  return words.t("time.listOr", { items: items.slice(0, -1).join(", "), last: items[items.length - 1]! });
}

/** The parts of an entry with a link in it, marked "Then [open Settings].": the words before it, in it and after it. */
export function linkParts(text: string): { before: string; link: string; after: string } {
  const [, before = text, link = "", after = ""] = /^([^[]*)\[([^\]]*)\](.*)$/s.exec(text) ?? [];
  return { before, link, after };
}

/** Sorts names as a reader of the language expects. */
export function compareNames(words: Words): (a: string, b: string) => number {
  const locale = dateLocale(words);
  return (a, b) => a.localeCompare(b, locale);
}

/**
 * Text as a search compares it, in lower case and without accents, so "osterreich" finds
 * "Österreich". Both what is typed and what is searched go through it.
 */
export function searchText(text: string, words: Words): string {
  return text.toLocaleLowerCase(dateLocale(words)).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}
