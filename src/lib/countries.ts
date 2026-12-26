/**
 * The countries a Block countries rule can name: every ISO 3166-1 alpha-2 code UniFi's firewall
 * region filter accepts. Their names are in the language files, which FamilyFi writes itself rather
 * than taking `Intl.DisplayNames`, so every client (and the Watch) reads the same ones.
 */
import type names from "@/i18n/en/countries.json";
import { compareNames, listText } from "@/i18n/format";
import type { Words } from "@/i18n/words";

/** The codes a rule takes, on the server too; kept here so that no language file decides them. */
export const COUNTRY_CODES = [
  "AF", "AX", "AL", "DZ", "AS", "AD", "AO", "AI", "AQ", "AG", "AR", "AM", "AW", "AU", "AT", "AZ", "BS", "BH", "BD", "BB", // not shown: codes
  "BY", "BE", "BZ", "BJ", "BM", "BT", "BO", "BA", "BW", "BR", "IO", "VG", "BN", "BG", "BF", "BI", "KH", "CM", "CA", "CV", // not shown: codes
  "BQ", "KY", "CF", "TD", "CL", "CN", "CX", "CC", "CO", "KM", "CG", "CD", "CK", "CR", "CI", "HR", "CU", "CW", "CY", "CZ", // not shown: codes
  "DK", "DJ", "DM", "DO", "EC", "EG", "SV", "GQ", "ER", "EE", "SZ", "ET", "FK", "FO", "FJ", "FI", "FR", "GF", "PF", "TF", // not shown: codes
  "GA", "GM", "GE", "DE", "GH", "GI", "GR", "GL", "GD", "GP", "GU", "GT", "GG", "GN", "GW", "GY", "HT", "HN", "HK", "HU", // not shown: codes
  "IS", "IN", "ID", "IR", "IQ", "IE", "IM", "IL", "IT", "JM", "JP", "JE", "JO", "KZ", "KE", "KI", "XK", "KW", "KG", "LA", // not shown: codes
  "LV", "LB", "LS", "LR", "LY", "LI", "LT", "LU", "MO", "MG", "MW", "MY", "MV", "ML", "MT", "MH", "MQ", "MR", "MU", "YT", // not shown: codes
  "MX", "FM", "MD", "MC", "MN", "ME", "MS", "MA", "MZ", "MM", "NA", "NR", "NP", "NL", "NC", "NZ", "NI", "NE", "NG", "NU", // not shown: codes
  "NF", "KP", "MK", "MP", "NO", "OM", "PK", "PW", "PS", "PA", "PG", "PY", "PE", "PH", "PN", "PL", "PT", "PR", "QA", "RE", // not shown: codes
  "RO", "RU", "RW", "WS", "SM", "ST", "SA", "SN", "RS", "SC", "SL", "SG", "SX", "SK", "SI", "SB", "SO", "ZA", "GS", "KR", // not shown: codes
  "SS", "ES", "LK", "BL", "SH", "KN", "LC", "MF", "PM", "VC", "SD", "SR", "SJ", "SE", "CH", "SY", "TW", "TJ", "TZ", "TH", // not shown: codes
  "TL", "TG", "TK", "TO", "TT", "TN", "TR", "TM", "TC", "TV", "UM", "VI", "UG", "UA", "AE", "GB", "US", "UY", "UZ", "VU", // not shown: codes
  "VA", "VE", "VN", "WF", "EH", "YE", "ZM", "ZW", // not shown: codes
] as const;

export type CountryCode = (typeof COUNTRY_CODES)[number];
export type Country = { code: string; name: string };

type None<Code extends never> = Code;
/** The type check fails here, naming the code, when a code has no English name or a name has no code. */
export type CodesWithoutName = None<Exclude<CountryCode, keyof typeof names>>;
export type NamesWithoutCode = None<Exclude<keyof typeof names, CountryCode>>;

const KNOWN = new Set<string>(COUNTRY_CODES);

/** Whether UniFi's region filter accepts this code. */
export function isCountryCode(code: string): code is CountryCode {
  return KNOWN.has(code);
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
