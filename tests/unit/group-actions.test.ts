import { describe, expect, it, vi } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { groupHeaderActions, groupStatusParts, rulesBlockingGroup } from "@/lib/group-actions";
import { runGroupCardAction } from "@/lib/group-writes";
import type { Rule } from "@/lib/rules";
import type { Group } from "@/lib/types";
import { groupCardControls } from "@/ui/group-card-controls";
import { categories } from "../helpers/filter-values";

/* The labels and states are pinned by tests/fixtures/display-vectors.json; this checks the wiring. */

function group(overrides: Partial<Group> = {}): Group {
  return {
    id: "g1",
    kind: "things",
    name: "TV",
    monogram: "TV",
    familyRole: null,
    deviceCount: 3,
    suspension: { active: false, until: null, by: null },
    allowance: { active: false, until: null, by: null },
    internetRuleIds: ["r-downtime"],
    dohOverrideUrl: null,
    access: "available",
    ...overrides,
  };
}

function rule(overrides: Partial<Rule>): Rule {
  return {
    id: "r",
    name: "Rule",
    kind: "internet",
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

const TZ = "America/New_York";
// Thursday 4:30 PM in New York: Video blocks until 6, Dinner starts at 6.
const NOW = new Date("2026-10-15T20:30:00Z");
const downtime = rule({ id: "r-downtime", name: "TV downtime", windows: [{ id: "w1", name: "Dinner", days: [0, 1, 2, 3, 4, 5, 6], start: "18:00", end: "20:00" }] });
const video = rule({ id: "r-video", name: "TV video evenings", kind: "filter", filterValues: categories(4), windows: [{ id: "w2", name: "", days: [1, 2, 3, 4, 5], start: "16:00", end: "18:00" }] });
describe("groupCardControls", () => {
  it("gives the group one button, its tap naming what it is for", () => {
    const onRun = vi.fn();
    const controls = groupCardControls(group({ suspension: { active: true, until: null, by: null } }), [downtime, video], TZ, NOW, onRun, undefined, undefined, undefined, ENGLISH);
    expect(controls.action).toMatchObject({ label: "Unblock", strong: true, testID: "group-action-unblock-g1" });
    expect(controls.menu.map((item) => item.label)).not.toContain("More time");
    controls.action.onPress();
    expect(onRun.mock.calls.map(([tap]) => tap)).toEqual([{ kind: "header", run: "unblock" }]);
  });

  it("shows Unblock while a scheduled category rule blocks part of the group, with Block internet in its dropdown", () => {
    const onRun = vi.fn();
    const controls = groupCardControls(group(), [downtime, video], TZ, NOW, onRun, undefined, undefined, undefined, ENGLISH);
    expect(controls.action).toMatchObject({ label: "Unblock", testID: "group-action-unblock-g1" });
    expect(controls.menu.map((item) => [item.label, item.testID])).toEqual([["Block internet", "group-menu-block-g1"]]);
    expect(controls.pageMenu.map((item) => item.testID)).toEqual(["group-menu-block-g1"]);
    controls.menu[0]!.onPress();
    expect(onRun.mock.calls.map(([tap]) => tap)).toEqual([{ kind: "header", run: "block" }]);
  });

  it("unblocks one rule from its sheet, and blocks a lifted one again at once, from the dropdown", () => {
    const onRun = vi.fn();
    const social = rule({ id: "r-social", name: "No social", kind: "filter", filterValues: categories(5), windows: [{ id: "w3", name: "", days: [1, 2, 3, 4, 5], start: "16:00", end: "19:00" }] });
    const pausedVideo = { ...video, groupPauses: [{ groupId: "g1", pause: { active: true, until: null, kind: "pause" as const, by: null } }] };
    const controls = groupCardControls(group(), [downtime, pausedVideo, social, rule({ id: "r-tiktok", name: "No TikTok", kind: "domain", mode: "always" })], TZ, NOW, onRun, undefined, undefined, undefined, ENGLISH);
    expect(controls.action).toMatchObject({ label: "Unblock" });
    expect(controls.menu.map((item) => [item.label, item.testID])).toEqual([
      ["Block internet", "group-menu-block-g1"],
      ["Unblock No TikTok", "group-menu-pause-r-tiktok-g1"],
      ["Block TV video evenings again", "group-menu-resume-r-video-g1"],
    ]);
    // The group's page keeps only Block internet: its rules each have their own Pause or Resume.
    expect(controls.pageMenu.map((item) => item.label)).toEqual(["Block internet"]);
    controls.menu[1]!.onPress();
    controls.menu[2]!.onPress();
    expect(onRun.mock.calls.map(([tap]) => tap)).toEqual([
      { kind: "rule", run: "pause", ruleIds: ["r-tiktok"], name: "No TikTok", wording: "unblock" },
      { kind: "rule", run: "resume", ruleIds: ["r-video"], name: "TV video evenings", wording: "unblock", liftedUntil: null },
    ]);
  });

  it("leads the dropdown with More time while a block has an end, on the card and the page", () => {
    const onRun = vi.fn();
    const controls = groupCardControls(group({ suspension: { active: true, until: "2026-06-01T20:00:00.000Z", by: null } }), [downtime, video], TZ, NOW, onRun, undefined, undefined, undefined, ENGLISH);
    expect(controls.action).toMatchObject({ label: "Unblock" });
    expect(controls.menu[0]).toMatchObject({ label: "More time", strong: false, testID: "group-action-moreBlock-g1" });
    expect(controls.pageMenu.map((item) => item.label)).toEqual(["More time"]);
    controls.menu[0]!.onPress();
    expect(onRun.mock.calls.map(([tap]) => tap)).toEqual([{ kind: "header", run: "moreBlock" }]);
  });

  it("disables the button and its dropdown while the view is stale", () => {
    const controls = groupCardControls(group(), [downtime, video], TZ, NOW, vi.fn(), false, undefined, undefined, ENGLISH);
    expect(controls.action.disabled).toBe(true);
    expect(groupCardControls(group(), [downtime], TZ, NOW, vi.fn(), undefined, undefined, undefined, ENGLISH).pageMenu).toEqual([]);
    expect(controls.menu.every((item) => item.disabled)).toBe(true);
  });
});

describe("Block countries on a group card", () => {
  it("never reads as blocking the group, so Block stays the card's button", () => {
    const countries = rule({ id: "countries", name: "Block countries", kind: "domain", mode: "always", builtIn: "countries", countries: ["KP"] });
    expect(rulesBlockingGroup(group(), [countries], TZ, NOW)).toEqual([]);
    expect(groupCardControls(group(), [countries], TZ, NOW, vi.fn(), undefined, undefined, undefined, ENGLISH).action).toMatchObject({ label: "Block" });
  });
});

describe("runGroupCardAction", () => {
  it("opens a sheet for Block, Unblock, Pause and More time, and writes Resume at once", () => {
    const mutate = vi.fn(() => Promise.resolve(undefined));
    const openSheet = vi.fn();
    const tv = group();
    for (const run of ["block", "moreBlock", "unblock", "moreUnblock"] as const) runGroupCardAction(mutate, tv, { kind: "header", run }, openSheet, ENGLISH);
    runGroupCardAction(mutate, tv, { kind: "rule", run: "pause", ruleIds: ["r-video"], name: "Video" }, openSheet, ENGLISH);
    runGroupCardAction(mutate, tv, { kind: "rule", run: "extend", ruleIds: ["r-video"], name: "Video" }, openSheet, ENGLISH);
    runGroupCardAction(mutate, tv, { kind: "rule", run: "pause", ruleIds: ["r-video"], name: "Video", wording: "unblock" }, openSheet, ENGLISH);
    expect(openSheet.mock.calls.map(([target]) => target)).toEqual([
      { kind: "block", mode: "pause" },
      { kind: "block", mode: "extend" },
      { kind: "unblock", mode: "pause" },
      { kind: "unblock", mode: "extend" },
      { kind: "rule", ruleIds: ["r-video"], name: "Video", mode: "pause" },
      { kind: "rule", ruleIds: ["r-video"], name: "Video", mode: "extend" },
      { kind: "rule", ruleIds: ["r-video"], name: "Video", mode: "pause", wording: "unblock" },
    ]);
    expect(mutate).not.toHaveBeenCalled();

    runGroupCardAction(mutate, tv, { kind: "header", run: "resume" }, openSheet, ENGLISH);
    runGroupCardAction(mutate, tv, { kind: "header", run: "unblockNow" }, openSheet, ENGLISH);
    runGroupCardAction(mutate, tv, { kind: "rule", run: "resume", ruleIds: ["r-video"], name: "Video" }, openSheet, ENGLISH);
    expect(mutate).toHaveBeenCalledTimes(3);
    expect(openSheet).toHaveBeenCalledTimes(7);
  });
});

describe("Block <rule> again from the card", () => {
  it("resumes the rule for the group at once and says so", () => {
    const mutate = vi.fn((..._args: unknown[]) => Promise.resolve(undefined));
    runGroupCardAction(mutate, group(), { kind: "rule", run: "resume", ruleIds: ["r-video"], name: "Video", wording: "unblock", liftedUntil: "2026-10-15T22:00:00.000Z" }, vi.fn(), ENGLISH);
    const options = mutate.mock.calls[0]![1] as { feedback: { notice: string; action: { label: string; run: (send: unknown) => Promise<unknown> } } };
    expect(options).toMatchObject({ groupId: "g1", feedback: { notice: "Video blocked again for TV.", action: { label: "Undo" } } });
    // Undo lifts the rule for the group again, until it was lifted before.
    const send = vi.fn(() => Promise.resolve({ group: {}, rules: [{}], change: { changeId: "c" } }));
    void options.feedback.action.run(send);
    expect(send).toHaveBeenCalledWith("/api/v1/groups/g1/unblock", { method: "POST", body: { ruleId: "r-video", until: "2026-10-15T22:00:00.000Z" } });
    runGroupCardAction(mutate, group(), { kind: "rule", run: "resume", ruleIds: ["r-g"], name: "gaming", wording: "unblock" }, vi.fn(), ENGLISH);
    expect(mutate.mock.calls[1]![1]).toMatchObject({ feedback: { notice: "Gaming blocked again for TV." } });
  });
});

describe("the Block button rule's runs", () => {
  const tv = (overrides: Partial<Group> = {}) => group({ blockButtonRuleId: "r-video", ...overrides });
  const tap = (run: "pauseRule" | "moreRule" | "resumeRule") => ({ kind: "header" as const, run, ruleId: "r-video", name: "Video" });

  it("offers Resume during a pause's break, which ends the unblock", () => {
    const resumesAt = new Date(NOW.getTime() + 30 * 60_000).toISOString();
    const onBreak = group({ suspension: { active: false, until: null, by: null, resumesAt }, allowance: { active: true, until: resumesAt, by: { accountId: null, name: "Nick" } } });
    expect(groupHeaderActions(onBreak, [], TZ, NOW, undefined, ENGLISH).action).toEqual({ label: "Resume", run: "resume" });
    expect(groupStatusParts(onBreak, [], TZ, NOW, ENGLISH)).toEqual({ badge: "unblocked", detail: "Unblocked until 5:00 PM by Nick, then blocked again", change: "unblocked" });
    // A blocking internet window during the break is told, and unblocked, first.
    const bedtime = { id: "r-bed", name: "Bedtime", kind: "internet", scope: "group", groupIds: [onBreak.id], enabled: true, builtIn: null, mode: "always", windows: [], pause: { active: false, until: null, by: null }, groupPauses: [] } as unknown as Rule;
    const windowed = group({ ...onBreak, allowance: { active: false, until: null, by: null } });
    expect(groupHeaderActions(windowed, [bedtime], TZ, NOW, undefined, ENGLISH).action.label).toBe("Unblock");
    expect(groupStatusParts(windowed, [bedtime], TZ, NOW, ENGLISH).badge).toBe("blocked");
    // A break already over reads as the pause it was.
    const over = group({ suspension: { active: false, until: null, by: null, resumesAt: new Date(NOW.getTime() - 60_000).toISOString() } });
    expect(groupHeaderActions(over, [], TZ, NOW, undefined, ENGLISH).action.label).toBe("Block");
  });

  it("opens the rule's unblock sheet, first or for More time", () => {
    const mutate = vi.fn(() => Promise.resolve(undefined));
    const openSheet = vi.fn();
    for (const run of ["pauseRule", "moreRule"] as const) runGroupCardAction(mutate, tv(), tap(run), openSheet, ENGLISH);
    expect(openSheet.mock.calls.map(([target]) => target)).toEqual([
      { kind: "rule", ruleIds: ["r-video"], name: "Video", mode: "pause", wording: "unblock" },
      { kind: "rule", ruleIds: ["r-video"], name: "Video", mode: "extend", wording: "unblock" },
    ]);
    expect(mutate).not.toHaveBeenCalled();
  });

  it("puts the rule back at once with Block", async () => {
    const mutate = vi.fn((..._args: unknown[]) => Promise.resolve(undefined));
    const send = vi.fn((..._args: unknown[]) => Promise.resolve({ group: {}, rules: [{}], change: { changeId: "c" } }));
    runGroupCardAction(mutate, tv(), tap("resumeRule"), vi.fn(), ENGLISH);
    await (mutate.mock.calls[0]![0] as (send: unknown) => Promise<unknown>)(send);
    expect(send).toHaveBeenCalledWith("/api/v1/groups/g1/resume", { method: "POST", body: { ruleId: "r-video" } });
    expect(mutate.mock.calls[0]![1]).toMatchObject({ feedback: { notice: "Video blocked again for TV." } });
  });

  it("sends the button's tap after an unblock of the Block button rule as a resume that can go back to when the lift ended", () => {
    const video = rule({ id: "r-video", name: "TV video", kind: "filter", filterValues: categories(4), mode: "always", groupPauses: [{ groupId: "g1", pause: { active: true, until: "2026-10-15T22:00:00.000Z", kind: "pause", by: null } }] });
    const onTap = vi.fn();
    const controls = groupCardControls(tv(), [video], TZ, NOW, onTap, undefined, undefined, undefined, ENGLISH);
    controls.action.onPress();
    expect(onTap).toHaveBeenCalledWith({ kind: "header", run: "resumeRule", ruleId: "r-video", name: "TV video", liftedUntil: "2026-10-15T22:00:00.000Z" });
  });
});
