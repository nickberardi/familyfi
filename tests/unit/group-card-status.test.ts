import { describe, expect, it } from "vitest";
import { groupCardStatus } from "@/lib/group-card-status";
import type { Rule } from "@/lib/rules";
import type { Group } from "@/lib/types";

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
  it("says Online, with no Unblock, while nothing blocks the group", () => {
    const status = groupCardStatus(group(), [downtime], TZ, NOW);
    expect(status).toMatchObject({ badge: "online", change: "none", blocked: false });
    expect(status).not.toHaveProperty("unblock");
  });

  it("ends a pause alone with the pause's own Unblock", () => {
    const status = groupCardStatus(group(paused), [downtime], TZ, NOW);
    expect(status).toMatchObject({ badge: "blocked", change: "blocked", blocked: true, unblock: { run: "unblockNow" } });
    expect(status.line).toBeTruthy();
  });

  it("unblocks the group while a window blocks it too, so a yes to an ask does not leave it blocked", () => {
    expect(groupCardStatus(group(paused), [downtime], TZ, EVENING).unblock).toEqual({ run: "unblock" });
    expect(groupCardStatus(group({ access: "blocked" }), [downtime], TZ, EVENING)).toMatchObject({ blocked: true, unblock: { run: "unblock" } });
  });

  it("lifts the Block button default for the group while it alone blocks", () => {
    const tv = group({ internetRuleIds: [], blockButtonRuleId: "r-video" });
    expect(groupCardStatus(tv, [video], TZ, NOW).unblock).toEqual({ run: "pauseRule", ruleId: "r-video", name: "Video" });
  });

  it("turns the Blocked switch on while the Block button default blocks, as the badge reads", () => {
    const tv = group({ internetRuleIds: [], blockButtonRuleId: "r-video" });
    expect(groupCardStatus(tv, [video], TZ, NOW)).toMatchObject({ badge: "blocked", blocked: true });
    expect(groupCardStatus(tv, [video], TZ, NOW)).not.toHaveProperty("block");
    expect(groupCardStatus(tv, [video], TZ, EVENING)).toMatchObject({ badge: "online", blocked: false, block: { run: "block" } });
  });

  it("says turning the switch on puts back a lifted default, by the lift's own undo", () => {
    const tv = group({ internetRuleIds: [], blockButtonRuleId: "r-video" });
    const lifted = (kind: "pause" | "allow") =>
      rule({ ...video, groupPauses: [{ groupId: "g1", pause: { active: true, until: "2026-10-15T21:30:00Z", kind, by: null } }] });
    expect(groupCardStatus(tv, [lifted("pause")], TZ, NOW)).toMatchObject({ badge: "unblocked", blocked: false, block: { run: "resumeRule", ruleId: "r-video", name: "Video" } });
    expect(groupCardStatus(tv, [lifted("allow")], TZ, NOW).block).toEqual({ run: "resume" });
  });
});
