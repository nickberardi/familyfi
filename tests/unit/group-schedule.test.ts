import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { tableFor } from "@/i18n/tables";
import { createWords, type Words } from "@/i18n/words";
import { groupScheduleRuleRows, groupScheduleRules, groupScheduleToday } from "@/lib/group-schedule";
import type { Rule } from "@/lib/rules";
import type { Group } from "@/lib/types";
import { apps, categories } from "../helpers/filter-values";

function group(overrides: Partial<Group> = {}): Group {
  return {
    id: "g1",
    kind: "family",
    name: "Sam",
    monogram: "S",
    familyRole: "teen",
    deviceCount: 2,
    suspension: { active: false, until: null, by: null },
    allowance: { active: false, until: null, by: null },
    internetRuleIds: ["r-night"],
    dohOverrideUrl: null,
    access: "available",
    ...overrides,
  };
}

function rule(overrides: Partial<Rule>): Rule {
  return {
    id: "r",
    name: "Rule",
    kind: "filter",
    scope: "group",
    groupIds: ["g1"],
    networkIds: [],
    countries: [],
    blockPrivateRelay: false,
    openDns: [],
    enabled: true,
    pause: { active: false, until: null, by: null },
    groupPauses: [],
    mode: "scheduled",
    windows: [],
    useGeneratedName: false,
    policyNames: [],
    builtIn: null,
    ...overrides,
  };
}

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const TZ = "America/New_York";
// Thursday 4:30 PM in New York: Homework is blocking.
const NOW = new Date("2026-10-15T20:30:00Z");
const video = rule({ id: "r-video", name: "Streaming TV", filterValues: categories(4), windows: [{ id: "v1", name: "", days: EVERY_DAY, start: "07:00", end: "08:00" }, { id: "v2", name: "", days: EVERY_DAY, start: "20:00", end: "22:00" }] });
const social = rule({ id: "r-social", name: "School day", filterValues: categories(24), windows: [{ id: "s1", name: "", days: [1, 2, 3, 4, 5], start: "08:00", end: "15:00" }] });
const homework = rule({ id: "r-homework", name: "Homework", filterValues: categories(4, 24), windows: [{ id: "h1", name: "", days: EVERY_DAY, start: "16:00", end: "18:00" }] });
const night = rule({ id: "r-night", name: "Overnight", kind: "internet", windows: [{ id: "n1", name: "Overnight", days: EVERY_DAY, start: "22:00", end: "07:00" }] });
const all = [video, social, homework, night];

describe("group schedule", () => {
  it("lower-cases a lift's time on the bar in English only", () => {
    const lifted = { ...homework, pause: { active: true, until: "2026-10-16T01:00:00Z", kind: "pause" as const, by: null } };
    const source = (words: Words) => groupScheduleToday(group(), [lifted], TZ, NOW, words).bands[0]!.source;
    expect(source(ENGLISH)).toBe("Homework rule · paused for everyone until 9:00 pm");
    expect(source(createWords("en-GB", tableFor("en")))).toBe("Homework rule · paused for everyone until 9:00 pm");
    expect(source(createWords("de", tableFor("en")))).toBe("Homework rule · paused for everyone until 9:00 PM");
  });

  it("calls every rule by its own name, never the categories inside it, and keeps the internet blue", () => {
    const scheduled = groupScheduleRules(group(), all);
    expect(scheduled.map(({ rule, title, tone }) => [rule.id, title, tone])).toEqual([
      ["r-video", "Streaming TV", 0],
      ["r-social", "School day", 1],
      ["r-homework", "Homework", 2],
      ["r-night", "Overnight", null],
    ]);
  });

  it("lists today's windows in the order they start, marking the one blocking now", () => {
    const { rows, bands } = groupScheduleToday(group(), all, TZ, NOW, ENGLISH);
    expect(rows.map((row) => [row.title, row.detail, row.state])).toEqual([
      ["Streaming TV", "blocked 7 AM–8 AM", null],
      ["School day", "blocked 8 AM–3 PM", null],
      ["Homework", "blocked 4 PM–6 PM", "Now"],
      ["Streaming TV", "blocked 8 PM–10 PM", null],
      ["Overnight", "no internet 10 PM–7 AM", null],
    ]);
    expect(rows.find((row) => row.live)?.ruleId).toBe("r-homework");
    expect(bands.filter((band) => band.kind === "window").every((band) => band.tone === undefined)).toBe(true);
    expect(bands.find((band) => band.label === "Homework blocked")?.tone).toBe(2);
  });

  it("lists rules that block always but leaves them off the bar", () => {
    const tiktok = rule({ id: "r-tiktok", name: "No TikTok", kind: "filter", filterValues: apps(9), mode: "always", windows: [] });
    const grounded = rule({ id: "r-grounded", name: "Grounded", kind: "internet", mode: "always", windows: [] });
    const { rows, bands } = groupScheduleToday(group(), [tiktok, grounded, night], TZ, NOW, ENGLISH);
    expect(rows.map((row) => [row.ruleId, row.detail, row.state])).toEqual([
      ["r-tiktok", "blocked all day", "Now"],
      ["r-grounded", "no internet all day", "Now"],
      ["r-night", "no internet 10 PM–7 AM", null],
    ]);
    expect(bands.map((band) => band.label)).toEqual(["Overnight", "Overnight"]);
    expect(groupScheduleRuleRows(group(), [tiktok, grounded, night], TZ, NOW, ENGLISH).map((row) => [row.ruleId, row.times])).toEqual([
      ["r-tiktok", "all day"],
      ["r-grounded", "all day"],
      ["r-night", "10 PM–7 AM"],
    ]);
  });

  it("dims a rule lifted for the group and says how", () => {
    const paused = { ...homework, groupPauses: [{ groupId: "g1", pause: { active: true, until: "2026-10-15T22:00:00Z", kind: "pause" as const, by: null } }] };
    const { rows, bands } = groupScheduleToday(group(), [video, social, paused, night], TZ, NOW, ENGLISH);
    const row = rows.find((item) => item.ruleId === "r-homework");
    expect(row).toMatchObject({ live: false, state: "Paused until 6:00 PM" });
    expect(bands.find((band) => band.label.startsWith("Homework"))?.dim).toBe(true);
  });

  it("lists each rule once on the details page with its times, days and Pause", () => {
    const rows = groupScheduleRuleRows(group(), all, TZ, NOW, ENGLISH);
    expect(rows.map((row) => [row.title, row.times, row.state])).toEqual([
      ["Streaming TV", "7 AM–8 AM, 8 PM–10 PM", null],
      ["School day", "8 AM–3 PM · Mon–Fri", null],
      ["Homework", "4 PM–6 PM", "Now"],
      ["Overnight", "10 PM–7 AM", null],
    ]);
    expect(rows[2]?.action?.run).toBe("pause");
  });
});
