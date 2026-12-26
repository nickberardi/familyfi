/**
 * A key and its values to text, in one language.
 *
 * English is the only language imported here, so the browser's code never carries the others;
 * `tables.ts` loads them.
 */
import { createInstance } from "i18next";
import devices from "./en/devices.json";
import groups from "./en/groups.json";
import lengths from "./en/lengths.json";
import time from "./en/time.json";
import waits from "./en/waits.json";

/** Text by area, then key. */
export type Table = Record<string, Record<string, string>>;

type English = { devices: typeof devices; groups: typeof groups; lengths: typeof lengths; time: typeof time; waits: typeof waits };
/** A count's forms (`hours_one`, `hours_other`) are one key, `hours`. */
type Singular<Key extends string> = Key extends `${infer Stem}_${"zero" | "one" | "two" | "few" | "many" | "other"}` ? Stem : Key;

export type WordKey = { [Area in keyof English]: `${Area}.${Singular<keyof English[Area] & string>}` }[keyof English];

export type Words = {
  locale: string;
  /** "8 PM" when true, "20:00" when not. */
  hour12: boolean;
  t: (key: WordKey, values?: Record<string, string | number>) => string;
};

export function createWords(locale: string, table: Table, hour12 = true): Words {
  // "" and "*" name no language (a request that states none or takes any), so they are read as English.
  if (locale === "" || locale === "*") return createWords("en", table, hour12);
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
  return { locale, hour12, t: (key, values) => instance.t(key, { ...values }) };
}

export const ENGLISH: Words = createWords("en", { devices, groups, lengths, time, waits });
