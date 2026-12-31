import { afterEach, describe, expect, it, vi } from "vitest";
import { tableFor } from "@/i18n/tables";
import { ENGLISH } from "@/i18n/english";
import { createWords } from "@/i18n/words";
import { COUNTRY_CODES, countriesSummary, countryName, isCountryCode } from "@/lib/countries";
import { pickedCountries, searchCountries } from "@/lib/countries-editor";
import { MARKED, outsideMarks, unmarked } from "../helpers/marked-words";

const table = tableFor("en");
/** Swedish sorts Ö after Z. */
const SWEDISH = createWords("sv", { ...table, countries: { ...table.countries, AT: "Österrike", DE: "Tyskland", ZW: "Zimbabwe" } });

afterEach(() => {
  vi.doUnmock("@/i18n/en/countries.json");
  vi.resetModules();
});

describe("countries in words", () => {
  it("takes the codes a rule can name from the code, never from a language file", async () => {
    vi.resetModules();
    vi.doMock("@/i18n/en/countries.json", () => ({ default: { DE: "Germany", XX: "Nowhere" } }));
    const codes = await import("@/lib/countries");
    expect(codes.COUNTRY_CODES).toEqual(COUNTRY_CODES);
    expect(codes.COUNTRY_CODES).toHaveLength(248);
    expect([codes.isCountryCode("FR"), codes.isCountryCode("XX")]).toEqual([true, false]);
  });

  it("names each country by its code", () => {
    expect(new Set(COUNTRY_CODES.map((code) => countryName(code, ENGLISH))).size).toBe(248);
    expect(COUNTRY_CODES.every(isCountryCode)).toBe(true);
    // Never a name every object has.
    expect(isCountryCode("constructor")).toBe(false);
    expect(countryName("DE", SWEDISH)).toBe("Tyskland");
    // One a newer server knows shows its code.
    expect(countryName("ZZ", SWEDISH)).toBe("ZZ");
  });

  it("sorts and searches the names shown", () => {
    const codes = (query: string, words = SWEDISH) => searchCountries(query, [], undefined, words).map((country) => country.code);
    expect(codes("tysk")).toEqual(["DE"]);
    expect(codes("germ")).toEqual([]);
    expect(codes("germ", ENGLISH)).toEqual(["DE"]);
    expect(pickedCountries({ countries: ["AT", "DE", "ZW"] }, SWEDISH).map((country) => country.name)).toEqual(["Tyskland", "Zimbabwe", "Österrike"]);
    expect(countriesSummary(["AT", "ZW"], undefined, SWEDISH)).toBe("Zimbabwe and Österrike");
  });

  it("finds a name typed without its accents, or with them", () => {
    const words = createWords("de", { ...table, countries: { ...table.countries, AT: "Österreich", AX: "Ålandinseln" } });
    const codes = (query: string, in_ = words) => searchCountries(query, [], undefined, in_).map((country) => country.code);
    for (const query of ["osterreich", "Österreich", "O\u0308sterreich", "OSTER"]) expect(codes(query), query).toEqual(["AT"]);
    expect(codes("aland")).toEqual(["AX"]);
    expect(codes("reunion", ENGLISH)).toEqual(["RE"]);
  });

  describe("never gives up a match for one that only fits without its accents", () => {
    const names = COUNTRY_CODES.map((code) => ({ code, name: countryName(code, ENGLISH) })).sort((a, b) => a.name.localeCompare(b.name, "en-US"));
    /** The search before it looked past accents. */
    const exact = (query: string) =>
      names.filter(({ code, name }) => code.toLowerCase() === query || [name, ...name.split(/[\s&-]+/)].some((word) => word.toLowerCase().startsWith(query)));
    const letters = [..."abcdefghijklmnopqrstuvwxyz"];
    // Three first letters, alone and before every other, since each search sorts every country. "b" also finds a word after a hyphen (Guinea-Bissau).
    it.each(["a", "b", "s"])("typing %s, alone or before another letter", (first) => {
      for (const query of [first, ...letters.map((second) => first + second)]) {
        const before = exact(query).slice(0, 8);
        const found = searchCountries(query, [], undefined, ENGLISH);
        if (before.length === 8) {
          expect(found, query).toEqual(before);
          continue;
        }
        const added = found.filter(({ code }) => !before.some((country) => country.code === code));
        expect(found.filter((country) => !added.includes(country)), query).toEqual(before);
        for (const { name } of added) expect(name, query).toMatch(/[^\x00-\x7f’]/);
        expect(found, query).toEqual(names.filter(({ code }) => found.some((country) => country.code === code)));
      }
    });
  });

  it("counts the countries it doesn't name: none, one and two", () => {
    expect([3, 4, 5].map((count) => countriesSummary(["KP", "IR", "CN", "RU", "SY"].slice(0, count), undefined, ENGLISH))).toEqual([
      "North Korea, Iran and China",
      "North Korea, Iran, China and 1 more",
      "North Korea, Iran, China and 2 more",
    ]);
    expect(countriesSummary([], undefined, ENGLISH)).toBe("No countries");
  });

  it("takes every word from the language files", () => {
    for (const codes of [[], ["KP"], ["KP", "IR", "CN", "RU"]]) {
      const marked = countriesSummary(codes, undefined, MARKED);
      expect(unmarked(marked)).toBe(countriesSummary(codes, undefined, ENGLISH));
      expect(outsideMarks(marked)).toBe("");
    }
  });
});
