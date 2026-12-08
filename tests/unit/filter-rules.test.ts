import { describe, expect, it } from "vitest";
import {
  appPick, catalogSections, categoryPick, focusedRuleNudge, meetRequirements, overlapWarnings, pickAppId, pickCategoryId,
  requirementProblem, ruleItems, ruleParts, ruleVersion, separatesGroups, sharedProfileWarning, SITES_ALLOW, SITES_DENY,
  unmetRequirements, type FilterCatalogItem,
} from "@/lib/filter-rules";

const why = "UniFi needs basic filtering on to block websites.";
const catalog: FilterCatalogItem[] = [
  { key: "FAMILY", area: "parental", name: "Basic filtering" },
  { key: "ADULT", area: "parental", name: "Adult", sensitive: true, overlaps: ["GAMBLING"] },
  { key: "GAMBLING", area: "parental", name: "Gambling", overlaps: ["ADULT"] },
  { key: "slot:video", area: "more", name: "Video" },
  { key: SITES_DENY, area: "websites", name: "Always block", requires: { anyOf: ["FAMILY"], default: "FAMILY", why } },
  { key: SITES_ALLOW, area: "websites", name: "Always allow", requires: { anyOf: ["FAMILY"], default: "FAMILY", why } },
];
const rule = (picks: string[], sitesDeny: string[] = [], sitesAllow: string[] = []) => ({ picks, sitesDeny, sitesAllow });

describe("picks", () => {
  it("names a curated category by its slot and any other by its DPI id, and reads both back", () => {
    expect(categoryPick(4)).toBe("slot:video");
    expect(categoryPick(13)).toBe("dpi:13");
    expect(appPick(9)).toBe("app:9");
    expect([pickCategoryId("slot:video"), pickCategoryId("dpi:13"), pickCategoryId("slot:nope"), pickCategoryId("ADULT")]).toEqual([4, 13, null, null]);
    expect([pickAppId("app:9"), pickAppId("dpi:9")]).toEqual([9, null]);
  });

  it("splits any rule into what it blocks", () => {
    expect(ruleParts({ kind: "category", targetIds: [8, 4, 4] }).categoryIds).toEqual([4, 8]);
    expect(ruleParts({ kind: "app", targetIds: [3] }).appIds).toEqual([3]);
    expect(ruleParts({ kind: "domain", domains: ["a.com"] }).domains).toEqual(["a.com"]);
    expect(ruleParts({ kind: "internet" })).toEqual({ categoryIds: [], appIds: [], domains: [], content: [], allow: [] });
    expect(ruleParts({ kind: "filter", picks: ["slot:video", "app:3", "ADULT"], sitesDeny: ["a.com"], sitesAllow: ["b.com"] })).toEqual({ categoryIds: [4], appIds: [3], domains: ["a.com"], content: ["ADULT"], allow: ["b.com"] });
    expect(ruleParts({ kind: "filter" }).content).toEqual([]);
  });

  it("calls only a filter rule v2", () => {
    expect(["filter", "category", "app", "domain", "internet"].map(ruleVersion)).toEqual([2, 1, 1, 1, 1]);
    expect(ruleItems(rule(["ADULT"], ["a.com"], ["b.com"]))).toEqual(["ADULT", SITES_DENY, SITES_ALLOW]);
  });
});

describe("the editor", () => {
  it("draws only sections the catalog fills, in order", () => {
    expect(catalogSections(catalog).map((section) => [section.area, section.items.length])).toEqual([["parental", 3], ["more", 1], ["websites", 2]]);
  });

  it("names an unmet requirement once, and turns it on", () => {
    const unmet = unmetRequirements(rule([], ["a.com"], ["b.com"]), catalog);
    expect(unmet).toEqual([{ for: SITES_DENY, forName: "Websites", default: "FAMILY", defaultName: "Basic filtering", why }]);
    expect(unmetRequirements(rule(["FAMILY"], ["a.com"]), catalog)).toEqual([]);
    expect(unmetRequirements(rule(["unknown"]), catalog)).toEqual([]);
    expect(meetRequirements(rule([], ["a.com"]), catalog)).toEqual({ picks: ["FAMILY"], added: ["FAMILY"] });
    expect(requirementProblem(unmet[0]!)).toEqual({ title: "Websites aren’t being blocked", text: `${why} Nothing was changed without you.`, action: "Turn it on" });
    expect(requirementProblem({ ...unmet[0]!, for: SITES_ALLOW }).title).toBe("Allowed websites aren’t being opened");
    expect(requirementProblem({ ...unmet[0]!, for: "X", forName: "Video" }).title).toBe("Video isn’t being blocked");
  });

  it("warns once per overlapping pair", () => {
    expect(overlapWarnings(["ADULT", "GAMBLING", "slot:video"], catalog)).toEqual([{ a: "ADULT", b: "GAMBLING", text: "Adult and Gambling share some websites. Lifting one for a while may not fully open it." }]);
    expect(overlapWarnings(["ADULT"], catalog)).toEqual([]);
  });

  it("nudges toward focused rules once a rule is broad", () => {
    expect(focusedRuleNudge(rule(["a", "b"]))).toBeNull();
    expect(focusedRuleNudge(rule(["a", "b", "c", "d", "e", "f"]))).toContain("Smaller rules");
  });

  it("flags a shared profile before saving", () => {
    const groups = [{ id: "a", name: "Kids" }, { id: "b", name: "Teens" }];
    const device = { identity: "device" as const, scope: { group: true } };
    const shared = { identity: "household" as const, scope: { group: false } };
    expect(separatesGroups(device)).toBe(true);
    expect(sharedProfileWarning(device, groups, groups)).toBeNull();
    expect(sharedProfileWarning(shared, [], groups)).toBeNull();
    expect(sharedProfileWarning(shared, [groups[0]!], groups)).toContain("Teens share the same settings");
    expect(sharedProfileWarning(shared, groups, groups)).toBe("Your filter can’t treat Kids, Teens separately, so time off can’t be given to one child alone.");
  });
});
