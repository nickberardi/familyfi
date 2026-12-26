import { describe, expect, it, vi } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { deviceHeaderActions, deviceStatus } from "@/lib/device-actions";
import { asOwnGroup, asPhoneGroup, asShownGroup, ownBlock, ownUnblock } from "@/lib/device-overrides";
import { cardNoteLine } from "@/lib/display";
import { groupHeaderActions, groupUnblock } from "@/lib/group-actions";
import type { GroupRulePause, Rule } from "@/lib/rules";
import type { Device, DeviceOverride, Group } from "@/lib/types";
import { groupCardControls } from "@/ui/group-card-controls";
import { categories } from "../helpers/filter-values";

/* Each state's exact words and buttons are the `devices` vectors in tests/fixtures/display-vectors.json; this holds the rest. */

const TZ = "America/New_York";
// Thursday 24 December 2026, 11:00 AM in New York.
const NOW = new Date("2026-12-24T16:00:00Z");
const PAST = "2026-12-24T15:59:00.000Z";
const NOON = "2026-12-24T17:00:00.000Z";
const ONE = "2026-12-24T18:00:00.000Z";
const TWO = "2026-12-24T19:00:00.000Z";
const nick = { accountId: "a1", name: "Nick" };
const sam = { accountId: "a2", name: "Sam" };
const OFF = { active: false, until: null, by: null };

function group(overrides: Partial<Group> = {}): Group {
  return {
    id: "g1",
    kind: "things",
    name: "Games",
    monogram: null,
    familyRole: null,
    deviceCount: 3,
    suspension: OFF,
    allowance: OFF,
    internetRuleIds: [],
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
    enabled: true,
    pause: { active: false, until: null, by: null },
    mode: "always",
    useGeneratedName: false,
    policyNames: [],
    builtIn: null,
    ...overrides,
  };
}

const lifted = (kind: GroupRulePause["kind"], until: string | null): Pick<Rule, "groupPauses"> => ({ groupPauses: [{ groupId: "g1", pause: { active: true, until, kind, by: sam } }] });
const hours = (start: string, end: string) => ({ mode: "scheduled" as const, windows: [{ id: "w", name: "", days: [0, 1, 2, 3, 4, 5, 6], start, end }] });
const social = rule({ id: "r-social", name: "Social", filterValues: categories(8) });
const video = rule({ id: "r-video", name: "Video", filterValues: categories(4) });
const gaming = rule({ id: "r-gaming", name: "Gaming", filterValues: categories(10), ...hours("10:00", "13:00") });
const homework = rule({ id: "r-homework", name: "Homework", kind: "internet", ...hours("10:00", "13:00") });

function device(name: string, ...overrides: DeviceOverride[]): Device {
  return { mac: `mac-${name}`, hostname: name, groupId: "g1", ...(overrides.length ? { overrides } : {}) } as Device;
}
const row = (ruleId: string, kind: DeviceOverride["kind"], until: string): DeviceOverride => ({ ruleId, kind, until, by: nick });
const blocked = (until = ONE) => row("internet", "block", until);
const opened = (until = ONE) => row("internet", "allow", until);

const status = (item: Device, g: Group, rules: Rule[] = []) => deviceStatus(item, g, rules, TZ, NOW, ENGLISH);
const actions = (item: Device, g: Group, rules: Rule[] = []) => deviceHeaderActions(item, g, rules, TZ, NOW, ENGLISH);
const paused = (until: string | null) => group({ suspension: { active: true, until, by: sam } });

