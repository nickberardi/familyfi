import { afterEach, describe, expect, it, vi } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { blockSwitch } from "@/lib/block-switch";
import { limitedGroupIds } from "@/lib/group-actions";
import { groupCardStatus } from "@/lib/group-card-status";
import type { Rule } from "@/lib/rules";
import type { Group } from "@/lib/types";
import { MARKED } from "../helpers/marked-words";

/* The card's words are pinned by tests/fixtures/display-vectors.json; this checks what `?include=status` carries. */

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
    targetIds: [],
    domains: [],
    countries: [],
    blockPrivateRelay: false,
    openDns: [],
    enabled: true,
    pause: { active: false, until: null, kind: "pause", by: null },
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
const EVENING = new Date("2026-10-15T22:30:00Z");
const downtime = rule({ id: "r-downtime", name: "TV downtime", windows: [{ id: "w1", name: "Dinner", days: [0, 1, 2, 3, 4, 5, 6], start: "18:00", end: "20:00" }] });
const video = rule({ id: "r-video", name: "Video", kind: "category", targetIds: [4], windows: [{ id: "w2", name: "", days: [1, 2, 3, 4, 5], start: "16:00", end: "18:00" }] });
const paused = { suspension: { active: true, until: null, by: null }, access: "paused" as const };

