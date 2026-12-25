import { describe, expect, it } from "vitest";
import deLengths from "@/i18n/de/lengths.json";
import deWaits from "@/i18n/de/waits.json";
import enLengths from "@/i18n/en/lengths.json";
import enWaits from "@/i18n/en/waits.json";
import { tableFor, wordsFor } from "@/i18n/tables";
import { createWords, ENGLISH } from "@/i18n/words";

const english = { lengths: enLengths, waits: enWaits };
const german = { lengths: deLengths, waits: deWaits };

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
    // French counts none as one; English words must not.
    for (const locale of ["fr-FR", "de_AT", "*", ""]) {
      expect(wordsFor(locale).t("lengths.hours", { count: 0 })).toBe("0 hours");
      expect(wordsFor(locale).locale).toBe("en");
    }
  });

  it("keeps what a family typed exactly as typed", () => {
    // What a family typed is never read as a placeholder, a key or markup.
    for (const typed of ["{{count}}", "$t(waits.off)", "50% & <b>Sam</b>", "$& $1 {{length}}"])
      expect(ENGLISH.t("waits.before", { length: typed })).toBe(`${typed} before`);
  });

  it("takes only the keys the English files have", () => {
    // @ts-expect-error no such key
    ENGLISH.t("lengths.nope");
    // @ts-expect-error plural forms are chosen by count, not named
    ENGLISH.t("lengths.hours_one");
  });

  it("uses the table it is given", () => {
    const words = createWords("de", { waits: { off: "Weg" } });
    expect(words.t("waits.off")).toBe("Weg");
  });
});

describe("tables", () => {
  it("answers English for a language it does not have or cannot read", () => {
    for (const locale of ["en", "nl", "fr-CA", "", "*", "de_AT", "<script>", "constructor", "__proto__"])
      expect(tableFor(locale)).toEqual(english);
    expect(tableFor("de")).toEqual(german);
    expect(tableFor("de-AT")).toEqual(german);
  });

  it("lays region over language over English, entry by entry", () => {
    const files = {
      en: english,
      de: { waits: { off: "Aus", never: "Nie" } },
      "de-AT": { waits: { never: "Niemals" } },
    };
    const table = tableFor("de-at", files);
    expect(table.waits).toEqual({ ...enWaits, off: "Aus", never: "Niemals" });
    expect(table.lengths).toEqual(enLengths);
  });

  it("has every English entry in German, with the same placeholders", () => {
    const flat = (table: Record<string, Record<string, string>>) =>
      Object.entries(table).flatMap(([area, entries]) =>
        Object.entries(entries).map(([key, text]) => [`${area}.${key}`, (text.match(/\{\{\w+\}\}/g) ?? []).sort()]),
      );
    expect(flat(german)).toEqual(flat(english));
  });
});
