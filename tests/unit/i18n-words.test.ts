import fs from "node:fs";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import deAlerts from "@/i18n/de/alerts.json";
import deChild from "@/i18n/de/child.json";
import deConnect from "@/i18n/de/connect.json";
import deCountries from "@/i18n/de/countries.json";
import deDevices from "@/i18n/de/devices.json";
import deErrors from "@/i18n/de/errors.json";
import deGroups from "@/i18n/de/groups.json";
import deLengths from "@/i18n/de/lengths.json";
import deRules from "@/i18n/de/rules.json";
import deSettings from "@/i18n/de/settings.json";
import deSetup from "@/i18n/de/setup.json";
import deShell from "@/i18n/de/shell.json";
import deTime from "@/i18n/de/time.json";
import deWaits from "@/i18n/de/waits.json";
import deMe from "@/i18n/de/me.json";
import dePhone from "@/i18n/de/phone.json";
import deIntents from "@/i18n/de/intents.json";
import deTv from "@/i18n/de/tv.json";
import deWatch from "@/i18n/de/watch.json";
import enAlerts from "@/i18n/en/alerts.json";
import enChild from "@/i18n/en/child.json";
import enConnect from "@/i18n/en/connect.json";
import enCountries from "@/i18n/en/countries.json";
import enDevices from "@/i18n/en/devices.json";
import enErrors from "@/i18n/en/errors.json";
import enGroups from "@/i18n/en/groups.json";
import enLengths from "@/i18n/en/lengths.json";
import enRules from "@/i18n/en/rules.json";
import enSettings from "@/i18n/en/settings.json";
import enSetup from "@/i18n/en/setup.json";
import enShell from "@/i18n/en/shell.json";
import enTime from "@/i18n/en/time.json";
import enWaits from "@/i18n/en/waits.json";
import enMe from "@/i18n/en/me.json";
import enPhone from "@/i18n/en/phone.json";
import enIntents from "@/i18n/en/intents.json";
import enTv from "@/i18n/en/tv.json";
import enWatch from "@/i18n/en/watch.json";
import { chooseLocale, parseAcceptLanguage } from "@/i18n/languages";
import { layered } from "@/i18n/layers";
import { tableFor, wordsFor } from "@/i18n/tables";
import { ENGLISH } from "@/i18n/english";
import { createWords, type PlainKey, type Words } from "@/i18n/words";
import { useWords, WordsProvider } from "@/i18n/WordsProvider";

const english = { alerts: enAlerts, child: enChild, connect: enConnect, countries: enCountries, devices: enDevices, errors: enErrors, groups: enGroups, lengths: enLengths, rules: enRules, settings: enSettings, setup: enSetup, shell: enShell, time: enTime, waits: enWaits, me: enMe, phone: enPhone, intents: enIntents, tv: enTv, watch: enWatch };
const german = { alerts: deAlerts, child: deChild, connect: deConnect, countries: deCountries, devices: deDevices, errors: deErrors, groups: deGroups, lengths: deLengths, rules: deRules, settings: deSettings, setup: deSetup, shell: deShell, time: deTime, waits: deWaits, me: deMe, phone: dePhone, intents: deIntents, tv: deTv, watch: deWatch };

/** `t` as a caller without types has it. */
const loose = (words: Words) => words.t as (key: string, values?: Record<string, unknown>) => string;

afterEach(() => vi.unstubAllEnvs());

