/**
 * `src/lib/routine-vectors.json` is what a child's phone does with its routine pattern at a moment:
 * the server, the web and FamilyFi Me run `routineStateAt` here, and FamilyFi Me's Swift twin
 * replays the same file. Change the behaviour and the vectors in the same pull request.
 */

import { describe, expect, it } from "vitest";
import vectorFile from "@/lib/routine-vectors.json";
import { routinePatternOf, routineStateAt, routineVersion, withoutExpired, type RoutinePattern, type RoutineState } from "@/lib/routine-pattern";
import type { Rule, RulePause } from "@/lib/rules";
import type { ScreenTime, ScreenTimeProfile } from "@/lib/screen-time-profiles";

type Vector = { name: string; about: string; pattern: RoutinePattern; now: string; timeZone: string; expect: RoutineState };
const file = vectorFile as unknown as { version: number; vectors: Vector[] };
const vectors = file.vectors;

describe("routine vectors", () => {
  it("is version 1 with unique names", () => {
    expect(file.version).toBe(1);
    const names = vectors.map((vector) => vector.name);
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
  });

  it.each(vectors.map((vector) => [vector.name, vector] as const))("%s", (_, vector) => {
    expect(routineStateAt(vector.pattern, new Date(vector.now), vector.timeZone)).toEqual(vector.expect);
  });
});

const NOW = new Date("2027-01-04T15:00:00.000Z");
const LATER = "2027-01-04T23:00:00.000Z";
const notLifted: RulePause = { active: false, until: null, kind: "pause", by: null };

function rule(overrides: Partial<Rule>): Rule {
  return {
    id: "bedtime",
    name: "Bedtime",
    kind: "category",
    scope: "group",
    groupIds: ["abby"],
    enabled: true,
    pause: notLifted,
    mode: "scheduled",
    windows: [{ id: "w1", name: "", days: [0, 1, 2, 3, 4, 5, 6], start: "21:00", end: "07:00" }],
    useGeneratedName: false,
    policyNames: [],
    builtIn: null,
    ...overrides,
  };
}

function profile(overrides: Partial<ScreenTimeProfile>): ScreenTimeProfile {
  return { id: "night", name: "Night", mode: "block", counts: { apps: 3, categories: 0, websites: 0 }, ruleIds: ["bedtime"], selection: "bmlnaHQ=", ...overrides };
}

const group = (overrides: Partial<{ suspension: { active: boolean; until: string | null; by: null; resumesAt?: string } }> = {}) => ({
  id: "abby",
  name: "Abby",
  suspension: { active: false, until: null, by: null },
  allowance: { active: false, until: null, by: null },
  ...overrides,
});

const screenTime = (profiles: ScreenTimeProfile[]): ScreenTime => ({ profiles, alwaysAllowed: { counts: { apps: 1, categories: 0, websites: 0 }, selection: "YWx3YXlz" } });

