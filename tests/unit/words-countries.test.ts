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
