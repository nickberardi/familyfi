import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { listText } from "@/i18n/format";
import { tableFor } from "@/i18n/tables";
import { ENGLISH } from "@/i18n/english";
import { createWords, type Words } from "@/i18n/words";
import { blockControlCopy, quickSettingsCopy, resumeAnswer, unblockAnswer } from "@/lib/block-switch";
import { timelineHourLabels } from "@/lib/day-timeline";
import { cardNoteLine, cardStateLabel } from "@/lib/display";
import { MODULES, RUNNERS, type VectorFile } from "@/lib/display-vectors";
import { byDeviceName } from "@/lib/device-assign";
import { familyNextWords } from "@/lib/family-next";
import { groupStatus, groupStatusParts } from "@/lib/group-actions";
import { askSheetOptions, groupAskLine } from "@/lib/group-ask";
import { deleteGroupConfirm, familyRoles, groupDetailCopy, groupDetailSub, groupEditCopy, groupEditError, newGroupCopy } from "@/lib/group-form";
import { groupCardCopy, groupPageSummary } from "@/lib/group-page";
import { groupResolverCopy, groupResolverSummary } from "@/lib/group-resolver";
import { addInternetPreset, applyGroupPause, applyRulePause, resumeGroupRules } from "@/lib/group-writes";
import { allowanceEndingNotice, pauseEndingNotice } from "@/lib/pause-ending";
import { pauseSheetBody, pauseSheetOptions, rulePauseSheetOptions, withCustomChoices } from "@/lib/pause-sheet";
import type { Rule } from "@/lib/rules";
import type { Device, Group, GroupAsk } from "@/lib/types";
import { MARKED, outsideMarks, strings, unmarked } from "../helpers/marked-words";

const NY = "America/New_York";
/** Wednesday, 2 PM in New York. */
const NOW = new Date("2026-07-29T18:00:00.000Z");
const UNTIL = "2026-07-30T00:00:00.000Z";
const ASK = { about: "pause", at: NOW.toISOString() } as unknown as GroupAsk;
const ODD = "{{count}} & 50%";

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

function rule(overrides: Partial<Rule> = {}): Rule {
  return {
    id: "r-night",
    name: "Night",
    kind: "internet",
    scope: "group",
    groupIds: ["g1"],
    networkIds: [],
    targetIds: [],
    domains: [],
    countries: [],
    blockPrivateRelay: false,
    openDns: [],
    enabled: true,
    pause: { active: false, until: null, kind: "pause", by: null },
    groupPauses: [],
    mode: "scheduled",
    windows: [{ name: "Night", start: "13:00", end: "20:00", days: [0, 1, 2, 3, 4, 5, 6] }],
    useGeneratedName: false,
    policyNames: [],
    builtIn: null,
    ...overrides,
  } as Rule;
}

const capital = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);
const windowsOf = (rules: Rule[]) => rules.flatMap((item) => (item.windows ?? []).map((window) => ({ ...window, ruleId: item.id, always: false }))) as never;
/** Everything a list of copy says, its functions called with `...args`. */
const said = (copy: object, ...args: unknown[]) => strings(Object.values(copy).map((item) => (typeof item === "function" ? item(...args) : item)));
/** The notices a write shows, without sending it. */
const noticesOf = (write: (mutate: never) => unknown) => {
  const seen: string[] = [];
  write((async (_send: unknown, options?: { feedback?: { notice?: string; action?: { label: string } } }) => {
    seen.push(...strings([options?.feedback?.notice, options?.feedback?.action?.label]));
    return {};
  }) as never);
  return seen;
};

