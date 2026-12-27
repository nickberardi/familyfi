/**
 * A key and its values to text, in one language.
 *
 * No language's text is imported here, so the browser's code carries none: the page is sent the text
 * it needs (`areas.ts`). `tables.ts` loads every language on the server; `english.ts` holds English alone.
 */
import { createInstance } from "i18next";
import type { EntryValues } from "./values";

/** Text by area, then key. */
export type Table = Record<string, Record<string, string>>;

/** An entry by area and key. A count's forms (`hours_one`, `hours_other`) are one key, `hours`. */
export type WordKey = keyof EntryValues;
/** A file of `en`: `groups`. */
export type Area = WordKey extends `${infer Name}.${string}` ? Name : never;
/** An entry that takes no values: the kind to keep in a list or pass to a function. */
export type PlainKey = { [Key in WordKey]: keyof EntryValues[Key] extends never ? Key : never }[WordKey];
/** What `t` takes after the key. For a key that may be one of several, the values all of them need. */
type ValuesOf<Key extends WordKey> = [Key] extends [PlainKey]
  ? []
  : [values: (Key extends WordKey ? (values: EntryValues[Key]) => void : never) extends (values: infer All) => void ? All : never];

export type Words = {
  locale: string;
  /** "8 PM" when true, "20:00" when not. */
  hour12: boolean;
  /** Throws for a missing key or value, except in production, which shows the key or the `{{name}}`. */
  t: <Key extends WordKey>(key: Key, ...values: ValuesOf<Key>) => string;
};

/**
 * One o'clock takes another article than the other hours in Spanish ("a la 1 PM", "a las 2 PM") and
 * Italian ("all’1 PM", "alle 2 PM"), and an entry can't know the hour it is given. So entries are
 * written for the other hours, and the text is put right once its time is in it. FFWords.swift and
 * FFWords.kt do the same for the apps' native text.
 */
const ONE_OCLOCK: Record<string, [pattern: RegExp, article: string]> = {
  es: [/\blas (?=0?1(:[0-5][0-9]| [AP]M))/g, "la "],
  it: [/\b(al|dal|del)?le (?=1(:[0-5][0-9])? [AP]M)/g, "$1l’"],
};

/**
 * English writes "Games’ devices" for a name that ends in s, and an entry says `{{name}}’s` for every
 * name. A value that ends in s goes in with a mark after it, which takes the entry's own s away, so a
 * device a family called "James’s iPhone" keeps its name. FFWords.swift and FFWords.kt do the same.
 */
const ENDS_IN_S = "\uE002";
const markEndingInS = (values: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, typeof value === "string" && /s$/i.test(value) ? value + ENDS_IN_S : value]));
const ownerEndingInS = (text: string): string => text.replace(/\uE002(?:(['’])s\b)?/g, "$1");

export function createWords(locale: string, table: Table, hour12 = true): Words {
  // "" and "*" name no language (a request that states none or takes any), so they are read as English.
  if (locale === "" || locale === "*") return createWords("en", table, hour12);
  const strict = process.env.NODE_ENV !== "production";
  // Its own instance, never i18next's global one: the server draws pages in several languages at once.
  const instance = createInstance();
  void instance.init({
    lng: locale,
    fallbackLng: false,
    initAsync: false,
    // What is shown is text, not HTML.
    interpolation: { escapeValue: false },
  });
  // Under i18next's own spelling of the tag (`de-at` is `de-AT`, `en-GB-oed` is `en-GB-oxendict`),
  // which is where it looks.
  instance.addResourceBundle(instance.languages[0]!, "translation", table);
  const oneOClock = ONE_OCLOCK[instance.languages[0]!.split("-")[0]!];
  const english = instance.languages[0]!.split("-")[0] === "en";
  // What it is called with is checked by its type in `Words`.
  const t = (key: string, values?: Record<string, unknown>): string => {
    if (english && values) return ownerEndingInS(filled(key, markEndingInS(values)));
    const text = filled(key, values);
    return oneOClock && values ? text.replace(...oneOClock) : text;
  };
  const filled = (key: string, values?: Record<string, unknown>): string => {
    if (!strict) return instance.t(key, { ...values });
    if (!instance.exists(key, { ...values })) throw new Error(`${key} has no ${locale} text, or was given no count`);
    const missingInterpolationHandler = (_text: string, match: RegExpExecArray) => {
      throw new Error(`${key} was given no ${match[0]}`);
    };
    return instance.t(key, { ...values, missingInterpolationHandler });
  };
  return { locale, hour12, t: t as Words["t"] };
}
