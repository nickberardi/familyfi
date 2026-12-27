/**
 * The Block countries editor every client shows: the draft it edits, the country search, what it
 * checks before saving, what it sends, and its copy. The rule's name, kind and schedule are
 * FamilyFi's; only its switch, countries and what it applies to change, picked as for any rule.
 */
import { compareNames, dateLocale, searchText } from "@/i18n/format";
import type { Words } from "@/i18n/words";
import { COUNTRY_CODES, RECOMMENDED_BLOCKED_COUNTRIES, countriesSummary, countryName, type Country } from "./countries";
import type { HouseholdStore } from "./household-store";
import { rulePolicyNames } from "./policy-names";
import { appliesToBody, sameAppliesTo, type AppliesTo } from "./rule-editor";
import type { RuleWrite } from "./rule-writes";
import type { Rule } from "./rules";
import type { Group } from "./types";

export type CountriesDraft = AppliesTo & { enabled: boolean; countries: string[] };

type SavedCountries = Pick<Rule, "enabled" | "countries" | "scope" | "groupIds" | "networkIds">;

/** The draft for the saved rule. A rule that covers no group yet starts with every group, as switching it on does. */
export function fromCountriesRule(rule: SavedCountries, groups: Pick<Group, "id">[]): CountriesDraft {
  return {
    enabled: rule.enabled,
    countries: [...(rule.countries ?? [])].sort(),
    scope: rule.scope,
    groupIds: rule.groupIds?.length ? [...rule.groupIds].sort() : groups.map((group) => group.id).sort(),
    networkIds: [...(rule.networkIds ?? [])].sort(),
  };
}

export function toggleCountry(draft: CountriesDraft, code: string): CountriesDraft {
  const on = draft.countries.includes(code);
  return { ...draft, countries: on ? draft.countries.filter((item) => item !== code) : [...draft.countries, code].sort() };
}

/** Put the list back to the recommended countries. */
export function resetRecommendedCountries(draft: CountriesDraft): CountriesDraft {
  return { ...draft, countries: [...RECOMMENDED_BLOCKED_COUNTRIES].sort() };
}

/**
 * Countries not yet picked whose name or code starts a word of the query, at most `limit`, by name.
 * One that fits only without its accents ("aland" for Åland) takes a place no other match needs.
 */
export function searchCountries(query: string, picked: readonly string[], limit = 8, words: Words): Country[] {
  const typed = query.trim();
  if (!typed) return [];
  const byName = compareNames(words);
  const starts = (name: string, needle: string) => name.startsWith(needle) || name.split(/[\s&-]+/).some((word) => word.startsWith(needle));
  const lower = (text: string) => text.toLocaleLowerCase(dateLocale(words));
  const countries = COUNTRY_CODES.filter((code) => !picked.includes(code))
    .map((code) => ({ code, name: countryName(code, words) }))
    .sort((a, b) => byName(a.name, b.name));
  const exact = countries.filter(({ code, name }) => code.toLowerCase() === typed.toLowerCase() || starts(lower(name), lower(typed)));
  const needle = searchText(typed, words);
  const withoutAccents = needle ? countries.filter((country) => !exact.includes(country) && starts(searchText(country.name, words), needle)) : [];
  return [...exact, ...withoutAccents].slice(0, limit).sort((a, b) => byName(a.name, b.name));
}

/** The picked countries by name, the order the summary uses. */
export function pickedCountries(draft: Pick<CountriesDraft, "countries">, words: Words): Country[] {
  const byName = compareNames(words);
  return draft.countries.map((code) => ({ code, name: countryName(code, words) })).sort((a, b) => byName(a.name, b.name));
}

/** Why the draft cannot be saved, or null. */
export function validateCountriesDraft(draft: CountriesDraft, { t }: Words): string | null {
  if (draft.countries.length === 0) return t("rules.countriesNone");
  if (draft.scope === "group" && draft.groupIds.length === 0) return t("rules.countriesNeedGroup");
  if (draft.scope === "network" && draft.networkIds.length === 0) return t("rules.needNetwork");
  return null;
}

