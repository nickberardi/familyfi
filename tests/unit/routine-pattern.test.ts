/**
 * `src/lib/routine-vectors.json` is what a child's phone does with its routine pattern at a moment:
 * the server, the web and FamilyFi Me run `routineStateAt` here, and FamilyFi Me's Swift twin
 * replays the same file. Change the behaviour and the vectors in the same pull request.
 */

import { describe, expect, it } from "vitest";
import vectorFile from "@/lib/routine-vectors.json";
import { anySetting, routinePatternOf, routineStateAt, routineVersion, scheduleSlots, scheduleWakes, withoutExpired, type RoutinePattern, type RoutineSettings, type RoutineState } from "@/lib/routine-pattern";
import type { Rule, GroupRulePause, RulePause } from "@/lib/rules";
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
const notLifted: RulePause = { active: false, until: null, by: null };

function rule(overrides: Partial<Rule>): Rule {
  return {
    id: "bedtime",
    name: "Bedtime",
    kind: "filter",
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
  return { id: "night", name: "Night", mode: "block", counts: { apps: 3, categories: 0, websites: 0 }, ruleIds: ["bedtime"], selection: "bmlnaHQ=", settings: {}, ...overrides };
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

  it("fills each profile's settings from the profile", () => {
    const settings: RoutineSettings = { denyAppInstallation: true, webFilter: { kind: "only", domains: ["khanacademy.org"] } };
    const pattern = routinePatternOf({ group: group(), rules: [rule({})], screenTime: screenTime([profile({ settings })]), now: NOW });
    expect(pattern.profiles.night!.settings).toEqual(settings);
  });

  it("reads a profile from a server before settings as having none", () => {
    const { settings: _none, ...older } = profile({});
    const pattern = routinePatternOf({ group: group(), rules: [rule({})], screenTime: screenTime([older]), now: NOW });
    expect(pattern.profiles.night!.settings).toEqual({});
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

  it("decides a pick by its counts, so a profile read without its pick (as the web's card does) makes the same routines", () => {
    const { selection: _left, ...withoutPick } = profile({});
    const read = routinePatternOf({ group: group(), rules: [rule({})], screenTime: screenTime([withoutPick]), now: NOW });
    const sent = routinePatternOf({ group: group(), rules: [rule({})], screenTime: screenTime([profile({})]), now: NOW });
    expect(read.routines).toEqual(sent.routines);
    expect(read.profiles.night!.selection).toBeNull();
    expect(sent.profiles.night!.selection).toBe("bmlnaHQ=");
  });

  it("leaves out a profile with no pick", () => {
    const empty = [profile({ selection: null, counts: { apps: 0, categories: 0, websites: 0 } }), profile({ id: "none", counts: { apps: 0, categories: 0, websites: 0 } })];
    const pattern = routinePatternOf({ group: group(), rules: [rule({})], screenTime: screenTime(empty), now: NOW });
    expect(pattern.routines).toEqual([]);
    expect(pattern.profiles).toEqual({});
  });

  it("keeps a profile with no pick but a setting on, for its settings only", () => {
    const settingsOnly = [profile({ selection: null, counts: { apps: 0, categories: 0, websites: 0 }, settings: { denySiri: true } }), profile({ id: "web", ruleIds: ["school"], counts: { apps: 0, categories: 0, websites: 0 }, settings: { webFilter: { kind: "adult" } } })];
    const pattern = routinePatternOf({ group: group(), rules: [rule({}), rule({ id: "school", name: "School" })], screenTime: screenTime(settingsOnly), now: NOW });
    expect(pattern.routines.map((routine) => routine.effect)).toEqual([
      { kind: "profile", profileId: "night" },
      { kind: "profile", profileId: "web" },
    ]);
    // No pick: the pattern carries no selection, even one left from an earlier pick.
    expect(pattern.profiles).toEqual({
      night: { id: "night", mode: "block", selection: null, settings: { denySiri: true } },
      web: { id: "web", mode: "block", selection: null, settings: { webFilter: { kind: "adult" } } },
    });
  });

  it("leaves out a profile with no pick whose only setting is “Only these” with no websites", () => {
    const legacy = [profile({ selection: null, counts: { apps: 0, categories: 0, websites: 0 }, settings: { webFilter: { kind: "only", domains: [] } } })];
    const pattern = routinePatternOf({ group: group(), rules: [rule({})], screenTime: screenTime(legacy), now: NOW });
    expect(pattern.routines).toEqual([]);
    expect(pattern.profiles).toEqual({});
  });

  it("anySetting counts a setting on or a web filter that does something", () => {
    expect(anySetting({})).toBe(false);
    expect(anySetting({ webFilter: { kind: "only", domains: [] } })).toBe(false);
    expect(anySetting({ webFilter: { kind: "only", domains: ["khanacademy.org"] } })).toBe(true);
    expect(anySetting({ webFilter: { kind: "adult" } })).toBe(true);
    expect(anySetting({ denyAppInstallation: true })).toBe(true);
  });

  it("leaves out disabled rules, built-in rules and rules for other groups", () => {
    const rules = [rule({ enabled: false }), rule({ id: "quarantine", kind: "internet", builtIn: "quarantine" }), rule({ id: "betsy", kind: "internet", groupIds: ["betsy"] })];
    expect(routinePatternOf({ group: group(), rules, screenTime: screenTime([profile({})]), now: NOW }).routines).toEqual([]);
  });

  it("makes a rule lifted for this group, or for everyone, a lift override with its end", () => {
    const lift = (until: string | null): GroupRulePause => ({ active: true, until, kind: "allow", by: null });
    const pause = (until: string | null): RulePause => ({ active: true, until, by: null });
    const rules = [
      rule({ id: "a", kind: "internet", groupPauses: [{ groupId: "abby", pause: lift(LATER) }] }),
      rule({ id: "b", kind: "internet", pause: pause(null) }),
      rule({ id: "c", kind: "internet", groupPauses: [{ groupId: "betsy", pause: lift(LATER) }] }),
      rule({ id: "d", kind: "internet", groupPauses: [{ groupId: "abby", pause: lift("2027-01-04T14:00:00.000Z") }] }),
      rule({ id: "e", kind: "internet", pause: pause("2027-01-04T20:00:00.000Z"), groupPauses: [{ groupId: "abby", pause: lift(LATER) }] }),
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

function routineAt(ruleId: string, windows: { days: number[]; start: string; end: string }[]): RoutinePattern["routines"][number] {
  return { ruleId, name: ruleId, always: windows.length === 0, windows, effect: { kind: "covered" } };
}
const weekdays = [1, 2, 3, 4, 5];
function patternOf(routines: RoutinePattern["routines"], overrides: RoutinePattern["overrides"] = []): RoutinePattern {
  return { routines, overrides, profiles: {}, always: null };
}

describe("scheduleSlots", () => {
  it("three routines give three slots", () => {
    const pattern = patternOf([
      routineAt("school", [{ days: weekdays, start: "08:00", end: "15:00" }]),
      routineAt("homework", [{ days: weekdays, start: "16:00", end: "18:00" }]),
      routineAt("bedtime", [{ days: [0, 1, 2, 3, 4, 5, 6], start: "21:00", end: "07:00" }]),
    ]);
    expect(scheduleSlots(pattern)).toEqual([
      { name: "familyfi.slot.0800-1500", start: "08:00", end: "15:00" },
      { name: "familyfi.slot.1600-1800", start: "16:00", end: "18:00" },
      { name: "familyfi.slot.2100-0700", start: "21:00", end: "07:00" },
    ]);
  });

  it("shared times share a slot", () => {
    const pattern = patternOf([
      routineAt("a", [{ days: [0, 1], start: "21:00", end: "07:00" }]),
      routineAt("b", [{ days: [2, 3], start: "21:00", end: "07:00" }]),
    ]);
    expect(scheduleSlots(pattern).map((slot) => slot.name)).toEqual(["familyfi.slot.2100-0700"]);
  });

  it("always-on needs none", () => {
    expect(scheduleSlots(patternOf([routineAt("always", [])]))).toEqual([]);
  });
});

describe("scheduleWakes", () => {
  const now = Date.parse("2027-01-09T12:00:00.000Z");
  const empty: RoutinePattern["routines"] = [];

  it("a pause with an end gives a wake at its end", () => {
    const wakes = scheduleWakes(patternOf(empty, [{ kind: "pause", from: null, until: "2027-01-09T18:00:00.000Z" }]), now);
    expect(wakes).toEqual([{ name: "familyfi.once.20270109T1800Z", at: "2027-01-09T18:00:00.000Z" }]);
  });

  it("a break gives a wake at from and at the pause's end", () => {
    const wakes = scheduleWakes(patternOf(empty, [{ kind: "pause", from: "2027-01-09T16:00:00.000Z", until: "2027-01-10T16:00:00.000Z" }]), now);
    expect(wakes).toEqual([
      { name: "familyfi.once.20270109T1600Z", at: "2027-01-09T16:00:00.000Z" },
      { name: "familyfi.once.20270110T1600Z", at: "2027-01-10T16:00:00.000Z" },
    ]);
  });

  it("rounds a wake up to the next whole minute, never down", () => {
    const wakes = scheduleWakes(patternOf(empty, [{ kind: "pause", from: "2027-01-09T16:00:30.000Z", until: null }]), now);
    expect(wakes).toEqual([{ name: "familyfi.once.20270109T1601Z", at: "2027-01-09T16:01:00.000Z" }]);
  });

  it("a lift with until gives a wake", () => {
    const wakes = scheduleWakes(patternOf(empty, [{ kind: "lift", ruleId: "r", until: "2027-01-09T13:30:00.000Z" }]), now);
    expect(wakes).toEqual([{ name: "familyfi.once.20270109T1330Z", at: "2027-01-09T13:30:00.000Z" }]);
  });

  it("past instants and null ends are not wakes", () => {
    const wakes = scheduleWakes(
      patternOf(empty, [
        { kind: "pause", from: null, until: "2027-01-09T12:00:00.000Z" },
        { kind: "pause", from: "2027-01-09T11:00:00.000Z", until: null },
        { kind: "lift", ruleId: "r", until: "2027-01-09T12:00:00.000Z" },
        { kind: "lift", ruleId: "s", until: null },
      ]),
      now,
    );
    expect(wakes).toEqual([]);
  });

  it("the same instant twice gives one wake, sorted by time", () => {
    const wakes = scheduleWakes(
      patternOf(empty, [
        { kind: "lift", ruleId: "a", until: "2027-01-09T15:00:00.000Z" },
        { kind: "lift", ruleId: "b", until: "2027-01-09T14:00:00.000Z" },
        { kind: "pause", from: "2027-01-09T15:00:00.000Z", until: null },
      ]),
      now,
    );
    expect(wakes.map((wake) => wake.at)).toEqual(["2027-01-09T14:00:00.000Z", "2027-01-09T15:00:00.000Z"]);
  });

  it("the cap keeps the soonest 8", () => {
    const overrides = Array.from({ length: 12 }, (_, index): RoutinePattern["overrides"][number] => ({
      kind: "lift",
      ruleId: `r${index}`,
      until: new Date(now + (12 - index) * 3_600_000).toISOString(),
    }));
    const wakes = scheduleWakes(patternOf(empty, overrides), now);
    expect(wakes).toHaveLength(8);
    expect(wakes[0].at).toBe(new Date(now + 3_600_000).toISOString());
    expect(wakes[7].at).toBe(new Date(now + 8 * 3_600_000).toISOString());
  });

  it("a pause's end comes after every wake that blocks, however soon it is, and is the one the cap drops", () => {
    const pause: RoutinePattern["overrides"][number] = { kind: "pause", from: null, until: "2027-01-09T12:30:00.000Z" };
    const hours = Array.from({ length: 8 }, (_, index) => new Date(now + (index + 1) * 3_600_000).toISOString());
    const back: RoutinePattern["overrides"][number] = { kind: "pause", from: hours[0], until: null };
    const lifts = hours.slice(1).map((until, index): RoutinePattern["overrides"][number] => ({ kind: "lift", ruleId: `r${index}`, until }));
    const full = scheduleWakes(patternOf(empty, [pause, back, ...lifts]), now).map((wake) => wake.at);
    expect(full).toEqual(hours);
    const room = scheduleWakes(patternOf(empty, [pause, back, ...lifts.slice(0, 6)]), now).map((wake) => wake.at);
    expect(room).toEqual([...hours.slice(0, 7), pause.until]);
  });
});
