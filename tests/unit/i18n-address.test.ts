/** What every translation keeps to, whoever corrects it: how it speaks to the reader, its marks, and names no two rules share. */
import { describe, expect, it } from "vitest";

import { LANGUAGES } from "@/i18n/languages";
import { FILES, wordsFor } from "@/i18n/tables";
import { windowSign } from "@/lib/ask-alert";
import { COUNTRY_CODES } from "@/lib/countries";
import { knownName } from "@/lib/known-names";
import { internetRulePresets, type Rule } from "@/lib/rules";
import { existingSuggestedRules, SCHEDULE_SUGGESTIONS, suggestedRuleId } from "@/lib/setup";

const entriesOf = (tag: string) => Object.entries(FILES[tag]!).flatMap(([area, table]) => Object.entries(table).map(([key, text]) => [`${area}.${key}`, text] as const));
/** The keys whose text matches. */
const matching = (tag: string, pattern: RegExp) => entriesOf(tag).filter(([, text]) => pattern.test(text)).map(([key]) => key);

/** Plurals meant for several people, which are no formal address. */
const SEVERAL: Record<string, string[]> = { fr: [], es: [], it: [] };

describe("a translation speaks to one reader, informally", () => {
  it.each([
    ["fr", /(?<!rendez-)(?<![\p{L}])(vous|votre|vos|veuillez)(?![\p{L}])/iu],
    // "OS" in capitals is part of a product's name.
    ["es", /(?<![\p{L}])([Uu]sted(es)?|[Vv]osotr[oa]s|[Vv]uestr[oa]s?|[Vv]os|[Oo]s)(?![\p{L}])/u],
    ["it", /(?<![\p{L}])(Lei|Suo|Sua|Suoi|Sue|Voi|Vostr[oaie]|voi|vostr[oaie])(?![\p{L}])/u],
  ])("%s", (tag, formal) => {
    expect(matching(tag, formal).filter((key) => !SEVERAL[tag]!.includes(key))).toEqual([]);
  });
});

describe("a translation's marks", () => {
  it("puts French's no-break spaces before ; : ! ? and inside « »", () => {
    // Not in an address, a time or a query (`https://`, `20:00`, `?x=`).
    expect(matching("fr", /[^\u202F\s!?][;!?](?=[\s»)]|$)|[ \u00A0][;!?](?=\s|$)/u)).toEqual([]);
    // `override: true` is code to copy.
    expect(matching("fr", /(?<!override)(?<!\u00A0):(?=\s|$)/u)).toEqual([]);
    expect(matching("fr", /«(?!\u00A0)|(?<!\u00A0)»/u)).toEqual([]);
  });

  it("opens Spanish questions and exclamations", () => {
    const count = (text: string, mark: string) => text.split(mark).length;
    // A mark inside a word is part of an address.
    expect(entriesOf("es").filter(([, text]) => count(text, "¿") !== count(text.replace(/\?(?=\w)/g, ""), "?") || count(text, "¡") !== count(text, "!")).map(([key]) => key)).toEqual([]);
  });

  it.each(["fr", "it"])("writes the apostrophe ’ in %s", (tag) => {
    expect(matching(tag, /\p{L}'\p{L}/u)).toEqual([]);
  });
});

describe("names FamilyFi suggests, saved in any language", () => {
  const languages = Object.keys(FILES).filter((tag) => !tag.includes("-")).map((tag) => wordsFor(tag, false));
  const suggested = SCHEDULE_SUGGESTIONS.flatMap((suggestion) => suggestion.rules);

  it("has every language to read them in", () => {
    expect(languages.map(({ locale }) => locale).sort()).toEqual(LANGUAGES.map(({ tag }) => tag).sort());
  });

  it.each(languages.map((words) => [words.locale, words] as const))("is the suggestion setup made: %s", (_, words) => {
    // One name for two suggestions would find the wrong one.
    expect(suggested.map(({ name }) => suggestedRuleId(words.t(name)))).toEqual(suggested.map(({ id }) => id));
    const saved = suggested.map(({ id, name }) => ({ id, name: words.t(name), kind: "internet", scope: "group", groupIds: ["g1"], targetIds: [], builtIn: null, mode: "scheduled" }) as unknown as Rule);
    expect(Object.keys(existingSuggestedRules(saved)).sort()).toEqual(suggested.map(({ id }) => id).sort());
  });

  it.each(languages.map((words) => [words.locale, words] as const))("keeps its sign and preset: %s", (_, words) => {
    expect(windowSign(words.t("rules.presetBedtime"))).toBe(windowSign("Bedtime"));
    const known = (each: typeof words) => ["child", "teen"].flatMap((familyRole) => internetRulePresets({ kind: "family", familyRole }, each).map((preset) => knownName(preset.name)));
    expect(known(words)).toEqual(known(languages.find(({ locale }) => locale === "en")!));
    expect(known(words)).not.toContain(null);
  });
});

describe("countries", () => {
  it.each(LANGUAGES.map(({ tag }) => tag))("each has a name of its own in %s", (tag) => {
    const names = FILES[tag]!.countries!;
    expect(Object.keys(names).sort()).toEqual([...COUNTRY_CODES].sort());
    expect(new Set(Object.values(names)).size).toBe(COUNTRY_CODES.length);
  });
});
