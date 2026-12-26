/**
 * The countries a Block countries rule can name: every ISO 3166-1 alpha-2 code UniFi's firewall
 * region filter accepts. The codes are the keys of the English names, which FamilyFi writes itself rather
 * than taking `Intl.DisplayNames`, so every client (and the Watch) reads the same ones.
 */
import names from "@/i18n/en/countries.json";
import { compareNames, listText } from "@/i18n/format";
import type { Words } from "@/i18n/words";

export type CountryCode = keyof typeof names;
export type Country = { code: string; name: string };

export const COUNTRY_CODES = Object.keys(names) as readonly CountryCode[];

/** Whether UniFi's region filter accepts this code. */
export function isCountryCode(code: string): code is CountryCode {
  return Object.hasOwn(names, code);
}

/** A country's name, or its code when the list does not have it. */
export function countryName(code: string, { t }: Words): string {
  return isCountryCode(code) ? t(`countries.${code}`) : code;
}

/**
 * The countries Block countries starts with: ones a household's devices almost never need to reach.
 * China is in it on purpose (the household chose it), though some games, apps and cameras use servers
 * there, which the rule's page says.
 */
export const RECOMMENDED_BLOCKED_COUNTRIES: readonly string[] = ["CN", "CU", "IR", "KP", "RU", "SY"]; // not shown: codes

/**
 * The list in a sentence that names the first `shown` by name: "North Korea, Iran, China and 3 more".
 * Names follow the recommended list's order of concern rather than the alphabet, so the ones a parent
 * recognises come first.
 */
export function countriesSummary(codes: readonly string[], shown = 3, words: Words): string {
  if (codes.length === 0) return words.t("rules.noCountries");
  const byName = compareNames(words);
  const ordered = [...codes].sort((a, b) => rank(a) - rank(b) || byName(countryName(a, words), countryName(b, words)));
  const named = ordered.slice(0, shown).map((code) => countryName(code, words));
  const rest = ordered.length - named.length;
  return listText(rest > 0 ? [...named, words.t("time.listMore", { count: rest })] : named, words);
}

const CONCERN = ["KP", "IR", "CN", "RU", "SY", "CU"]; // not shown: codes
function rank(code: string): number {
  const index = CONCERN.indexOf(code);
  return index === -1 ? CONCERN.length : index;
}