describe("words", () => {
  it("says lengths of time with the language's plurals", () => {
    const de = wordsFor("de");
    expect(ENGLISH.t("lengths.hours", { count: 1 })).toBe("1 hour");
    expect(ENGLISH.t("lengths.hours", { count: 0 })).toBe("0 hours");
    expect(de.t("lengths.moreMinutes", { count: 30 })).toBe("30 weitere Minuten");
    expect(wordsFor("de-AT").t("lengths.minutes", { count: 1 })).toBe("1 Minute");
    // A tag written in lower case still finds its words.
    expect(wordsFor("de-at").t("lengths.minutes", { count: 2 })).toBe("2 Minuten");
    expect(ENGLISH.t("waits.forHour")).toBe("For an hour");
    expect(de.locale).toBe("de");
    expect(ENGLISH.locale).toBe("en");
  });

  it("reads as English, plurals included, for a language it does not have", () => {
    // Portuguese counts none as one; English words must not.
    for (const locale of ["pt-BR", "de_AT", "*", ""]) {
      expect(wordsFor(locale).t("lengths.hours", { count: 0 })).toBe("0 hours");
      expect(wordsFor(locale).locale).toBe("en");
    }
  });

  it("says real words for any tag a browser sends", () => {
    const tags = [
      "de-u-nu-latn", "en-u-ca-gregory", "de-DE-u-co-phonebk", "de-t-en", "de-x-AB", "de-1", "de-12", "de-1996",
      "de-AT-1996", "de-Latn-AT", "de-latn", "de-001", "de-ab-cd", "de-abc", "de-abcd-efgh", "en-a1b2c3d4", "en-a1b2c3d4e",
      "de-12345678", "DE-AT-u", "en-GB-oed", "de-CH-1901", "iw-de", "en-en-en",
      "de-1996-1996", "de-DD", "en-BU",
      // Over the 128 characters i18next takes.
      `en${"-abcdefgh".repeat(20)}`, `de${"-abcdefgh".repeat(20)}`,
    ];
    for (const tag of tags)
      for (const header of [tag, `${tag};q=0.9`]) {
        const words = wordsFor(chooseLocale(parseAcceptLanguage(header)));
        const german = words.locale.startsWith("de");
        expect([tag, words.t("lengths.hours", { count: 1 })]).toEqual([tag, german ? "1 Stunde" : "1 hour"]);
        expect([tag, words.t("lengths.hours", { count: 2 })]).toEqual([tag, german ? "2 Stunden" : "2 hours"]);
        // The server may hand a tag straight to wordsFor, without choosing first.
        expect([tag, wordsFor(tag).t("lengths.minutes", { count: 2 })]).toEqual([tag, expect.stringMatching(/^2 (minutes|Minuten)$/)]);
      }
  });

  it("finds its table however the tag is spelled", () => {
    for (const locale of ["de-at", "DE", "en-GB-oed", "de-u-nu-latn", "de_AT"])
      expect([locale, createWords(locale, { waits: { off: "Weg" } }).t("waits.off")]).toEqual([locale, "Weg"]);
  });

  it("keeps what a family typed exactly as typed", () => {
    // What a family typed is never read as a placeholder, a key or markup.
    for (const typed of ["{{count}}", "$t(waits.off)", "50% & <b>Sam</b>", "$& $1 {{length}}"])
      expect(ENGLISH.t("waits.before", { length: typed })).toBe(`${typed} before`);
  });

  it("takes only the keys the English files have", () => {
    // @ts-expect-error no such key
    expect(() => ENGLISH.t("lengths.nope")).toThrow("lengths.nope");
    // @ts-expect-error plural forms are chosen by count, not named
    ENGLISH.t("lengths.hours_one", { count: 1 });
  });

  it("takes exactly the values its sentence needs", () => {
    // @ts-expect-error a value left out
    expect(() => ENGLISH.t("waits.before", {})).toThrow("waits.before");
    // @ts-expect-error every value left out
    expect(() => ENGLISH.t("waits.before")).toThrow("length");
    // @ts-expect-error a misspelled value
    expect(() => ENGLISH.t("waits.before", { lenght: "2 hours" })).toThrow("length");
    // @ts-expect-error a value with nothing in it
    expect(() => ENGLISH.t("waits.before", { length: undefined })).toThrow("length");
    // @ts-expect-error a count left out
    expect(() => ENGLISH.t("lengths.hours")).toThrow("lengths.hours");
    // @ts-expect-error a count that is text
    expect(() => ENGLISH.t("lengths.hours", { count: "2" })).toThrow("lengths.hours");
    // @ts-expect-error a value the sentence has no place for
    ENGLISH.t("waits.off", { length: "2 hours" });
  });

  it("takes a key chosen while running, with every value the choices need", () => {
    const plain: PlainKey[] = ["waits.off", "waits.forHour"];
    expect(plain.map((key) => ENGLISH.t(key))).toEqual(["Off", "For an hour"]);
    // @ts-expect-error a sentence with a value is not plain
    const sentence: PlainKey = "waits.before";
    const either = (long: boolean) => (long ? "lengths.hours" : "waits.before") as "lengths.hours" | "waits.before";
    expect(ENGLISH.t(either(true), { count: 2, length: "" })).toBe("2 hours");
    // @ts-expect-error one of the two needs a length
    expect(() => ENGLISH.t(either(false), { count: 2 })).toThrow(sentence);
  });

  it("throws for a missing key or value while developing, and still shows something in production", () => {
    vi.stubEnv("NODE_ENV", "development");
    const developing = loose(createWords("en", english));
    expect(() => developing("waits.nope")).toThrow("waits.nope");
    expect(() => developing("waits.before")).toThrow("waits.before");
    expect(() => developing("lengths.hours")).toThrow("lengths.hours");
    vi.stubEnv("NODE_ENV", "production");
    const live = loose(createWords("en", english));
    expect(live("waits.nope")).toBe("waits.nope");
    expect(live("waits.before")).toBe("{{length}} before");
    expect(live("lengths.hours")).toBe("lengths.hours");
    // A whole area left out.
    const without = loose(createWords("en", { waits: enWaits }));
    expect(without("rules.title")).toBe("rules.title");
    expect(without("lengths.hours", { count: 2 })).toBe("lengths.hours");
  });

  it("uses the table it is given", () => {
    const words = createWords("de", { waits: { off: "Weg" } });
    expect(words.t("waits.off")).toBe("Weg");
  });
});

