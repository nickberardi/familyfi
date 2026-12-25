/**
 * What a rule blocks is read from its selections (`filterValues`).
 */
import { describe, expect, it } from "vitest";
import { categoryRulesForSlot, ruleAppIds, ruleCategoryIds, ruleCategoryWebsites, ruleWebsites, type Rule } from "@/lib/rules";
import { apps, categories, websites } from "../helpers/filter-values";

const rule = (over: Partial<Rule>): Rule =>
  ({ id: "rule-1", name: "Rule", kind: "filter", scope: "group", groupIds: ["g1"], enabled: true, mode: "always", useGeneratedName: false, policyNames: [], builtIn: null, pause: { active: false, until: null, by: null }, ...over }) as Rule;

describe("what a rule blocks", () => {
  it("a rule that mixes kinds gives its categories, apps and websites apart", () => {
    const mixed = rule({ filterValues: { FAMILY: true, DPI_CATEGORY_4: true, DPI_CATEGORY_24: true, DPI_APP_20001: true, BLOCKED_WEBSITES: ["one.example"] } });
    expect(ruleCategoryIds(mixed)).toEqual([4, 24]);
    expect(ruleAppIds(mixed)).toEqual([20001]);
    expect(ruleWebsites(mixed)).toEqual(["one.example"]);
  });

  it("an item that is off, or a list that is not a list, counts for nothing", () => {
    const off = rule({ filterValues: { DPI_CATEGORY_4: false, DPI_APP_7: [], BLOCKED_WEBSITES: true } });
    expect([ruleCategoryIds(off), ruleAppIds(off), ruleWebsites(off)]).toEqual([[], [], []]);
  });

  it("each kind of selection counts only for its own", () => {
    expect(ruleCategoryIds(rule({ kind: "filter", filterValues: categories(8) }))).toEqual([8]);
    expect(ruleAppIds(rule({ kind: "filter", filterValues: categories(8) }))).toEqual([]);
    expect(ruleAppIds(rule({ kind: "filter", filterValues: apps(20002) }))).toEqual([20002]);
    expect(ruleWebsites(rule({ kind: "filter", filterValues: websites("two.example") }))).toEqual(["two.example"]);
    expect(ruleWebsites(rule({ kind: "filter", filterValues: apps(1) }))).toEqual([]);
  });

  it("a mixed rule counts for the category it blocks, and brings that category's websites", () => {
    const mixed = rule({ filterValues: { DPI_CATEGORY_4: true, DPI_APP_20001: true } });
    const apps = rule({ id: "rule-2", filterValues: { DPI_APP_20001: true } });
    expect(categoryRulesForSlot([mixed, apps], "g1", 4).map((item) => item.id)).toEqual(["rule-1"]);
    expect(ruleCategoryWebsites(mixed, { video: ["b.example", "a.example"] })).toEqual(["a.example", "b.example"]);
    expect(ruleCategoryWebsites(apps, { video: ["a.example"] })).toEqual([]);
  });
});