describe("groupCardStatus", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("works out what is blocked without writing a sentence", () => {
    const english = vi.spyOn(ENGLISH, "t");
    const marked = vi.spyOn(MARKED, "t");
    expect(limitedGroupIds([group(), group({ id: "g2", name: "Den" })], [video], TZ, NOW)).toEqual(new Set(["g1"]));
    expect(english).not.toHaveBeenCalled();
    // The Blocked switch writes its own word and no more.
    expect(blockSwitch(group(paused), [downtime], TZ, NOW, MARKED).on).toBe(true);
    expect(marked.mock.calls).toEqual([["groups.badgeBlocked"]]);
    // Everything a card says is in the language given.
    expect(groupCardStatus(group(), [downtime], TZ, EVENING, MARKED)).toMatchObject({ blocked: true, internet: true });
    expect(english).not.toHaveBeenCalled();
  });

  it("says Online, with no Unblock, while nothing blocks the group", () => {
    const status = groupCardStatus(group(), [downtime], TZ, NOW, ENGLISH);
    expect(status).toMatchObject({ badge: "online", change: "none", blocked: false });
    expect(status).not.toHaveProperty("unblock");
  });

  it("ends a pause alone with the pause's own Unblock", () => {
    const status = groupCardStatus(group(paused), [downtime], TZ, NOW, ENGLISH);
    expect(status).toMatchObject({ badge: "blocked", change: "blocked", blocked: true, unblock: { run: "unblockNow" } });
    expect(status.line).toBeTruthy();
  });

  it("unblocks the group while a window blocks it too, so a yes to an ask does not leave it blocked", () => {
    expect(groupCardStatus(group(paused), [downtime], TZ, EVENING, ENGLISH).unblock).toEqual({ run: "unblock" });
    expect(groupCardStatus(group({ access: "blocked" }), [downtime], TZ, EVENING, ENGLISH)).toMatchObject({ blocked: true, unblock: { run: "unblock" } });
  });

  it("lifts the Block button default for the group while it alone blocks", () => {
    const tv = group({ internetRuleIds: [], blockButtonRuleId: "r-video" });
    expect(groupCardStatus(tv, [video], TZ, NOW, ENGLISH).unblock).toEqual({ run: "pauseRule", ruleId: "r-video", name: "Video" });
  });

  it("reads Limited, with the Blocked switch off, while a rule other than the default blocks", () => {
    expect(groupCardStatus(group(), [video], TZ, NOW, ENGLISH)).toMatchObject({ badge: "limited", blocked: false });
    expect(groupCardStatus(group(), [video], TZ, EVENING, ENGLISH)).toMatchObject({ badge: "online", blocked: false });
    expect(limitedGroupIds([group(), group({ id: "g2", name: "Den" })], [video], TZ, NOW)).toEqual(new Set(["g1"]));
  });

  it("turns the Blocked switch on while the Block button default blocks, as the badge reads", () => {
    const tv = group({ internetRuleIds: [], blockButtonRuleId: "r-video" });
    expect(groupCardStatus(tv, [video], TZ, NOW, ENGLISH)).toMatchObject({ badge: "blocked", blocked: true });
    expect(groupCardStatus(tv, [video], TZ, NOW, ENGLISH)).not.toHaveProperty("block");
    expect(groupCardStatus(tv, [video], TZ, EVENING, ENGLISH)).toMatchObject({ badge: "online", blocked: false, block: { run: "block" } });
  });

  it("says turning the switch on puts back a lifted default, by the lift's own undo", () => {
    const tv = group({ internetRuleIds: [], blockButtonRuleId: "r-video" });
    const lifted = (kind: "pause" | "allow") =>
      rule({ ...video, groupPauses: [{ groupId: "g1", pause: { active: true, until: "2026-10-15T21:30:00Z", kind, by: null } }] });
    expect(groupCardStatus(tv, [lifted("pause")], TZ, NOW, ENGLISH)).toMatchObject({ badge: "unblocked", blocked: false, block: { run: "resumeRule", ruleId: "r-video", name: "Video" } });
    expect(groupCardStatus(tv, [lifted("allow")], TZ, NOW, ENGLISH).block).toEqual({ run: "resume" });
  });

  it("says the internet is off apart from the Block button default", () => {
    const tv = group({ internetRuleIds: [], blockButtonRuleId: "r-video" });
    expect(groupCardStatus(tv, [video], TZ, NOW, ENGLISH).internet).toBe(false);
    expect(groupCardStatus(group(paused), [downtime], TZ, NOW, ENGLISH).internet).toBe(true);
    expect(groupCardStatus(group({ access: "blocked" }), [downtime], TZ, EVENING, ENGLISH).internet).toBe(true);
    expect(groupCardStatus(group(), [downtime], TZ, NOW, ENGLISH).internet).toBe(false);
  });

  it("lists each category, app or website rule by its own name, all-day rules included", () => {
    const streaming = rule({ id: "r-streaming", name: "Streaming TV", kind: "category", targetIds: [4], mode: "always" });
    const social = rule({ id: "r-social", name: "Social", kind: "app", mode: "always", enabled: false });
    const lock = rule({ id: "r-lock", name: "Lock DNS", kind: "domain", mode: "always", builtIn: "dns" });
    const other = rule({ id: "r-other", name: "Other group", kind: "category", mode: "always", groupIds: ["g2"] });
    const status = groupCardStatus(group(), [downtime, video, streaming, social, lock, other], TZ, NOW, ENGLISH);
    expect(status.rules).toEqual([
      { id: "r-video", name: "Video", blocking: true, until: "2026-10-15T22:00:00.000Z" },
      { id: "r-streaming", name: "Streaming TV", blocking: true },
      { id: "r-social", name: "Social", blocking: false },
    ]);
    expect(groupCardStatus(group(), [video], TZ, EVENING, ENGLISH).rules).toEqual([{ id: "r-video", name: "Video", blocking: false }]);
  });

  it("says a rule lifted for the group or paused for everyone is not blocking", () => {
    const lifted = rule({ ...video, groupPauses: [{ groupId: "g1", pause: { active: true, until: null, kind: "pause", by: null } }] });
    expect(groupCardStatus(group(), [lifted], TZ, NOW, ENGLISH).rules).toEqual([{ id: "r-video", name: "Video", blocking: false }]);
    const everyone = rule({ ...video, pause: { active: true, until: null, kind: "pause", by: null } });
    expect(groupCardStatus(group(), [everyone], TZ, NOW, ENGLISH).rules[0]?.blocking).toBe(false);
  });
});
