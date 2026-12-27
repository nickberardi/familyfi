/**
 * The one list of languages, and choosing one.
 *
 * This file imports nothing and uses only TypeScript that can be erased, so a plain Node script can
 * import it.
 */

export type Language = {
  tag: string;
  /** The language's name in itself. */
  name: string;
  /** A draft is offered only in development. */
  status: "draft" | "released";
};

export const LANGUAGES: readonly Language[] = [
  { tag: "en", name: "English", status: "released" },
  { tag: "de", name: "Deutsch", status: "draft" },
  { tag: "fr", name: "Français", status: "draft" },
  { tag: "es", name: "Español", status: "draft" },
  { tag: "it", name: "Italiano", status: "draft" },
];

export function offeredLanguages(development: boolean): string[] {
  return LANGUAGES.filter((language) => development || language.status === "released").map((language) => language.tag);
}

/**
 * A language tag with its usual casing (`de-AT`, `zh-Hant`), or null when it isn't one. Extensions
 * (`-u-co-phonebk`) are dropped: they say nothing about wording. A tag over 35 characters, the usual
 * allowance, isn't one: i18next fails on a very long tag, and a browser can send any length.
 */
export function canonicalTag(tag: string): string | null {
  if (tag.length > 35) return null;
  if (!/^[a-z]{2,3}(-[a-z0-9]{1,8})*$/i.test(tag)) return null;
  const parts = tag.toLowerCase().split("-");
  // A single character starts an extension or private use.
  const extension = parts.findIndex((part) => part.length === 1);
  return parts
    .slice(0, extension === -1 ? parts.length : extension)
    .map((part, index) => {
      if (index === 0) return part;
      if (part.length === 2) return part.toUpperCase();
      return part.length === 4 ? part[0]!.toUpperCase() + part.slice(1) : part;
    })
    .join("-");
}

/** The first preferred tag whose language is offered, keeping its region; otherwise English. */
export function chooseLocale(preferred: readonly string[], offered: readonly string[]): string {
  for (const each of preferred) {
    const tag = canonicalTag(each);
    if (tag && offered.includes(tag.split("-")[0]!)) return tag;
  }
  return "en";
}

/** The tags of an `Accept-Language` header, the most wanted first. */
export function parseAcceptLanguage(header: string | null): string[] {
  const wanted: { tag: string; weight: number }[] = [];
  for (const entry of (header ?? "").split(",")) {
    const [name, ...parameters] = entry.split(";").map((part) => part.trim());
    const tag = canonicalTag(name!);
    const q = parameters.find((parameter) => /^q=/i.test(parameter))?.slice(2);
    if (!tag || (q !== undefined && !/^(0(\.\d{0,3})?|1(\.0{0,3})?)$/.test(q))) continue;
    const weight = q === undefined ? 1 : Number(q);
    if (weight > 0) wanted.push({ tag, weight });
  }
  return wanted.sort((a, b) => b.weight - a.weight).map((entry) => entry.tag);
}
