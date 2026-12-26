import { describe, expect, it } from "vitest";

import { countryNames } from "../../scripts/i18n/countries.mjs";
import { WEB_AREAS } from "@/i18n/areas";
import de from "@/i18n/de/countries.json";
import { ENGLISH, ENGLISH_TABLE } from "@/i18n/english";
import { say, messageText } from "@/i18n/message";
import { FILES, wordsFor } from "@/i18n/tables";
import { windowSign } from "@/lib/ask-alert";
import { checkupCopy } from "@/lib/checkup";
import { countriesSummary, COUNTRY_CODES } from "@/lib/countries";
import { knownName } from "@/lib/known-names";
import { catalogLabel, internetRulePresets, parentFacingRuleLabel, ruleBlocksLabel, ruleName, type Rule } from "@/lib/rules";
import { existingSuggestedRules, SCHEDULE_SUGGESTIONS, suggestedRuleId } from "@/lib/setup";

const GERMAN = wordsFor("de", false);
const entries = Object.entries(FILES.de!).flatMap(([area, table]) => Object.entries(table).map(([key, text]) => [`${area}.${key}`, text] as const));
const rule = (fields: Partial<Rule>) => ({ id: "r1", name: "Late", kind: "category", scope: "group", groupIds: ["g1"], targetIds: [], builtIn: null, ...fields }) as Rule;