describe("routinePatternOf", () => {
  it("makes a scheduled rule with a picked profile a profile routine with its windows", () => {
    const pattern = routinePatternOf({ group: group(), rules: [rule({})], screenTime: screenTime([profile({})]), now: NOW });
    expect(pattern).toEqual({
      routines: [{ ruleId: "bedtime", name: "Bedtime", always: false, windows: [{ days: [0, 1, 2, 3, 4, 5, 6], start: "21:00", end: "07:00" }], effect: { kind: "profile", profileId: "night" } }],
      overrides: [],
      profiles: { night: { id: "night", mode: "block", selection: "bmlnaHQ=", settings: {} } },
      always: "YWx3YXlz",
    });
  });

  it("makes an internet rule with no profile a covered routine, always on when it has no windows", () => {
    const pattern = routinePatternOf({ group: group(), rules: [rule({ id: "off", name: "Off", kind: "internet", mode: "always", windows: undefined })], screenTime: screenTime([]), now: NOW });
    expect(pattern.routines).toEqual([{ ruleId: "off", name: "Off", always: true, windows: [], effect: { kind: "covered" } }]);
  });

  it("follows the profile on an internet rule that has one", () => {
    const pattern = routinePatternOf({ group: group(), rules: [rule({ kind: "internet" })], screenTime: screenTime([profile({})]), now: NOW });
    expect(pattern.routines[0]!.effect).toEqual({ kind: "profile", profileId: "night" });
  });

  it("leaves out a category rule with no profile", () => {
    expect(routinePatternOf({ group: group(), rules: [rule({})], screenTime: screenTime([]), now: NOW }).routines).toEqual([]);
    expect(routinePatternOf({ group: group(), rules: [rule({})], screenTime: undefined, now: NOW })).toMatchObject({ routines: [], profiles: {}, always: null });
  });

  it("leaves out a profile with no pick", () => {
    const empty = [profile({ selection: null }), profile({ id: "none", counts: { apps: 0, categories: 0, websites: 0 } })];
    const pattern = routinePatternOf({ group: group(), rules: [rule({})], screenTime: screenTime(empty), now: NOW });
    expect(pattern.routines).toEqual([]);
    expect(pattern.profiles).toEqual({});
  });

  it("leaves out disabled rules, built-in rules and rules for other groups", () => {
    const rules = [rule({ enabled: false }), rule({ id: "quarantine", kind: "internet", builtIn: "quarantine" }), rule({ id: "betsy", kind: "internet", groupIds: ["betsy"] })];
    expect(routinePatternOf({ group: group(), rules, screenTime: screenTime([profile({})]), now: NOW }).routines).toEqual([]);
  });

  it("makes a rule lifted for this group, or for everyone, a lift override with its end", () => {
    const lift = (until: string | null): RulePause => ({ active: true, until, kind: "allow", by: null });
    const rules = [
      rule({ id: "a", kind: "internet", groupPauses: [{ groupId: "abby", pause: lift(LATER) }] }),
      rule({ id: "b", kind: "internet", pause: lift(null) }),
      rule({ id: "c", kind: "internet", groupPauses: [{ groupId: "betsy", pause: lift(LATER) }] }),
      rule({ id: "d", kind: "internet", groupPauses: [{ groupId: "abby", pause: lift("2027-01-04T14:00:00.000Z") }] }),
      rule({ id: "e", kind: "internet", pause: lift("2027-01-04T20:00:00.000Z"), groupPauses: [{ groupId: "abby", pause: lift(LATER) }] }),
    ];
    expect(routinePatternOf({ group: group(), rules, screenTime: screenTime([]), now: NOW }).overrides).toEqual([
      { kind: "lift", ruleId: "a", until: LATER },
      { kind: "lift", ruleId: "b", until: null },
      { kind: "lift", ruleId: "e", until: LATER },
    ]);
  });

  it("makes a group pause a pause override, and ignores one already over", () => {
    const paused = group({ suspension: { active: true, until: LATER, by: null } });
    expect(routinePatternOf({ group: paused, rules: [], screenTime: undefined, now: NOW }).overrides).toEqual([{ kind: "pause", from: null, until: LATER }]);
    const over = group({ suspension: { active: true, until: "2027-01-04T14:00:00.000Z", by: null } });
    expect(routinePatternOf({ group: over, rules: [], screenTime: undefined, now: NOW }).overrides).toEqual([]);
  });

  it("makes a pause on a break a pause from when the break ends", () => {
    const resumesAt = "2027-01-04T16:00:00.000Z";
    const onBreak = group({ suspension: { active: false, until: LATER, by: null, resumesAt } });
    const pattern = routinePatternOf({ group: onBreak, rules: [], screenTime: undefined, now: NOW });
    expect(pattern.overrides).toEqual([{ kind: "pause", from: resumesAt, until: LATER }]);
    expect(routineStateAt(pattern, NOW, "America/New_York").covered).toBe(false);
    expect(routineStateAt(pattern, new Date(resumesAt), "America/New_York")).toMatchObject({ covered: true, on: [{ kind: "pause", until: LATER }] });
    const open = group({ suspension: { active: false, until: null, by: null, resumesAt } });
    expect(routinePatternOf({ group: open, rules: [], screenTime: undefined, now: NOW }).overrides).toEqual([{ kind: "pause", from: resumesAt, until: null }]);
  });

  it("leaves out a scheduled rule with no windows, which never turns on", () => {
    expect(routinePatternOf({ group: group(), rules: [rule({ kind: "internet", windows: [] })], screenTime: undefined, now: NOW }).routines).toEqual([]);
  });

  it("orders routines by rule so the same rules make the same pattern", () => {
    const rules = [rule({ id: "z", kind: "internet" }), rule({ id: "a", kind: "internet" })];
    const pattern = routinePatternOf({ group: group(), rules, screenTime: undefined, now: NOW });
    expect(pattern.routines.map((routine) => routine.ruleId)).toEqual(["a", "z"]);
    expect(routineVersion(pattern)).toBe(routineVersion(routinePatternOf({ group: group(), rules: [...rules].reverse(), screenTime: undefined, now: NOW })));
  });
});

describe("withoutExpired", () => {
  it("drops overrides whose end has passed and keeps open ones", () => {
    const pattern = vectors.find((vector) => vector.name === "pause-covers")!.pattern;
    const mixed: RoutinePattern = { ...pattern, overrides: [...pattern.overrides, { kind: "lift", ruleId: "school", until: null }, { kind: "lift", ruleId: "bedtime", until: "2027-01-04T12:00:00.000Z" }] };
    expect(withoutExpired(mixed, NOW).overrides).toEqual([pattern.overrides[0], { kind: "lift", ruleId: "school", until: null }]);
    expect(withoutExpired(mixed, new Date(LATER)).overrides).toEqual([{ kind: "lift", ruleId: "school", until: null }]);
  });
});

describe("routineVersion", () => {
  it("ignores key order and changes with the pattern", () => {
    const pattern = vectors[0]!.pattern;
    const reordered = JSON.parse(JSON.stringify({ always: pattern.always, profiles: pattern.profiles, overrides: pattern.overrides, routines: pattern.routines })) as RoutinePattern;
    expect(routineVersion(reordered)).toBe(routineVersion(pattern));
    expect(routineVersion(pattern)).toMatch(/^\d+\.[0-9a-z]+$/);
    expect(routineVersion({ ...pattern, always: null })).not.toBe(routineVersion(pattern));
  });
});
