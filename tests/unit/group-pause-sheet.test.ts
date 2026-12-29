import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { deviceSheet } from "@/lib/device-block-writes";
import { groupSheet, type GroupPauseSheetTarget } from "@/lib/group-pause-sheet";
import { householdTimezone } from "@/lib/household-state";
import { pauseSheetBody, pauseSheetCustom, pauseSheetOptions, pauseSheetTitle, withCustomChoices } from "@/lib/pause-sheet";
import type { Rule } from "@/lib/rules";
import type { Device, DeviceOverride, Group } from "@/lib/types";

const group = {
  id: "group-child",
  kind: "family",
  name: "A child",
  monogram: null,
  familyRole: "child",
  deviceCount: 2,
  suspension: { active: false, until: null, by: null },
  allowance: { active: false, until: null, by: null },
  internetRuleIds: [],
  access: "available",
  dohOverrideUrl: null,
} as Group;

describe("group pause sheet", () => {
  it("names the group's own devices and offers the choices for now", () => {
    const now = new Date("2026-09-28T16:00:00Z");
    const devices = [
      { groupId: "group-child", hostname: "A tablet" },
      { groupId: "other", hostname: "Someone else's phone" },
      { groupId: "group-child", hostname: null },
    ];
    const { title, body, options } = groupSheet(group, [], devices, { kind: "block", mode: "pause" }, "America/New_York", now, undefined, undefined, ENGLISH);
    expect({ title, body, options }).toEqual({
      title: pauseSheetTitle(group, "pause", ENGLISH),
      body: pauseSheetBody(group, "pause", ["A tablet", ""], ENGLISH),
      options: pauseSheetOptions(group, [], "pause", "America/New_York", now, ENGLISH),
    });
  });
});

describe("group pause sheet with a custom choice", () => {
  it("offers the device's last custom choice and applies a picked one", () => {
    const now = new Date("2026-09-28T16:00:00Z");
    const recent = { kind: "for", minutes: 180 } as const;
    const sheet = groupSheet(group, [], [], { kind: "block", mode: "pause" }, "America/New_York", now, recent, undefined, ENGLISH);
    expect(sheet.choices).toEqual(withCustomChoices(sheet.options, pauseSheetCustom(group, recent, "pause", "America/New_York", now, ENGLISH), ENGLISH));
    expect(sheet.choices[0]).toMatchObject({ label: "For 3 hours" });
    expect(sheet.custom({ kind: "until", clock: "21:00" })).toEqual(pauseSheetCustom(group, { kind: "until", clock: "21:00" }, "pause", "America/New_York", now, ENGLISH));
  });
});

describe("household time zone", () => {
  it("is the household's, or New York's before it loads", () => {
    expect(householdTimezone({ timezone: "Europe/London" })).toBe("Europe/London");
    expect(householdTimezone(null)).toBe("America/New_York");
  });
});