describe("German", () => {
  it("has every area the web and the server write", () => {
    expect([...WEB_AREAS, "errors"].filter((area) => !FILES.de![area])).toEqual([]);
  });

  it("speaks to the reader as du", () => {
    // Not even for "they" or "their" at the start of a sentence, which reads as the address.
    expect(entries.filter(([, text]) => /\b(Sie|Ihr|Ihre|Ihrer|Ihren|Ihrem|Ihres|Ihnen)\b/.test(text)).map(([key]) => key)).toEqual([]);
  });

  it("quotes with „ and “, and names no one with a star or a colon", () => {
    // A command or a value inside a sentence keeps its own marks.
    expect(entries.filter(([, text]) => /["”]|(^|[^„\p{L}])“/u.test(text.replace(/„[^“]*“/g, ""))).map(([key]) => key)).toEqual([]);
    expect(entries.filter(([, text]) => /\p{L}[*:](in|innen)\b/u.test(text)).map(([key]) => key)).toEqual([]);
  });
});

describe("a rule saved in one language and read in another", () => {
  const suggested = SCHEDULE_SUGGESTIONS.flatMap((suggestion) => suggestion.rules);

  it("is still the suggestion setup made", () => {
    for (const { id, name } of suggested) for (const words of [ENGLISH, GERMAN]) expect(suggestedRuleId(words.t(name)), words.t(name)).toBe(id);
    // Setup run again in English over a household set up in German, and the other way round, makes no second rule.
    for (const words of [ENGLISH, GERMAN]) {
      const saved = suggested.map(({ id, name }) => rule({ id: `saved-${id}`, name: words.t(name), kind: "internet", mode: "scheduled" }));
      expect(Object.keys(existingSuggestedRules(saved)).sort()).toEqual(suggested.map(({ id }) => id).sort());
    }
  });

  it("keeps its sign and its preset", () => {
    expect(GERMAN.t("rules.presetBedtime")).not.toBe(ENGLISH.t("rules.presetBedtime"));
    expect(windowSign(GERMAN.t("rules.presetBedtime"))).toBe(windowSign("Bedtime"));
    const presets = (words: typeof ENGLISH) => ["child", "teen"].flatMap((familyRole) => internetRulePresets({ kind: "family", familyRole }, words).map((preset) => preset.name));
    expect(presets(GERMAN)).not.toEqual(presets(ENGLISH));
    expect(presets(GERMAN).map(knownName)).toEqual(presets(ENGLISH).map(knownName));
    expect(presets(GERMAN).map(knownName)).not.toContain(null);
  });
});

describe("names FamilyFi stores in English", () => {
  it("shows a built-in rule by its German name, and a family's own as typed", () => {
    expect(ruleName({ name: "Quarantine", builtIn: "quarantine" }, GERMAN)).toBe("Quarantäne");
    expect(ruleName({ name: "Lock DNS", builtIn: "dns" }, GERMAN)).toBe("DNS-Schutz");
    expect(ruleName({ name: "Quarantine", builtIn: null }, GERMAN)).toBe("Quarantine");
  });

  it("does so in Checkup, which knows a rule by its id", () => {
    const drift = (id: string, name: string) => ({ rule: { id, name }, putBack: false, seenAt: "2026-12-25T12:00:00Z", changes: [] });
    const title = (id: string, name: string, words = GERMAN) => checkupCopy({ check: "gateway_drift", details: { drift: drift(id, name) } }, words);
    for (const [id, name, german] of [["quarantine", "Quarantine", "Quarantäne"], ["dns", "Lock DNS", "DNS-Schutz"], ["countries", "Block countries", "Länder blockieren"]] as const) {
      const copy = title(id, name);
      expect([copy.title, copy.seen, ...copy.fix].filter((text) => text.includes(name))).toEqual([]);
      expect(copy.title).toContain(german);
      expect(title(id, name, ENGLISH).title).toContain(name);
      const computer = checkupCopy({ check: "familyfi_computer", details: { rules: [{ id, name }] } }, GERMAN);
      expect(computer.seen).toContain(german);
      expect(computer.show!.label).toContain(german);
    }
    expect(title("r1", "Quarantine").title).toContain("Quarantine");
  });

  it("shows the gateway's Adult category as FamilyFi's own, and its other names as they are", () => {
    const names = new Map([["category:22", "Adult"], ["category:28", "TopSites-Adult"], ["app:5", "Adult"]]);
    const blocks = (fields: Partial<Rule>, words = GERMAN) => ruleBlocksLabel(rule(fields), names, words);
    expect(blocks({ targetIds: [22, 28] })).toContain("Erotik, TopSites-Adult");
    expect(blocks({ targetIds: [22] }, ENGLISH)).toContain("Adult");
    // An app's name is its maker's.
    expect(blocks({ kind: "app", targetIds: [5] })).toContain("Adult");
    expect(parentFacingRuleLabel(rule({ targetIds: [22] }), names, GERMAN)).toBe("Erotik");
    expect(parentFacingRuleLabel(rule({ kind: "app", targetIds: [5] }), names, GERMAN)).toBe("Adult");
    expect(catalogLabel("category", 22, new Map([[22, "Adult"]]), GERMAN)).toBe("Erotik");
    expect(catalogLabel("app", 22, new Map([[22, "Adult"]]), GERMAN)).toBe("Adult");
  });
});

describe("a network Checkup has no name for", () => {
  it("reads right in a sentence and in a menu's path", () => {
    const copy = checkupCopy({ check: "dns_override", details: {} }, GERMAN);
    expect(copy.seen).toContain("im Netzwerk ohne Namen");
    expect(copy.fix[0]).toContain("Networks → dieses Netzwerk →");
  });
});

describe("countries", () => {
  it("go by the names a German reader knows", () => {
    const { t } = GERMAN;
    expect((["KP", "US", "TR", "GB", "NL", "CZ", "HK", "MO", "CV", "BN"] as const).map((code) => t(`countries.${code}`))).toEqual([
      "Nordkorea", "Vereinigte Staaten", "Türkei", "Vereinigtes Königreich", "Niederlande", "Tschechien", "Hongkong", "Macau", "Kap Verde", "Brunei",
    ]);
    expect(countriesSummary(["CN", "CU", "IR", "KP", "RU", "SY"], undefined, GERMAN)).toMatch(/^Nordkorea, Iran, China und 3 weitere/);
  });

  it("are written by the script for every code, each with a name of its own", () => {
    const names = countryNames("de");
    expect(Object.keys(names).sort()).toEqual([...COUNTRY_CODES].sort());
    expect(Object.keys(de)).toEqual(Object.keys(names));
    expect(new Set(Object.values(de)).size).toBe(COUNTRY_CODES.length);
    expect(() => countryNames("de", "/nowhere")).toThrow();
  });
});

describe("the server's sentences", () => {
  it("read on around a value that stays English", () => {
    const problem = "POSTGRES_PASSWORD is not set.";
    expect(messageText(say("errors.misconfigured", { problem }), GERMAN)).toBe(
      `In der Datei .env fehlen Einstellungen, die FamilyFi braucht. Meldung des Servers: „${problem}“ Korrigiere .env und starte den Server neu.`,
    );
  });

  it("are German, but for the few that read the same", () => {
    const english = ENGLISH_TABLE.errors as Record<string, string>;
    expect(Object.entries(FILES.de!.errors!).filter(([key, text]) => english[key] === text)).toEqual([]);
  });
});