describe("a device as a group of one", () => {
  it("is its group exactly, with no rows or only an expired one", () => {
    const g = paused(ONE);
    const rules = [social];
    for (const item of [device("Switch"), device("Switch", blocked(PAST), row("r-social", "pause", PAST))]) {
      const own = asOwnGroup(item, g, rules, NOW);
      expect(own).toEqual({ group: g, rules });
      expect(ownBlock(item, NOW)).toBeNull();
      expect(ownUnblock(item, NOW)).toBeNull();
      expect(status(item, g, rules)).toEqual(status(device("Switch"), g, rules));
      expect(actions(item, g, rules)).toEqual(actions(device("Switch"), g, rules));
    }
    // A row ends at its time, not after it.
    expect(ownBlock(device("Switch", blocked(NOW.toISOString())), NOW)).toBeNull();
  });

  it("is paused by its own block, whatever break or allowance its group has", () => {
    const onBreak = group({ suspension: { active: false, until: TWO, by: sam, resumesAt: ONE }, allowance: { active: true, until: ONE, by: sam } });
    const own = asOwnGroup(device("Switch", blocked(NOON)), onBreak, [], NOW);
    expect(own.group.suspension).toEqual({ active: true, until: NOON, by: nick });
    expect(own.group.allowance).toEqual(OFF);
    expect(onBreak.suspension.resumesAt).toBe(ONE);
  });

  it("is not paused while unblocked from its group's pause", () => {
    expect(asOwnGroup(device("Switch", opened()), paused(null), [social], NOW)).toEqual({ group: group(), rules: [social] });
  });

  it("keeps its group's break when that lasts longer than its own unblock", () => {
    const onBreak = group({ suspension: { active: false, until: TWO, by: sam, resumesAt: ONE }, allowance: { active: true, until: ONE, by: sam } });
    expect(asOwnGroup(device("Switch", opened(NOON)), onBreak, [], NOW).group).toBe(onBreak);
    expect(asOwnGroup(device("Switch", opened(TWO)), onBreak, [], NOW).group).toEqual(group());
    expect(status(device("Switch", opened(TWO)), onBreak).detail).toBe("Unblocked until 2:00 PM by Nick");
  });

  it("tells its phone when its group's pause is back, and nothing when that ends first", () => {
    const told = (own: string, g: Group) => asPhoneGroup(device("Switch", opened(own)), g, [], NOW).group;
    const back = (until: string | null) => ({ suspension: { active: false, until, by: sam, resumesAt: ONE }, allowance: { active: true, until: ONE, by: nick } });
    expect(told(ONE, paused(TWO))).toMatchObject(back(TWO));
    expect(told(ONE, paused(null))).toMatchObject(back(null));
    expect(told(TWO, paused(ONE))).toEqual(group());
    expect(told(ONE, group())).toEqual(group());
    // The group's own break ends sooner.
    const onBreak = group({ suspension: { active: false, until: TWO, by: sam, resumesAt: NOON }, allowance: { active: true, until: NOON, by: sam } });
    expect(told(ONE, onBreak)).toMatchObject(back(TWO));
    expect(asPhoneGroup(device("Switch", blocked(NOON)), paused(TWO), [], NOW).group).toEqual(paused(TWO));
    // Its own block meets the pause coming back, or ends before it does.
    const block = (until: string) => asPhoneGroup(device("Switch", blocked(until)), onBreak, [], NOW).group.suspension;
    expect(block(ONE)).toEqual({ active: true, until: TWO, by: nick });
    expect(block(NOON)).toEqual({ active: true, until: TWO, by: nick });
    const longer = group({ suspension: { active: false, until: TWO, by: sam, resumesAt: ONE }, allowance: { active: true, until: ONE, by: sam } });
    expect(asPhoneGroup(device("Switch", blocked(NOON)), longer, [], NOW).group.suspension).toEqual({ active: true, until: NOON, by: nick });
  });

  it("lifts a rule for it until the later of its own time and its group's", () => {
    const lift = (own: string, groups: string | null) =>
      asOwnGroup(device("Switch", row("r-social", "pause", own)), group(), [{ ...social, ...lifted("pause", groups) }], NOW).rules[0]!.groupPauses;
    const mine = (until: string | null) => [{ groupId: "g1", pause: { active: true, until, kind: "pause", by: nick } }];
    expect(lift(ONE, NOON)).toEqual(mine(ONE));
    expect(lift(NOON, ONE)).toEqual(lifted("pause", ONE).groupPauses);
    expect(lift(NOON, null)).toEqual(lifted("pause", null).groupPauses);
    // The group's own has ended, and other groups' lifts stay as they are.
    expect(lift(NOON, PAST)).toEqual(mine(NOON));
    const shared = { ...social, groupPauses: [{ groupId: "g2", pause: { active: true, until: null, kind: "pause" as const, by: sam } }] };
    expect(asOwnGroup(device("Switch", row("r-social", "pause", ONE)), group(), [shared], NOW).rules[0]!.groupPauses).toEqual([...shared.groupPauses, ...mine(ONE)]);
  });

  it("never lists the group's hidden pause rule, except in the group its card is drawn from", () => {
    const item = device("Switch", opened(ONE));
    expect(groupUnblock(group(), asOwnGroup(item, paused(null), [], NOW).rules, NOW)).toBeNull();
    const shown = asShownGroup(item, paused(null), [], NOW);
    expect(groupUnblock(shown.group, shown.rules, NOW)).toEqual({ until: ONE, by: nick });
  });

  it("is unblocked until the latest of its unblocks", () => {
    expect(ownUnblock(device("Switch", opened(NOON), row("r-gaming", "allow", ONE), row("r-social", "pause", TWO)), NOW)).toEqual({ until: ONE, by: nick });
    expect(ownUnblock(device("Switch", opened(ONE), row("r-gaming", "allow", NOON)), NOW)).toEqual({ until: ONE, by: nick });
  });
});