describe("one device's sheet", () => {
  const TZ = "America/New_York";
  // Thursday 24 December 2026, 2:00 PM in New York.
  const NOW = new Date("2026-12-24T19:00:00Z");
  const THREE = "2026-12-24T20:00:00.000Z";
  const FOUR = "2026-12-24T21:00:00.000Z";
  const SIX = "2026-12-24T23:00:00.000Z";
  const by = { accountId: "a1", name: "Nick" };

  const rule = (id: string, name: string, kind: Rule["kind"], hours?: [string, string]): Rule => ({
    id,
    name,
    kind,
    scope: "group",
    groupIds: [group.id],
    enabled: true,
    pause: { active: false, until: null, by: null },
    ...(hours ? { mode: "scheduled", windows: [{ id: "w", name: "", days: [0, 1, 2, 3, 4, 5, 6], start: hours[0], end: hours[1] }] } : { mode: "always" }),
    useGeneratedName: false,
    policyNames: [],
    builtIn: null,
  });
  const homework = rule("r-homework", "Homework", "internet", ["13:00", "17:30"]);
  const gaming = rule("r-gaming", "Gaming", "filter", ["13:00", "15:30"]);
  const adult = rule("r-adult", "Adult content", "filter");

  const named = (name: string, kind: Group["kind"] = "family", until?: string | null): Group => ({ ...group, name, kind, ...(until === undefined ? {} : { suspension: { active: true, until, by } }) });
  const device = (name: string, ...overrides: DeviceOverride[]) => ({ mac: "02:00:00:00:00:01", hostname: "host", name, groupId: group.id, ...(overrides.length ? { overrides } : {}) }) as Device;
  const row = (ruleId: string, kind: DeviceOverride["kind"], until: string): DeviceOverride => ({ ruleId, kind, until, by });
  const sheet = (item: Device, of: Group, target: GroupPauseSheetTarget, rules: Rule[] = []) => deviceSheet(item, of, rules, target, TZ, NOW, undefined, ENGLISH);
  const lines = (choices: { label: string; note: string }[]) => choices.map(({ label, note }) => `${label} | ${note}`);

  const block = { kind: "block", mode: "pause" } as const;
  const unblock = { kind: "unblock", mode: "pause" } as const;
  const oneRule: GroupPauseSheetTarget = { kind: "rule", ruleIds: ["r-adult"], name: "Adult content", mode: "pause", wording: "unblock" };
  const longer = <T extends GroupPauseSheetTarget>(target: T): T => ({ ...target, mode: "extend" });
  const PICKERS = ["For… | choose how long", "Until… | choose a time"];

  it.each<[string, Device, Group, GroupPauseSheetTarget, string, string, string]>([
    ["Block, for a person", device("Abby’s iPhone"), named("Abby"), block, "Block", "Block all internet for Abby’s iPhone?", "Only this device loses all internet. The rest of Abby’s devices stay as they are. Cellular data is not affected."],
    ["Block, for things", device("Nintendo Switch"), named("Games", "things"), block, "Block", "Block all internet for Nintendo Switch?", "Only this device loses all internet. The rest of Games’ devices stay as they are. The local network still works."],
    ["Unblock, for a person", device("Cassie’s Kindle"), named("Cassie", "family", THREE), unblock, "Unblock", "Unblock Cassie’s Kindle?", "Only this device is unblocked. The rest of Cassie’s devices stay as they are. For… and Until… lift every rule for it for that time, except ones that always block a category, app or website."],
    ["Unblock, for things", device("Nintendo Switch"), named("Games", "things", THREE), unblock, "Unblock", "Unblock Nintendo Switch?", "Only this device is unblocked. The rest of Games’ devices stay as they are. For… and Until… lift every rule for it for that time, except ones that always block a category, app or website."],
    ["Block, more time", device("Abby’s iPad", row("internet", "block", THREE)), named("Abby"), longer(block), "Add time", "Keep Abby’s iPad blocked longer?", "This device stays offline for longer. Unblock brings internet back sooner."],
    ["Unblock, more time", device("Cassie’s iPad", row("internet", "allow", THREE)), named("Cassie", "family", THREE), longer(unblock), "Add time", "Keep Cassie’s iPad unblocked longer?", "This device stays unblocked for longer. Resume ends it sooner."],
    ["one rule, for things", device("Office PC"), named("Computers", "things"), oneRule, "Unblock", "Unblock Adult content for Office PC?", "Adult content stops blocking this device only. The rest of Computers’ devices stay as they are."],
    ["one rule, for a person", device("Abby’s iPad"), named("Abby"), oneRule, "Unblock", "Unblock Adult content for Abby’s iPad?", "Adult content stops blocking this device only. The rest of Abby’s devices stay as they are."],
    ["one rule, more time", device("Office PC", row("r-adult", "pause", THREE)), named("Computers", "things"), longer(oneRule), "Add time", "Keep Adult content unblocked for Office PC longer?", "Adult content stays unblocked for longer. Block brings it back sooner."],
  ])("says what was approved: %s", (_, item, of, target, confirm, title, body) => {
    const { choices, ...said } = sheet(item, of, target, [adult]);
    expect(said).toMatchObject({ title, body, confirm });
    expect(choices.length).toBeGreaterThan(0);
  });

  it.each<[string, Group, GroupPauseSheetTarget, string]>([
    ["Block, for a person", named("Abby"), block, "Only this device loses all internet. Cellular data is not affected."],
    ["Block, for things", named("Games", "things"), block, "Only this device loses all internet. The local network still works."],
    ...(["family", "things"] as const).flatMap((kind): [string, Group, GroupPauseSheetTarget, string][] => [
      [`Unblock, ${kind}`, named("Games", kind, THREE), unblock, "Only this device is unblocked. For… and Until… lift every rule for it for that time, except ones that always block a category, app or website."],
      [`one rule, ${kind}`, named("Games", kind), oneRule, "Adult content stops blocking this device only."],
      [`Block, more time, ${kind}`, named("Games", kind), longer(block), "This device stays offline for longer. Unblock brings internet back sooner."],
      [`Unblock, more time, ${kind}`, named("Games", kind), longer(unblock), "This device stays unblocked for longer. Resume ends it sooner."],
      [`one rule, more time, ${kind}`, named("Games", kind), longer(oneRule), "Adult content stays unblocked for longer. Block brings it back sooner."],
    ]),
  ])("says nothing of other devices when its group has only this one: %s", (_, of, target, body) => {
    expect(sheet(device("Switch"), { ...of, deviceCount: 1 }, target, [adult]).body).toBe(body);
  });

  it("says that every time lifts every rule when Unblock has only times to choose", () => {
    const body = (of: Group) => sheet(device("Kindle"), of, unblock).body;
    const rest = "Every rule for it is lifted for that time, except ones that always block a category, app or website.";
    expect(body(named("Cassie", "family", null))).toBe(`Only this device is unblocked. The rest of Cassie’s devices stay as they are. ${rest}`);
    expect(body({ ...named("Cassie", "family", null), deviceCount: 1 })).toBe(`Only this device is unblocked. ${rest}`);
    expect(body(named("Cassie", "family", THREE))).toContain("For… and Until… lift every rule");
  });

  it("blocks for the group's own choices, but the one with no end", () => {
    const night = rule("r-night", "School nights", "internet", ["22:30", "07:00"]);
    const choices = [
      "For 30 minutes | back at 2:30 PM",
      "For an hour | back at 3:00 PM",
      "Until School nights ends | back at 7:00 AM",
      ...PICKERS,
    ];
    expect(lines(sheet(device("iPhone"), named("Abby"), block, [night]).choices)).toEqual(choices);
    expect(lines(groupSheet(named("Abby"), [night], [], block, TZ, NOW, undefined, undefined, ENGLISH).choices)).toEqual([...choices, "Until I unblock | no end time"]);
  });

  it("unblocks one rule for the group's own choices, but the one with no end", () => {
    const target: GroupPauseSheetTarget = { ...oneRule, ruleIds: ["r-gaming"], name: "Gaming" };
    const choices = ["For 30 minutes | blocks again at 2:30 PM", "For an hour | blocks again at 3:00 PM", "Until Gaming ends | blocks again at 3:30 PM", ...PICKERS];
    expect(lines(sheet(device("iPhone"), named("Abby"), target, [{ ...gaming, windows: [{ ...gaming.windows![0]!, name: "Gaming" }] }]).choices)).toEqual(choices);
    expect(lines(groupSheet(named("Abby"), [{ ...gaming, windows: [{ ...gaming.windows![0]!, name: "Gaming" }] }], [], target, TZ, NOW, undefined, undefined, ENGLISH).choices)).toEqual([...choices, "Until I block it again | no end time"]);
  });

  describe("gives every choice on every sheet an end, whatever blocks the device", () => {
    const always = rule("r-always", "No internet", "internet");
    const onBreak: Group = { ...named("Cassie"), suspension: { active: false, until: null, by, resumesAt: THREE }, allowance: { active: true, until: THREE, by } };
    const targets: Record<string, GroupPauseSheetTarget> = {
      block, unblock, "one rule": oneRule, "a longer block": longer(block), "a longer unblock": longer(unblock), "longer for one rule": longer(oneRule),
    };
    const items = [device("iPad"), device("iPad", row("internet", "block", THREE)), device("iPad", row("internet", "allow", THREE), row("r-adult", "pause", FOUR)), device("iPad", row("r-adult", "allow", FOUR))];
    const lift = (until: string | null): Rule => ({ ...adult, groupPauses: [{ groupId: group.id, pause: { active: true, until, kind: "pause", by } }] });
    // A hundred sheets each, so a test for each kind.
    it.each(Object.entries(targets))("%s", (_, target) => {
      for (const of of [named("Cassie"), named("Cassie", "family", null), named("Cassie", "family", FOUR), onBreak, { ...named("Cassie", "things"), blockButtonRuleId: "r-adult" }]) {
        for (const rules of [[adult], [adult, homework], [adult, always], [lift(null)], [lift(SIX)]]) {
          for (const item of items) {
            const { options, choices } = sheet(item, of, target, rules);
            const timed = options.every(({ request }) => (request.kind === "pauseFor" || request.kind === "extend" ? request.minutes > 0 : request.kind === "current" ? Boolean(request.ends) : request.until !== null));
            expect(timed, JSON.stringify([target, of.suspension, item.overrides, options])).toBe(true);
            expect(options.length).toBeGreaterThan(0);
            expect(lines(choices).slice(-2)).toEqual(PICKERS);
          }
        }
      }
    });
  });

  it("unblocks first until the group's block ends, sending no time", () => {
    const { options, choices } = sheet(device("Kindle"), named("Cassie", "family", THREE), unblock);
    expect(options).toEqual([{ label: "Until 3:00 PM", note: "when Cassie’s block ends", request: { kind: "current", ends: THREE } }]);
    expect(lines(choices)).toEqual(["Until 3:00 PM | when Cassie’s block ends", ...PICKERS]);
    expect(sheet(device("Switch"), named("Games", "things", THREE), unblock).options[0]!.note).toBe("when Games’ block ends");
  });

  const TIMES = ["For 30 minutes | blocks again at 2:30 PM", "For an hour | blocks again at 3:00 PM"];

  it("offers 30 minutes and an hour when any of what blocks it has no end, where its group offers Until I resume", () => {
    const always = rule("r-always", "No internet", "internet");
    for (const [of, rules] of [[named("Cassie", "family", null), []], [named("Cassie", "family", null), [homework]], [named("Cassie", "family", THREE), [always]]] as const) {
      const { options, choices } = sheet(device("Kindle"), of, unblock, [...rules]);
      expect(options.map(({ request }) => request)).toEqual([{ kind: "pauseFor", minutes: 30 }, { kind: "pauseFor", minutes: 60 }]);
      expect(lines(choices)).toEqual([...TIMES, ...PICKERS]);
    }
    expect(lines(groupSheet(named("Cassie", "family", THREE), [always], [], unblock, TZ, NOW, undefined, undefined, ENGLISH).choices)).toEqual([...PICKERS, "Until I resume | no end time"]);
  });

  it("counts its group's pause while that is on a break, with its own end or none, unless it is unblocked from it", () => {
    const onBreak = (until: string | null, resumesAt = THREE): Group => ({ ...named("Cassie"), suspension: { active: false, until, by, resumesAt }, allowance: { active: true, until: resumesAt, by } });
    const first = (item: Device, of: Group) => lines(sheet(item, of, unblock, [homework]).options);
    const ends = ["Until 5:30 PM | when Homework ends"];
    expect(first(device("Kindle"), onBreak(null))).toEqual(TIMES);
    expect(first(device("Kindle"), onBreak(SIX))).toEqual(["Until 6:00 PM | when these end"]);
    expect(first(device("Kindle", row("internet", "allow", THREE)), onBreak(SIX))).toEqual(ends);
    // Its own unblock from the pause keeps its end, even one that comes before the break's.
    expect(first(device("Kindle", row("internet", "allow", FOUR)), onBreak(null))).toEqual(ends);
    expect(first(device("Kindle", row("internet", "allow", THREE)), onBreak(null, FOUR))).toEqual(ends);
    expect(first(device("Kindle", row("internet", "block", FOUR)), onBreak(null))).toEqual(TIMES);
  });

  it("goes by the last of the group's block and the rules blocking it", () => {
    const first = (of: Group, ...rules: Rule[]) => lines(sheet(device("Kindle"), of, unblock, rules).options);
    expect(first(named("Cassie"), homework)).toEqual(["Until 5:30 PM | when Homework ends"]);
    expect(first(named("Cassie", "family", THREE), homework)).toEqual(["Until 5:30 PM | when these end"]);
    expect(first(named("Cassie", "family", SIX), homework)).toEqual(["Until 6:00 PM | when these end"]);
  });

  it("counts the group's block whichever block the device shows, and not once it is unblocked from it", () => {
    const first = (item: Device, of: Group, ...rules: Rule[]) => lines(sheet(item, of, unblock, rules).options);
    // Its own block ends with the unblock; the group's is what the time is for.
    expect(first(device("Kindle", row("internet", "block", SIX)), named("Cassie", "family", THREE))).toEqual(["Until 3:00 PM | when Cassie’s block ends"]);
    expect(first(device("Kindle", row("internet", "block", THREE)), named("Cassie", "family", SIX))).toEqual(["Until 6:00 PM | when Cassie’s block ends"]);
    expect(first(device("Kindle", row("internet", "allow", THREE)), named("Cassie", "family", THREE), homework)).toEqual(["Until 5:30 PM | when Homework ends"]);
    // Only its own block: there is nothing to come back at a time.
    expect(first(device("Kindle", row("internet", "block", SIX)), named("Cassie"))).toEqual(TIMES);
  });

  it("adds time from the end of the device's own block, unblock or rule", () => {
    const more = (item: Device, of: Group, target: GroupPauseSheetTarget, ...rules: Rule[]) => sheet(item, of, longer(target), rules);
    const unblocked = more(device("iPad", row("internet", "allow", THREE)), named("Cassie", "family", THREE), unblock);
    expect(unblocked.options).toEqual([
      { label: "For 30 minutes", note: "blocks again at 3:30 PM", request: { kind: "extend", minutes: 30 } },
      { label: "For an hour", note: "blocks again at 4:00 PM", request: { kind: "extend", minutes: 60 } },
    ]);
    expect(unblocked.custom({ kind: "for", minutes: 120 })).toMatchObject({ note: "blocks again at 5:00 PM", request: { kind: "extend", minutes: 120 } });
    expect(more(device("iPad", row("internet", "block", THREE)), named("Abby"), block).options[0]).toMatchObject({ note: "back at 3:30 PM", request: { kind: "extend", minutes: 30 } });
    expect(more(device("PC", row("r-adult", "pause", THREE)), named("Computers", "things"), oneRule, adult).options[0]).toMatchObject({ note: "blocks again at 3:30 PM", request: { kind: "extend", minutes: 30 } });
    // The group's own longer lift of a rule is not the device's to extend.
    const lifted: Rule = { ...gaming, groupPauses: [{ groupId: group.id, pause: { active: true, until: SIX, kind: "allow", by } }] };
    expect(more(device("iPad", row("r-homework", "allow", FOUR)), named("Cassie"), unblock, homework, lifted).options[0]!.note).toBe("blocks again at 4:30 PM");
  });

  it("offers the last custom choice first", () => {
    const { choices } = deviceSheet(device("Kindle"), named("Cassie", "family", THREE), [], unblock, TZ, NOW, { kind: "for", minutes: 180 }, ENGLISH);
    expect(choices[0]).toEqual({ label: "For 3 hours", note: "blocks again at 5:00 PM", request: { kind: "pauseFor", minutes: 180 } });
  });
});