describe("a card's state in words", () => {
  const ends = [null, UNTIL];
  const people = [null, { accountId: null, name: "Nick" }];

  it("has a whole entry for paused, with and without a time and a name", () => {
    const labels = ends.flatMap((until) => people.map((by) => cardStateLabel(group({ suspension: { active: true, until, by } }), [], NY, NOW, ENGLISH)));
    expect(labels).toEqual([
      "All internet paused until resumed",
      "All internet paused by Nick until resumed",
      "All internet paused until 8:00 PM",
      "All internet paused until 8:00 PM by Nick",
    ]);
    const marked = ends.flatMap((until) => people.map((by) => cardStateLabel(group({ suspension: { active: true, until, by } }), [], NY, NOW, MARKED)));
    expect(marked.map(outsideMarks)).toEqual(["", "", "", ""]);
    // One entry says it all; only the time is an entry of its own inside it.
    expect(marked.map((text) => text.split("⟦").length - 1)).toEqual([1, 1, 2, 2]);
  });

  it("has an entry for blocked, allowed and online in the status under a name", () => {
    const night = rule();
    const status = (item: Group, rules: Rule[], words: Words = ENGLISH) => ({ ...groupStatusParts(item, rules, NY, NOW, words), label: groupStatus(item, rules, NY, NOW, words).label });
    const lifted = (until: string | null, by: (typeof people)[number]) => rule({ groupPauses: [{ groupId: "g1", pause: { active: true, until, kind: "pause", by } }] });
    const cases: [Group, Rule[]][] = [
      ...ends.flatMap((until) => people.map((by): [Group, Rule[]] => [group({ suspension: { active: true, until, by } }), []])),
      [group(), [night]],
      ...ends.flatMap((until) => people.map((by): [Group, Rule[]] => [group(), [lifted(until, by)]])),
      [group(), [rule({ windows: [{ name: "Night", start: "21:00", end: "23:00", days: [0, 1, 2, 3, 4, 5, 6] }] } as never)]],
      [group({ internetRuleIds: [] }), []],
    ];
    for (const [item, rules] of cases) {
      const english = status(item, rules);
      const marked = status(item, rules, MARKED);
      expect(marked.badge).toBe(english.badge);
      expect(unmarked(marked.label)).toBe(english.label);
      expect(outsideMarks(marked.label)).not.toMatch(/[a-z]/i);
      expect(capital(unmarked(marked.detail))).toBe(english.detail);
      expect(outsideMarks(marked.detail)).not.toMatch(/[a-z]/i);
    }
    expect(status(...cases[3]!).label).toBe("Blocked until 8:00 PM by Nick");
    expect(status(...cases[1]!).label).toBe("Blocked by Nick until you unblock");
  });

  it("notes a group with no devices", () => {
    expect(cardNoteLine(group({ deviceCount: 0 }), windowsOf([rule()]), undefined, undefined, undefined, ENGLISH)).toBe("No devices · assign one so its rules apply");
    expect([1, 2].map((deviceCount) => cardNoteLine(group({ deviceCount, internetRuleIds: [] }), [], undefined, undefined, undefined, ENGLISH))).toEqual([expect.stringMatching(/^1 device\b/), expect.stringMatching(/^2 devices\b/)]);
  });
});