describe("a device's button", () => {
  it("opens the sheet for its group's pause, with no More time, and ends its own block at once", () => {
    expect(actions(device("Switch"), paused(ONE))).toEqual({ action: { label: "Unblock", run: "unblock" }, more: null, menu: [] });
    expect(actions(device("Switch", blocked()), group())).toEqual({ action: { label: "Unblock", run: "unblockNow" }, more: { label: "More time", run: "moreBlock" }, menu: [] });
    // Something else blocks it too, so ending its own block alone would not unblock it.
    expect(actions(device("Switch", blocked()), group(), [gaming]).action.run).toBe("unblock");
    expect(actions(device("Switch", blocked()), paused(ONE)).action.run).toBe("unblock");
  });

  it("resumes its unblock from a group's pause with no end, or gives it more time", () => {
    const item = device("Switch", opened());
    expect(status(item, paused(null))).toMatchObject({ badge: "unblocked", detail: "Unblocked until 1:00 PM by Nick" });
    expect(actions(item, paused(null))).toEqual({ action: { label: "Resume", run: "resume" }, more: { label: "More time", run: "moreUnblock" }, menu: [] });
  });

  it("reads Unblocked when lifted from a scheduled rule, though a group with no default reads Online", () => {
    const item = device("Switch", row("r-homework", "allow", ONE));
    expect(status(item, group(), [homework])).toEqual({ badge: "unblocked", detail: "Unblocked until 1:00 PM by Nick", change: "unblocked", note: "The rest of Games’ devices are still blocked" });
    expect(actions(item, group(), [homework]).action.run).toBe("resume");
  });

  it("unblocks a rule that starts blocking during its own unblock", () => {
    const item = device("Switch", opened());
    expect(status(item, paused(null), [gaming])).toMatchObject({ badge: "limited", note: "The rest of Games’ devices are still blocked" });
    expect(actions(item, paused(null), [gaming]).action.run).toBe("unblock");
  });

  it("blocks all internet while its group is on a break, or has the default lifted", () => {
    const onBreak = group({ suspension: { active: false, until: TWO, by: sam, resumesAt: ONE }, allowance: { active: true, until: ONE, by: sam } });
    expect(status(device("Switch"), onBreak)).toMatchObject({ badge: "unblocked", note: "Unblocked with the rest of Games’ devices" });
    expect(actions(device("Switch"), onBreak)).toEqual({ action: { label: "Block", run: "block" }, more: null, menu: [] });

    const withDefault = group({ blockButtonRuleId: "r-video" });
    const rules = [{ ...video, ...lifted("pause", ONE) }, social];
    expect(status(device("Switch"), withDefault, rules)).toMatchObject({ badge: "unblocked", detail: "Video unblocked until 1:00 PM by Sam", note: "Unblocked with the rest of Games’ devices" });
    expect(actions(device("Switch"), withDefault, rules)).toEqual({
      action: { label: "Block", run: "block" },
      more: null,
      menu: [{ label: "Unblock Social", run: "pause", ruleIds: ["r-social"], name: "Social" }],
    });
  });

  it("offers to block again only a rule lifted for the device, not one lifted for its group", () => {
    const item = device("Switch", row("r-social", "pause", ONE));
    const rules = [social, { ...video, ...lifted("pause", null) }];
    expect(actions(item, group(), rules).menu.map((choice) => choice.label)).toEqual(["Block Social again"]);
    expect(groupHeaderActions(group(), rules, TZ, NOW, undefined, ENGLISH).menu.map((choice) => choice.label)).toEqual(["Unblock Social", "Block Video again"]);
  });
});