export function countriesEditorState(draft: CountriesDraft, saved: SavedCountries, groups: Pick<Group, "id">[], words: Words) {
  const before = fromCountriesRule(saved, groups);
  return {
    summary: `${words.t(draft.enabled ? "rules.on" : "rules.off")} · ${countriesSummary(draft.countries, undefined, words)}`,
    dirty: JSON.stringify(sent(before)) !== JSON.stringify(sent(draft)),
  };
}

/** The rule's name as the server stores it, which names its entry on the gateway. */
const STORED_NAME = "Block countries"; // not shown: the gateway's name for it

/**
 * What saving writes, as Lock DNS previews it: Block countries is one always-on entry on the gateway
 * once it covers someone, kept while it is off. A household starts with it covering nobody, so its
 * first save adds it. A draft that can't be saved previews no change.
 */
export function countriesWrites(draft: CountriesDraft, saved: SavedCountries & Partial<Pick<Rule, "id" | "policyNames">>, groups: Pick<Group, "id">[], words: Words): RuleWrite[] {
  const { t } = words;
  const before = fromCountriesRule(saved, groups);
  const after = validateCountriesDraft(draft, words) ? before : draft;
  const name = saved.policyNames?.[0] ?? rulePolicyNames({ id: saved.id ?? "", name: STORED_NAME, useGeneratedName: false, mode: "always", windows: [] })[0]!;
  const countries = countriesSummary(after.countries, undefined, words);
  const detail = t(after.enabled ? "rules.writeBlocks" : "rules.writeOffBlocks", { countries });
  if (saved.scope === "group" && !saved.groupIds?.length) return after === draft ? [{ verb: "NEW", name, detail }] : []; // not shown: a code
  const why = [
    ...(before.enabled !== after.enabled ? [t(after.enabled ? "rules.writeTurnedOn" : "rules.writeTurnedOff")] : []),
    ...(before.countries.join() !== [...after.countries].sort().join() ? [t("rules.writeBlocks", { countries })] : []),
    ...(sameAppliesTo(before, after) ? [] : [t("rules.writeAppliesChanged")]),
  ];
  if (why.length) return [{ verb: "CHANGE", name, detail: why.join(" · ") }]; // not shown: a code
  return [{ verb: "KEEP", name, detail }]; // not shown: a code
}

/** What saving sends: the switch, the countries, and what it applies to. */
function sent(draft: CountriesDraft) {
  return { enabled: draft.enabled, countries: [...draft.countries].sort(), ...appliesToBody(draft) };
}

type Mutate = HouseholdStore["mutate"];

/** Save the draft; resolves to the store's payload (with the saved `rule`), or undefined when it failed. */
export function saveCountriesRule(mutate: Mutate, draft: CountriesDraft, saved: Pick<Rule, "id">, { t }: Words) {
  return mutate((send) => send<{ rule: Rule }>(`/api/v1/rules/${saved.id}`, { method: "PATCH", body: sent(draft) }), {
    feedback: { notice: t("rules.noticeSaved", { rule: t("rules.nameCountries") }) },
  });
}

export function countriesEditorCopy({ t }: Words) {
  return {
    title: t("rules.nameCountries"),
    save: t("rules.save"),
    unsaved: t("rules.unsaved"),
    status: { title: t("rules.statusTitle"), note: t("rules.countriesStatusNote"), label: t("rules.nameCountries") },
    countries: {
      title: t("rules.countriesTitle"),
      note: t("rules.countriesNote"),
      label: t("rules.countriesLabel"),
      search: t("rules.countriesAdd"),
      placeholder: t("rules.countriesSearch"),
      recommended: t("rules.countriesReset"),
      noMatch: t("rules.countriesNoMatch"),
    },
    appliesTo: { title: t("rules.appliesTo"), note: t("rules.countriesAppliesToNote") },
    writes: { title: t("rules.writesTitle"), none: t("rules.writesNone"), note: t("rules.writesNoteOne") },
  };
}