describe("groups in words", () => {
  it("counts the rules a deletion takes: none, one and two", () => {
    expect([0, 1, 2].map((count) => deleteGroupConfirm({ name: "Sam" }, count, ENGLISH).body)).toEqual([
      "The devices become Unassigned until you assign them. A linked login stays.",
      "The 1 rule only Sam uses is deleted, and its devices become Unassigned until you assign them. A linked login stays.",
      "The 2 rules only Sam uses are deleted, and its devices become Unassigned until you assign them. A linked login stays.",
    ]);
  });

  it("shows a name as it was typed, whatever is in it", () => {
    const odd = group({ name: ODD, deviceCount: 3 });
    expect(deleteGroupConfirm(odd, 2, ENGLISH).title).toBe(`Delete ${ODD}?`);
    expect(deleteGroupConfirm(odd, 2, ENGLISH).body).toContain(`The 2 rules only ${ODD} uses`);
    expect(pauseSheetBody(odd, "pause", [ODD, "iPad", "Kindle"], ENGLISH)).toContain(`${ODD} and 2 other devices lose all internet.`);
    expect(groupStatus(group({ suspension: { active: true, until: UNTIL, by: { accountId: null, name: ODD } } }), [], NY, NOW, ENGLISH).label).toBe(`Blocked until 8:00 PM by ${ODD}`);
    const resumed = resumeAnswer({ group: group({ name: ODD, suspension: { active: false, until: null, by: null } }) } as never, [], NY, NOW, ENGLISH);
    expect(resumed.say).toBe(`Nothing is unblocked for ${ODD}, so there's nothing to resume.`);
  });

  it("tells the choice with no end by the same words on both sides", () => {
    const recent = { label: "For 3 hours", note: "until 5 PM", request: {} as never };
    for (const words of [ENGLISH, MARKED]) {
      const options = pauseSheetOptions(group(), [], "pause", NY, NOW, words);
      const labels = withCustomChoices(options, recent, words).map((choice) => unmarked(choice.label));
      // The remembered choice and the two pickers go before the choice with no end, in every language.
      expect(labels.at(-1)).toBe("Until I unblock");
      expect(labels).toContain("For 3 hours");
    }
  });

  it("names the one device a child asked about, or says there is one", () => {
    const now = (ask: Partial<GroupAsk>, devices?: Device[], words = ENGLISH) => groupAskLine(group({ name: "", ask: { ...ASK, id: "a1", state: "waiting", expiresAt: UNTIL, ...ask } as GroupAsk }), NOW, devices, words);
    const from = { groupId: "g2", name: ODD };
    const ipad = { mac: "m1", name: "$t(area.key)", hostname: null } as Device;
    expect([now({ deviceMac: "m1" }, [ipad]), now({ deviceMac: "m1" }, []), now({ deviceMac: "m1", from }, [])]).toEqual(["Asked to unblock $t(area.key)", "Asked to unblock one device", `${ODD} asked to unblock one device`]);
    expect(outsideMarks(now({ deviceMac: "m1" }, [], MARKED)!)).toBe("");
  });

  it("joins names as the language does", () => {
    const rules = ["Video", "Games", "Social"].map((name, index) => rule({ id: `r${index}`, name, kind: "category", mode: "always", windows: [] } as never));
    expect(unblockAnswer(group({ internetRuleIds: [] }), rules, NY, NOW, ENGLISH).say).toContain(`The ${listText(["“Video”", "“Games”", "“Social”"], ENGLISH)} rules are always on, so they stay on.`);
  });

  it("writes the hours under the bar on the household's clock", () => {
    expect(timelineHourLabels(ENGLISH)).toEqual(["12 AM", "6 AM", "Noon", "6 PM", "12 AM"]);
    expect(timelineHourLabels({ ...ENGLISH, hour12: false })).toEqual(["00:00", "06:00", "12:00", "18:00", "00:00"]);
  });

  it("takes every word of its lists of copy and notices from the language files", async () => {
    const all = (words: Words) => {
      const now = NOW.getTime();
      const soon = now + 4 * 60_000;
      const sam = group();
      const night = rule();
      // The example address and a mode's value are no language's words.
      const edit = { ...groupEditCopy(words), urlPlaceholder: "", dohModes: groupEditCopy(words).dohModes.map((mode) => mode.label) };
      return [
        ...said(quickSettingsCopy(words), 1),
        ...strings(blockControlCopy(words)),
        ...strings(familyNextWords(words)),
        ...said(groupCardCopy(words), "Sam"),
        // Its one sentence holds a link, and comes back in three parts.
        ...said({ ...groupDetailCopy(words), rulesNeedDevice: Object.values(groupDetailCopy(words).rulesNeedDevice).join("") }),
        ...said(edit, "Sam"),
        ...said(newGroupCopy("family", words)),
        ...said(newGroupCopy("things", words)),
        ...familyRoles(words).map((role) => role.label),
        ...said({ ...groupResolverCopy(words), placeholder: "" }, "Sam"),
        groupDetailSub(sam, words),
        ...strings([groupEditError({ name: "", doh: "default", url: "" }, words), groupEditError({ name: "A", doh: "custom", url: "" }, words)]),
        ...strings(deleteGroupConfirm(sam, 2, words)),
        groupPageSummary("family", [group({ suspension: { active: true, until: null, by: null } })], new Set(), words),
        groupPageSummary("things", [], new Set(), words),
        groupResolverSummary(null, words),
        ...[pauseEndingNotice(sam, soon, now, words), allowanceEndingNotice(sam, soon, now, words)].flatMap((notice) => strings([notice?.title, notice?.body])),
        ...noticesOf((mutate) => applyGroupPause(mutate, sam, { until: UNTIL } as never, NY, NOW, words)),
        ...noticesOf((mutate) => applyRulePause(mutate, night, { until: null } as never, NY, NOW, words)),
        ...noticesOf((mutate) => resumeGroupRules(mutate, sam, ["r-night"], { name: "Night", until: null }, words)),
        ...noticesOf((mutate) => addInternetPreset(mutate, sam, { name: "Night", label: "", windows: [] } as never, words)),
      ];
    };
    const marked = all(MARKED);
    expect(marked.length).toBeGreaterThan(90);
    expect(marked.map(unmarked)).toEqual(all(ENGLISH));
    expect(marked.map(outsideMarks).filter((rest) => /[a-z]/i.test(rest))).toEqual([]);
  });
});

describe("a forgotten language", () => {
  it("fails the type check, even after an argument that may be left out", () => {
    // Never called: the type check reads it.
    const forgotten = () => {
      // @ts-expect-error no words
      groupStatus(group(), [], NY, NOW);
      // @ts-expect-error no words
      pauseSheetBody(group(), "pause", ["iPad"]);
      // @ts-expect-error no words
      askSheetOptions(ASK, [], NY, NOW, group());
      // @ts-expect-error no words
      rulePauseSheetOptions(rule(), [], "pause", NY, NOW, "unblock");
      // @ts-expect-error no words
      deleteGroupConfirm(group(), 2);
      // @ts-expect-error no words
      groupPageSummary("family", [], new Set());
      // @ts-expect-error no words, passed straight to a sort
      return ([] as Device[]).sort(byDeviceName);
    };
    expect(forgotten).toBeTypeOf("function");
  });
});

