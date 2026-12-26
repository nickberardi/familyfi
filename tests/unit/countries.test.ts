import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { COUNTRY_CODES, RECOMMENDED_BLOCKED_COUNTRIES, countriesSummary, countryName, isCountryCode } from "@/lib/countries";
import { countriesEditorState, countriesWrites, fromCountriesRule, resetRecommendedCountries, searchCountries, toggleCountry, validateCountriesDraft } from "@/lib/countries-editor";
import { toggleRuleGroup } from "@/lib/rule-editor";
import { ruleBlocksLabel } from "@/lib/rules";

describe("countries", () => {
  it("lists each UniFi region code once, by name", () => {
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length);
    expect(COUNTRY_CODES.every((code) => /^[A-Z]{2}$/.test(code))).toBe(true);
    expect(RECOMMENDED_BLOCKED_COUNTRIES.every(isCountryCode)).toBe(true);
    expect(isCountryCode("ZZ")).toBe(false);
    expect(countryName("KP", ENGLISH)).toBe("North Korea");
  });

  it("names the countries a parent recognises first", () => {
    expect(countriesSummary([...RECOMMENDED_BLOCKED_COUNTRIES], undefined, ENGLISH)).toBe("North Korea, Iran, China and 3 more");
    expect(countriesSummary(["FR", "CU"], undefined, ENGLISH)).toBe("Cuba and France");
    expect(countriesSummary([], undefined, ENGLISH)).toBe("No countries");
    expect(ruleBlocksLabel({ kind: "domain", targetIds: [], domains: [], builtIn: "countries", countries: ["KP"] }, new Map(), ENGLISH)).toBe("North Korea · everything else stays on");
  });

  it("edits a Block countries draft", () => {
    const groups = [{ id: "a" }, { id: "b" }];
    // As the server sends it: a group rule carries no networkIds.
    const saved = { enabled: false, countries: ["RU", "KP"], scope: "group" as const, groupIds: [] };
    const draft = fromCountriesRule(saved, groups);
    // A rule that covers no group yet starts with every group, as switching it on does.
    expect(draft).toEqual({ enabled: false, countries: ["KP", "RU"], scope: "group", groupIds: ["a", "b"], networkIds: [] });
    expect(toggleCountry(draft, "KP").countries).toEqual(["RU"]);
    expect(toggleCountry(draft, "FR").countries).toEqual(["FR", "KP", "RU"]);
    expect(toggleRuleGroup(draft, "a").groupIds).toEqual(["b"]);
    expect(resetRecommendedCountries({ ...draft, countries: ["FR"] }).countries).toEqual([...RECOMMENDED_BLOCKED_COUNTRIES].sort());
    expect(validateCountriesDraft({ ...draft, countries: [] }, ENGLISH)).toBe("Pick at least one country.");
    expect(validateCountriesDraft({ ...draft, groupIds: [] }, ENGLISH)).toBe("Pick at least one person or thing the rule applies to.");
    expect(validateCountriesDraft(draft, ENGLISH)).toBeNull();
  });

  it("applies to whole networks like any rule", () => {
    const groups = [{ id: "a" }];
    const saved = { enabled: true, countries: ["KP"], scope: "group" as const, groupIds: ["a"], networkIds: [] };
    const draft = { ...fromCountriesRule(saved, groups), scope: "network" as const };
    expect(validateCountriesDraft(draft, ENGLISH)).toBe("Pick at least one network.");
    expect(validateCountriesDraft({ ...draft, networkIds: ["lan"] }, ENGLISH)).toBeNull();
    expect(countriesEditorState(draft, saved, groups, ENGLISH).dirty).toBe(true);
    // The other scope's picks are kept while editing, and never count as a change.
    expect(countriesEditorState({ ...fromCountriesRule(saved, groups), networkIds: ["lan"] }, saved, groups, ENGLISH).dirty).toBe(false);
    // A rule on networks carries no groupIds.
    const onNetworks = { enabled: true, countries: ["KP"], scope: "network" as const, networkIds: ["lan"] };
    expect(fromCountriesRule(onNetworks, groups)).toMatchObject({ scope: "network", networkIds: ["lan"] });
  });

  it("previews its one gateway entry: added when it first covers someone, then changed or kept", () => {
    const groups = [{ id: "a" }, { id: "b" }];
    // A household starts with it off and covering nobody, so the gateway has no entry yet.
    const fresh = { id: "countries", enabled: false, countries: ["KP"], scope: "group" as const, groupIds: [], policyNames: ["FF: Block countries"] };
    const start = fromCountriesRule(fresh, groups);
    expect(countriesWrites({ ...start, enabled: true }, fresh, groups, ENGLISH)).toEqual([{ verb: "NEW", name: "FF: Block countries", detail: "Blocks North Korea" }]);
    expect(countriesWrites({ ...start, countries: [] }, fresh, groups, ENGLISH)).toEqual([]);

    const saved = { ...fresh, groupIds: ["a", "b"] };
    const draft = fromCountriesRule(saved, groups);
    expect(countriesWrites(draft, saved, groups, ENGLISH)).toEqual([{ verb: "KEEP", name: "FF: Block countries", detail: "Off · blocks North Korea" }]);
    expect(countriesWrites({ ...toggleCountry(draft, "RU"), enabled: true, groupIds: ["a"] }, saved, groups, ENGLISH)).toEqual([
      { verb: "CHANGE", name: "FF: Block countries", detail: "Turned on · Blocks North Korea and Russia · Applies to changed" },
    ]);
    // A draft that can't be saved changes nothing.
    expect(countriesWrites({ ...draft, enabled: true, countries: [] }, saved, groups, ENGLISH)[0]?.verb).toBe("KEEP");
    // Before the server has named it, the preview names it as the gateway will.
    expect(countriesWrites(draft, { ...saved, policyNames: [] }, groups, ENGLISH)[0]?.name).toMatch(/Block countries$/);
  });

  it("searches by a word of the name or the code, leaving out the picked ones", () => {
    expect(searchCountries("korea", [], undefined, ENGLISH).map((country) => country.code)).toEqual(["KP", "KR"]);
    expect(searchCountries("korea", ["KP"], undefined, ENGLISH).map((country) => country.code)).toEqual(["KR"]);
    expect(searchCountries("united s", [], undefined, ENGLISH).map((country) => country.code)).toContain("US");
    expect(searchCountries("de", [], undefined, ENGLISH).map((country) => country.code)).toContain("DE");
    expect(searchCountries("  ", [], undefined, ENGLISH)).toEqual([]);
  });
});