describe("a device's own block beside its group's pause", () => {
  const more = { label: "More time", run: "moreBlock" };
  const groups = { badge: "blocked", change: "blocked", note: "Blocked with the rest of Games’ devices" };

  it("reads as the group's when the group's pause lasts longer, or has no end", () => {
    const sheet = { action: { label: "Unblock", run: "unblock" }, more: null, menu: [] };
    const item = device("Switch", blocked(NOON));
    expect(status(item, paused(TWO))).toEqual({ ...groups, detail: "Until 2:00 PM by Sam" });
    expect(actions(item, paused(TWO))).toEqual(sheet);
    expect(status(item, paused(null))).toEqual({ ...groups, detail: "Until you unblock, by Sam" });
    expect(actions(item, paused(null))).toEqual(sheet);
  });

  it("reads as its own when that lasts longer, and Unblock still asks about the group's pause", () => {
    const item = device("Switch", blocked(TWO));
    expect(status(item, paused(ONE))).toEqual({ ...groups, detail: "Until 2:00 PM by Nick" });
    expect(actions(item, paused(ONE))).toEqual({ action: { label: "Unblock", run: "unblock" }, more, menu: [] });
  });

  it("reads as its own during the pause's break, which blocks nothing", () => {
    const onBreak = group({ suspension: { active: false, until: TWO, by: sam, resumesAt: ONE }, allowance: { active: true, until: ONE, by: sam } });
    const item = device("Switch", blocked(NOON));
    expect(status(item, onBreak)).toEqual({ badge: "blocked", detail: "Until 12:00 PM by Nick", change: "blocked", note: "Only this device. The rest of Games’ devices aren’t blocked" });
    expect(actions(item, onBreak)).toEqual({ action: { label: "Unblock", run: "unblockNow" }, more, menu: [] });
  });
});

describe("a rule lifted for a device and for its group", () => {
  const block = { action: { label: "Block", run: "block" }, more: null, menu: [] };

  it("blocks all internet when that is the Block button default, whichever lift ends later", () => {
    const withDefault = group({ blockButtonRuleId: "r-video" });
    const rules = [{ ...video, ...lifted("pause", ONE) }];
    for (const until of [NOON, TWO]) {
      const item = device("Switch", row("r-video", "pause", until));
      expect(status(item, withDefault, rules)).toMatchObject({ badge: "unblocked", note: "Unblocked with the rest of Games’ devices" });
      expect(actions(item, withDefault, rules)).toEqual(block);
    }
  });

  it("does not offer to block another rule again, nor say the rest follow it", () => {
    const rules = [{ ...social, ...lifted("pause", ONE) }];
    for (const kind of ["pause", "allow"] as const) {
      const item = device("Switch", row("r-social", kind, TWO));
      expect(status(item, group(), rules).note).toBe("Not blocked. Follows Games’ rules");
    }
    const item = device("Switch", row("r-social", "pause", TWO));
    expect(status(item, group(), rules).badge).toBeNull();
    expect(actions(item, group(), rules)).toEqual(block);
    // Once the group's lift is over, the device's is its own again.
    const after = [{ ...social, ...lifted("pause", PAST) }];
    expect(actions(item, group(), after).menu.map((choice) => choice.label)).toEqual(["Block Social again"]);
  });
});

describe("a device's grey line", () => {
  const note = (item: Device, g: Group, rules: Rule[] = []) => status(item, g, rules).note;

  it("says a one-device group's device follows its rules, whatever its state", () => {
    expect(note(device("Switch"), group({ deviceCount: 1 }))).toBe("Follows Games’ rules");
    expect(note(device("Switch", blocked()), group({ deviceCount: 1, name: "Abby" }))).toBe("Follows Abby’s rules");
  });

  it("never says the rest aren't blocked while a schedule blocks them", () => {
    expect(note(device("Switch", blocked()), group(), [homework])).toBe("Blocked with the rest of Games’ devices");
    expect(note(device("Switch", blocked()), group(), [gaming])).toBe("Only this device. The rest of Games’ devices aren’t blocked");
  });

  it("says the rest still follow every rule while only this one is excused and they aren't blocked", () => {
    const rest = "Only this device. The rest of Games’ devices still follow every rule";
    expect(note(device("Switch", row("r-social", "pause", ONE)), group(), [social])).toBe(rest);
    expect(note(device("Switch", row("r-gaming", "allow", ONE)), group(), [gaming])).toBe(rest);
    // Limited comes first: something still blocks part of it, as it does the others.
    expect(note(device("Switch", row("r-social", "pause", ONE)), group(), [social, gaming])).toBe("Limited with the rest of Games’ devices");
  });

  it("is grey above it too while the device is not blocked", () => {
    const item = device("Switch", row("r-homework", "pause", ONE));
    expect(status(item, group({ internetRuleIds: ["r-homework"] }), [homework])).toEqual({
      badge: null,
      detail: "Internet rule paused until 1:00 PM",
      change: "none",
      note: "The rest of Games’ devices are still blocked",
    });
  });
});