describe("a list of names in a sentence", () => {
  it("lets a language say one name and several differently", () => {
    const table = tableFor("en");
    const forms = { factRulesBlocked: "est bloqué|sont bloqués", factRulesBlockedUntil: "est bloqué|sont bloqués", pageBlocked: "est bloqué|sont bloqués", pageInWindow: "est coupé|sont coupés", pageLimited: "est limité|sont limités" };
    const entries = Object.entries(forms).flatMap(([key, both]) => both.split("|").map((said, index) => [`${key}_${index ? "other" : "one"}`, `${key.startsWith("fact") ? "{{rules}}" : "{{names}}"} ${said}`]));
    const french = createWords("fr", { ...table, groups: { ...table.groups, ...Object.fromEntries(entries) } });
    const block = (id: string, name: string, mode: "always" | "scheduled") =>
      rule({ id, name, kind: "filter", mode, windows: mode === "always" ? [] : [{ name, days: [0, 1, 2, 3, 4, 5, 6], start: "09:00", end: "17:00" }] } as Partial<Rule>);
    const line = (...rules: Rule[]) => groupStatusParts(group({ blockButtonRuleId: "v" } as Partial<Group>), rules, NY, NOW, french).detail;
    expect(line(block("v", "Video", "always"))).toBe("Video est bloqué");
    expect(line(block("v", "Video", "always"), block("w", "Games", "scheduled"))).toBe("Video and Games sont bloqués");
    expect(line(block("w", "Games", "scheduled"))).toBe("Games est bloqué");
    expect(line(block("v", "Video", "scheduled"), block("w", "Games", "scheduled"))).toMatch(/ sont bloqués$/);

    const people = (access: Group["access"], ...names: string[]) => names.map((name) => ({ id: name, kind: "family" as const, name, access }));
    const page = (rows: ReturnType<typeof people>, limited: string[] = []) => groupPageSummary("family", rows, new Set(limited), french);
    expect(page(people("paused", "Ann"))).toBe("Ann est bloqué");
    expect(page(people("paused", "Ann", "Ben"))).toBe("Ann and Ben sont bloqués");
    expect(page(people("blocked", "Ann"))).toBe("Ann est coupé");
    expect(page(people("blocked", "Ann", "Ben"))).toBe("Ann and Ben sont coupés");
    expect(page(people("available", "Ann"), ["Ann"])).toBe("Ann est limité");
    expect(page(people("available", "Ann", "Ben"), ["Ann", "Ben"])).toBe("Ann and Ben sont limités");
  });
});

describe("the display vectors with every entry marked", () => {
  const file = JSON.parse(readFileSync(path.resolve(__dirname, "../fixtures/display-vectors.json"), "utf8")) as VectorFile;
  const { blockSwitch, display, familyNext, groupActions, groupAsk, groupSchedule, pauseSheet, ruleActions, ruleWindows } = MODULES;
  const moved = new Set([blockSwitch, display, familyNext, groupActions, groupAsk, groupSchedule, pauseSheet, ruleActions, ruleWindows].flatMap((module) => Object.keys(module)));
  // withCustomChoices takes choices already in English and finds the one with no end by its words; its own case is above.
  // daysLabel joins the weekday names JavaScript gives for the locale.
  const vectors = file.vectors.filter((vector) => moved.has(vector.fn) && !["withCustomChoices", "daysLabel"].includes(vector.fn));

  // Hundreds of vectors, each drawn twice, so a test for each function they are for.
  it.each([...new Set(vectors.map(({ fn }) => fn))])("says the same English in %s, with nothing outside the marks but what a family typed", (fn) => {
    const loose = new Set<string>();
    for (const vector of vectors.filter((each) => each.fn === fn)) {
      const run = RUNNERS[vector.fn]!;
      const [marked, english] = [MARKED, ENGLISH].map((words) => strings(JSON.parse(JSON.stringify(run(vector.input, words) ?? null))));
      // A line that starts with a fact gives it a capital, which a mark in front of it takes instead.
      expect([vector.name, marked!.map((text) => capital(unmarked(text)))]).toEqual([vector.name, english!.map(capital)]);
      const typed = strings(vector.input).sort((a, b) => b.length - a.length);
      for (const text of marked!) {
        const rest = typed.reduce((left, name) => (name ? left.replaceAll(name, "") : left), outsideMarks(text));
        // One word alone is a code (a badge, a run, a colour, a time, a path): a sentence has a space.
        if (/[a-z]/i.test(rest) && (text.includes("⟦") || /\s/.test(text.trim()))) loose.add(`${vector.fn}: ${text}`);
      }
    }
    expect([...loose]).toEqual([]);
  });
});