describe("tables", () => {
  it("answers English for a language it does not have or cannot read", () => {
    for (const locale of ["en", "nl", "pt-BR", "", "*", "de_AT", "<script>", "constructor", "__proto__"])
      expect(tableFor(locale)).toEqual(english);
    expect(tableFor("de")).toEqual(layered({ en: english, de: german }, "de"));
    // An area with no translation stays English.
    expect(tableFor("de", undefined, { en: english, de: { waits: deWaits } })).toEqual({ ...english, waits: deWaits });
    // A region with no text of its own, whichever regions have some by now.
    expect(tableFor("de-AT", undefined, { en: english, de: german })).toEqual(tableFor("de"));
  });

  it("holds only the areas asked for", () => {
    expect(tableFor("en", ["time"])).toEqual({ time: enTime });
    expect(tableFor("de", ["waits", "time", "phone"])).toEqual({ waits: deWaits, time: deTime, phone: dePhone });
    expect(tableFor("en", [])).toEqual({});
  });

  it("lays region over language over English, entry by entry", () => {
    const files = {
      en: english,
      de: { waits: { off: "Aus", never: "Nie" } },
      "de-AT": { waits: { never: "Niemals" } },
    };
    const table = tableFor("de-at", undefined, files);
    expect(table.waits).toEqual({ ...enWaits, off: "Aus", never: "Niemals" });
    expect(table.lengths).toEqual(enLengths);
  });

  it("lays any app's own files the same way, with none of familyfi's text", () => {
    const files = { en: { me: { x: "X", y: "Y" }, tv: { z: "Z" } }, de: { me: { x: "Ix" } }, "de-AT": { me: { y: "Ypsilon" } } };
    expect(layered(files, "de-at")).toEqual({ me: { x: "Ix", y: "Ypsilon" }, tv: { z: "Z" } });
    expect(layered(files, "de", ["me"])).toEqual({ me: { x: "Ix", y: "Y" } });
    for (const locale of ["en", "nl", "", "*"]) expect(layered(files, locale), locale).toEqual(files.en);
    // The apps bundle what it imports.
    expect(fs.readFileSync("src/i18n/layers.ts", "utf8").match(/from "[^"]+"/g)).toEqual(['from "./languages"', 'from "./words"']);
  });

  it("has every English entry in German, with the same placeholders, but for those only a developer reads", () => {
    const englishOnly = JSON.parse(fs.readFileSync("scripts/i18n/english-only.json", "utf8")) as string[];
    const flat = (table: Record<string, Record<string, string>>) =>
      Object.entries(table).flatMap(([area, entries]) =>
        Object.entries(entries).map(([key, text]) => [`${area}.${key}`, [...new Set(text.match(/\{\{\w+\}\}/g))].sort()]),
      );
    // In any order, and as often as the sentence needs: German has more ways to ask Siri.
    const translated = flat(english).filter(([key]) => !englishOnly.includes(String(key).replace(/_(one|other)$/, "")));
    expect(Object.fromEntries(flat(german))).toEqual(Object.fromEntries(translated));
  });
});

describe("an owner's name that ends in s, in English", () => {
  const said = (locale: string, text: string, values: Record<string, string>): string => loose(createWords(locale, { waits: { of: text } }))("waits.of", values);

  it("takes only an apostrophe, straight or curly, and leaves a name someone typed as it is", () => {
    expect(said("en", "Follows {{name}}’s rules", { name: "Games" })).toBe("Follows Games’ rules");
    expect(said("en-GB", "{{name}}'s rules", { name: "JAMES" })).toBe("JAMES' rules");
    expect(said("en", "Follows {{name}}’s rules", { name: "Cassie" })).toBe("Follows Cassie’s rules");
    expect(said("en", "{{device}} is in {{name}}’s group", { device: "James’s iPhone", name: "James" })).toBe("James’s iPhone is in James’ group");
    expect(said("en", "{{name}}'s rules", { name: "A$$s" })).toBe("A$$s' rules");
    expect(said("de", "{{name}}’s", { name: "Games" })).toBe("Games’s");
  });
});

describe("one o'clock, whose article differs in Spanish and Italian", () => {
  const said = (locale: string, text: string, time: string): string =>
    loose(createWords(locale, { waits: { at: text } }))("waits.at", { time });

  it.each([
    ["es", "Hasta las {{time}}", ["1 PM", "Hasta la 1 PM"], ["1:30 AM", "Hasta la 1:30 AM"], ["01:00", "Hasta la 01:00"]],
    ["es-MX", "Empieza a las {{time}}.", ["01:45", "Empieza a la 01:45."], ["11:00", "Empieza a las 11:00."], ["10 PM", "Empieza a las 10 PM."], ["13:00", "Empieza a las 13:00."]],
    ["it", "Fino alle {{time}}", ["1 PM", "Fino all’1 PM"], ["1:30 AM", "Fino all’1:30 AM"], ["01:00", "Fino alle 01:00"], ["11 PM", "Fino alle 11 PM"]],
    ["it-CH", "Dopo le {{time}}, dalle {{time}}", ["1 PM", "Dopo l’1 PM, dall’1 PM"], ["2 PM", "Dopo le 2 PM, dalle 2 PM"]],
    ["de", "alle {{time}}", ["1 PM", "alle 1 PM"]],
  ])("%s: %s", (locale, text, ...cases) => {
    for (const [time, expected] of cases as string[][]) expect(said(locale, text, time!)).toBe(expected);
  });

  it("is written the same way for the apps' native text", () => {
    const patterns = (file: string) => fs.readFileSync(file, "utf8").match(/\\b\S+ \(\?=.*?M\)/g);
    const web = patterns("src/i18n/words.ts");
    expect(web).toHaveLength(2);
    expect(patterns("native/familyfi-words/apple/FFWords.swift")).toEqual(web);
    expect(patterns("native/familyfi-words/android/FFWords.kt")).toEqual(web);
  });
});

describe("the words provider", () => {
  it("draws each language's words on the server, without a console error", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const Wait = () => createElement("p", null, useWords().t("waits.forHour"));
    const draw = (locale: string) => {
      const props = { locale, table: tableFor(locale), children: createElement(Wait) };
      return renderToString(createElement(WordsProvider, props));
    };
    expect([draw("de"), draw("en"), draw("de")]).toEqual(["<p>Für eine Stunde</p>", "<p>For an hour</p>", "<p>Für eine Stunde</p>"]);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("says what to add when there is none", () => {
    const Wait = () => createElement("p", null, useWords().t("waits.forHour"));
    expect(() => renderToString(createElement(Wait))).toThrow("<WordsProvider locale={locale} table={table}>");
  });

  it("draws English for a locale that names no language", () => {
    const Wait = () => createElement("p", null, useWords().t("waits.forHour"));
    for (const locale of ["", "*"]) {
      const props = { locale, table: tableFor(locale), children: createElement(Wait) };
      expect(renderToString(createElement(WordsProvider, props))).toBe("<p>For an hour</p>");
    }
  });
});
