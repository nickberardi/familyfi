import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import {
  CURATED_CATEGORY_SLOTS,
  appRulesForGroup,
  categoryRuleForSlot,
  glyphForAppName,
  parentFacingRuleLabel,
  internetRulesForGroup,
  normalizeDomain,
  type Rule,
} from "@/lib/rules";
import { apps, categories } from "../helpers/filter-values";

function rule(partial: Partial<Rule> & Pick<Rule, "id" | "kind">): Rule {
  return {
    name: "Rule",
    scope: "group",
    groupIds: ["g1"],
    networkIds: [],
    countries: [],
    blockPrivateRelay: false,
    openDns: [],
    enabled: true,
    pause: { active: false, until: null, by: null },
    groupPauses: [],
    mode: "always",
    windows: [],
    useGeneratedName: false,
    policyNames: [],
    builtIn: null,
    ...partial,
  };
}

describe("rules helpers", () => {
  it("exposes the curated slots without Porn", () => {
    expect(CURATED_CATEGORY_SLOTS.map((s) => s.slot)).toEqual([
      "video",
      "social",
      "gaming",
      "vpn",
      "messaging",
    ]);
    expect(CURATED_CATEGORY_SLOTS.map((s) => s.categoryId)).toEqual([4, 24, 8, 11, 0]);
  });

  /**
   * Messaging's DPI id is 0. Every id-keyed lookup has to survive that, because a
   * truthiness test anywhere on this path silently drops the whole slot.
   */
  it("resolves the Messaging slot even though its category id is zero", () => {
    const rules = [rule({ id: "m", kind: "filter", filterValues: categories(0), enabled: true })];
    expect(categoryRuleForSlot(rules, "g1", 0)?.id).toBe("m");
    expect(parentFacingRuleLabel(rules[0], new Map(), ENGLISH)).toBe("Messaging");
  });

  it("resolves category and app rules for a group", () => {
    const rules = [
      rule({ id: "c-off", kind: "filter", filterValues: categories(4), enabled: false }),
      rule({ id: "c", kind: "filter", filterValues: categories(4), enabled: true }),
      rule({ id: "a", kind: "filter", filterValues: apps(100), enabled: false }),
      rule({ id: "other", kind: "filter", groupIds: ["g2"], filterValues: categories(24) }),
      rule({ id: "shared", kind: "internet", groupIds: ["g2", "g1"], mode: "scheduled" }),
    ];
    expect(categoryRuleForSlot(rules, "g1", 4)?.id).toBe("c");
    expect(categoryRuleForSlot(rules, "g1", 24)).toBeUndefined();
    expect(appRulesForGroup(rules, "g1").map((r) => r.id)).toEqual(["a"]);
    expect(internetRulesForGroup(rules, "g1").map((r) => r.id)).toEqual(["shared"]);
    expect(internetRulesForGroup(rules, "g3")).toEqual([]);
  });

  it("parent-facing labels never fall back to raw DPI ids", () => {
    const catalog = new Map([["app:99", "TikTok"]]);
    expect(parentFacingRuleLabel(rule({ id: "1", kind: "filter", filterValues: categories(4) }), catalog, ENGLISH)).toBe("Video");
    expect(parentFacingRuleLabel(rule({ id: "2", kind: "filter", filterValues: apps(99) }), catalog, ENGLISH)).toBe("TikTok");
    // An app the catalog hasn't named yet, and a rule blocking several, go by the rule's name.
    expect(parentFacingRuleLabel(rule({ id: "3", kind: "filter", name: "Chat app", filterValues: apps(12345) }), catalog, ENGLISH)).toBe("Chat app");
    expect(parentFacingRuleLabel(rule({ id: "4", kind: "filter", name: "Kid apps", filterValues: apps(99, 100) }), catalog, ENGLISH)).toBe("Kid apps");
    expect(parentFacingRuleLabel(rule({ id: "5", kind: "filter", name: "", filterValues: apps(12345) }), catalog, ENGLISH)).toBe("App");
    expect(glyphForAppName("TikTok")).toBe("TI");
    expect(glyphForAppName("Kid apps")).toBe("KA");
    expect(glyphForAppName("")).toBe("AP");
  });

  it("normalizes a pasted website to the domain the gateway blocks", () => {
    expect(normalizeDomain("https://www.TikTok.com/foryou?x=1")).toBe("www.tiktok.com");
    expect(normalizeDomain("tiktok.com.")).toBe("tiktok.com");
    expect(normalizeDomain("*.tiktokcdn.com")).toBe("tiktokcdn.com");
    expect(normalizeDomain("example.com:8443/path")).toBe("example.com");
    expect(normalizeDomain("localhost")).toBeNull();
    expect(normalizeDomain("not a domain.com")).toBeNull();
    expect(normalizeDomain("192.0.2.1")).toBeNull();
  });
});