describe("the group's card", () => {
  const g = (deviceCount: number, overrides: Partial<Group> = {}) => group({ deviceCount, ...overrides });
  const window = { name: "", days: [0, 1, 2, 3, 4, 5, 6], start: "21:00", end: "07:00", ruleName: "Bedtime" };

  it("counts the devices that differ from their group", () => {
    expect(cardNoteLine(g(2), [], [device("a", opened()), device("b")], NOW, undefined, ENGLISH)).toBe("2 devices, 1 unblocked");
    expect(cardNoteLine(g(3), [], [device("a", blocked()), device("b"), device("c")], NOW, undefined, ENGLISH)).toBe("3 devices, 1 blocked");
    expect(cardNoteLine(g(5), [], [device("a", opened()), device("b", blocked()), device("c", row("r-gaming", "allow", ONE))], NOW, undefined, ENGLISH)).toBe("5 devices, 1 blocked, 2 unblocked");
    expect(cardNoteLine(g(2), [window], [device("a", opened())], NOW, undefined, ENGLISH)).toBe("2 devices, 1 unblocked · off 9 PM–7 AM, Bedtime");
  });

  it("counts a lift of the Block button default, and no other single rule", () => {
    const item = device("a", row("r-video", "pause", ONE));
    expect(cardNoteLine(g(2, { blockButtonRuleId: "r-video" }), [], [item], NOW, undefined, ENGLISH)).toBe("2 devices, 1 unblocked");
    expect(cardNoteLine(g(2), [], [item], NOW, undefined, ENGLISH)).toBe("2 devices");
  });

  it("reads as today with no live rows, and ignores another group's devices", () => {
    const elsewhere = { ...device("d", blocked()), groupId: "g2" };
    expect(cardNoteLine(g(2), [window], [device("a"), device("b", blocked(PAST)), elsewhere], NOW, undefined, ENGLISH)).toBe(cardNoteLine(g(2), [window], undefined, undefined, undefined, ENGLISH));
  });

  it("offers Unblock for a device blocked on its own last in the dropdown, and never changes the button", () => {
    const devices = [device("Xbox", opened()), device("Nintendo Switch", blocked()), { ...device("Elsewhere", blocked()), groupId: "g2" }];
    const choice = { label: "Unblock Nintendo Switch", run: "unblockDevice", ruleIds: [], name: "Nintendo Switch", deviceMac: "mac-Nintendo Switch" };
    for (const [g1, rules] of [[group(), [social]], [group(), []], [paused(ONE), [social]], [group(), [gaming, social]]] as [Group, Rule[]][]) {
      const before = groupHeaderActions(g1, rules, TZ, NOW, undefined, ENGLISH);
      expect(groupHeaderActions(g1, rules, TZ, NOW, devices, ENGLISH)).toEqual({ ...before, menu: [...before.menu, choice] });
      expect(groupHeaderActions(g1, rules, TZ, NOW, [device("Xbox"), device("PS5", blocked(PAST))], ENGLISH)).toEqual(before);
    }
  });

  it("sends that choice to the device, and leaves it off the group's own page", () => {
    const onRun = vi.fn();
    const onUnblockDevice = vi.fn();
    const devices = [device("Nintendo Switch", blocked())];
    const controls = groupCardControls(group(), [social], TZ, NOW, onRun, true, devices, onUnblockDevice, ENGLISH);
    expect(controls.menu.map((item) => item.label)).toEqual(["Unblock Social", "Unblock Nintendo Switch"]);
    expect(controls.pageMenu).toEqual([]);
    controls.menu.at(-1)!.onPress();
    expect(onUnblockDevice).toHaveBeenCalledWith("mac-Nintendo Switch");
    expect(onRun).not.toHaveBeenCalled();
    // A client that can't open a device's Unblock doesn't offer it.
    expect(groupCardControls(group(), [social], TZ, NOW, onRun, true, devices, undefined, ENGLISH).menu.map((item) => item.label)).toEqual(["Unblock Social"]);
  });
});
