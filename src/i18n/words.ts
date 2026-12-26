/**
 * A key and its values to text, in one language.
 *
 * English is the only language imported here, so the browser's code never carries the others;
 * `tables.ts` loads them.
 */
import { createInstance } from "i18next";
import alerts from "./en/alerts.json";
import child from "./en/child.json";
import connect from "./en/connect.json";
import countries from "./en/countries.json";
import devices from "./en/devices.json";
import groups from "./en/groups.json";
import lengths from "./en/lengths.json";
import me from "./en/me.json";
import phone from "./en/phone.json";
import rules from "./en/rules.json";
import settings from "./en/settings.json";
import setup from "./en/setup.json";
import shell from "./en/shell.json";
import siri from "./en/siri.json";
import time from "./en/time.json";
import tv from "./en/tv.json";
import waits from "./en/waits.json";
import watch from "./en/watch.json";
import type { EntryValues } from "./values";

/** Text by area, then key. */
export type Table = Record<string, Record<string, string>>;

/** An entry by area and key. A count's forms (`hours_one`, `hours_other`) are one key, `hours`. */
export type WordKey = keyof EntryValues;
type Area = WordKey extends `${infer Name}.${string}` ? Name : never;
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
  // What it is called with is checked by its type in `Words`.
  const t = (key: string, values?: Record<string, unknown>): string => {
    if (!strict) return instance.t(key, { ...values });
    if (!instance.exists(key, { ...values })) throw new Error(`${key} has no ${locale} text, or was given no count`);
    const missingInterpolationHandler = (_text: string, match: RegExpExecArray) => {
      throw new Error(`${key} was given no ${match[0]}`);
    };
    return instance.t(key, { ...values, missingInterpolationHandler });
  };
  return { locale, hour12, t: t as Words["t"] };
}

export const ENGLISH: Words = createWords("en", { alerts, child, connect, countries, devices, groups, lengths, me, phone, rules, settings, setup, shell, siri, time, tv, waits, watch } satisfies Record<Area, Table[string]>);
