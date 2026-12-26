import { describe, expect, it } from "vitest";

import { ENGLISH } from "@/i18n/english";
import { applyDeviceSheet, deviceSheet, runDeviceHeaderAction } from "@/lib/device-block-writes";
import type { AskSheetOption } from "@/lib/group-ask";
import type { GroupPauseSheetTarget } from "@/lib/group-pause-sheet";
import { answerAsk, applyGroupPause, applyGroupSheet, applyRulePause, resumeGroupRules, runGroupHeaderAction, toggleRuleEnabled } from "@/lib/group-writes";
import type { HouseholdLists } from "@/lib/household-state";
import type { HouseholdStore, MutateOptions } from "@/lib/household-store";
import type { PauseSheetRequest } from "@/lib/pause-sheet";
import type { Device, DeviceOverride, Group, GroupAsk } from "@/lib/types";

/* What each choice about one device sends and says, and what a group's own actions do to its devices' rows. The sheets are in group-pause-sheet.test.ts. */

const TZ = "America/New_York";
// Thursday 24 December 2026, 2:00 PM in New York.
const NOW = new Date("2026-12-24T19:00:00Z");
const THREE = "2026-12-24T20:00:00.000Z";
const FOUR = "2026-12-24T21:00:00.000Z";
const nick = { accountId: "a1", name: "Nick" };
const OFF = { active: false, until: null, by: null };

const cassie: Group = {
  id: "g1",
  kind: "family",
  name: "Cassie",
  monogram: null,
  familyRole: "child",
  deviceCount: 2,
  suspension: OFF,
  allowance: OFF,
  internetRuleIds: [],
  dohOverrideUrl: null,
  access: "available",
};
const paused: Group = { ...cassie, suspension: { active: true, until: THREE, by: nick } };

const MAC = "02:00:00:00:00:01";
const AT = "/api/v1/devices/02%3A00%3A00%3A00%3A00%3A01";
const ipad = (...overrides: DeviceOverride[]): Device => ({ mac: MAC, hostname: "ipad-7", name: "Cassie’s iPad", groupId: "g1", ...(overrides.length ? { overrides } : {}) }) as Device;
const row = (ruleId: string, kind: DeviceOverride["kind"], until = FOUR): DeviceOverride => ({ ruleId, kind, until, by: nick });

type Sent = { path: string; method?: string; body?: unknown };
type Send = (path: string, init?: { method?: string; body?: unknown }) => Promise<unknown>;

/** A store's mutate that records each request and its options, and what the household shows before the answer comes back. */
function recorder(lists: HouseholdLists = { groups: [], devices: [] }) {
  const sent: Sent[] = [];
  const options: MutateOptions[] = [];
  let shown = lists;
  const send: Send = async (path, init) => {
    sent.push({ path, ...init });
    return {};
  };
  const mutate = (async (run: (request: Send) => Promise<unknown>, given: MutateOptions = {}) => {
    options.push(given);
    if (given.optimistic) shown = given.optimistic(shown);
    return run(send);
  }) as unknown as HouseholdStore["mutate"];
  const undo = async () => {
    sent.length = 0;
    await options.at(-1)!.feedback!.action!.run(send as never);
    return sent;
  };
  return { sent, options, mutate, undo, shown: () => shown, notice: () => options.at(-1)?.feedback?.notice };
}

const block = { kind: "block", mode: "pause" } as const;
const unblock = { kind: "unblock", mode: "pause" } as const;
const social: GroupPauseSheetTarget = { kind: "rule", ruleIds: ["r-social"], name: "Social", mode: "pause", wording: "unblock" };

async function choose(target: GroupPauseSheetTarget, request: PauseSheetRequest, device = ipad(), group = cassie) {
  const store = recorder();
  await applyDeviceSheet(store.mutate, device, group, target, request, TZ, NOW, ENGLISH);
  return store;
}

describe("a choice on one device's sheet", () => {
  const cases: [string, GroupPauseSheetTarget, PauseSheetRequest, Sent, string | undefined][] = [
    ["blocks for a while", block, { kind: "pauseFor", minutes: 60 }, { path: `${AT}/block`, method: "POST", body: { until: THREE } }, "All internet blocked for Cassie’s iPad until 3:00 PM."],
    ["blocks until a time", block, { kind: "pauseUntil", until: FOUR }, { path: `${AT}/block`, method: "POST", body: { until: FOUR } }, "All internet blocked for Cassie’s iPad until 4:00 PM."],
    ["keeps it blocked longer", { ...block, mode: "extend" }, { kind: "extend", minutes: 30 }, { path: `${AT}/extend`, method: "POST", body: { of: "block", minutes: 30 } }, undefined],
    ["unblocks until what blocks it ends", unblock, { kind: "current" }, { path: `${AT}/unblock`, method: "POST", body: {} }, "Cassie’s iPad unblocked until the block ends."],
    ["unblocks until the time the choice named", unblock, { kind: "current", ends: THREE }, { path: `${AT}/unblock`, method: "POST", body: {} }, "Cassie’s iPad unblocked until 3:00 PM."],
    ["unblocks for a while", unblock, { kind: "pauseFor", minutes: 60 }, { path: `${AT}/unblock`, method: "POST", body: { until: THREE } }, "Cassie’s iPad unblocked until 3:00 PM."],
    ["keeps it unblocked longer", { ...unblock, mode: "extend" }, { kind: "extend", minutes: 60 }, { path: `${AT}/extend`, method: "POST", body: { of: "unblock", minutes: 60 } }, undefined],
    ["unblocks one rule", social, { kind: "pauseFor", minutes: 60 }, { path: `${AT}/unblock`, method: "POST", body: { ruleId: "r-social", until: THREE } }, "Social unblocked for Cassie’s iPad until 3:00 PM."],
    ["keeps one rule unblocked longer", { ...social, mode: "extend" }, { kind: "extend", minutes: 30 }, { path: `${AT}/extend`, method: "POST", body: { ruleId: "r-social", minutes: 30 } }, undefined],
  ];

  it.each(cases)("%s with one request to that device", async (_, target, request, expected, notice) => {
    const store = await choose(target, request);
    expect(store.sent).toEqual([expected]);
    expect(store.notice()).toBe(notice);
    // One write at a time for the group and its devices.
    expect(store.options[0]!.groupId).toBe("g1");
  });

  it("names the time its sheet's first choice named, for a person and for things", async () => {
    const games: Group = { ...cassie, kind: "things", name: "Games", familyRole: null };
    const nintendo = { ...ipad(), name: "Nintendo Switch" };
    for (const [device, of, name] of [[ipad(), cassie, "Cassie’s iPad"], [nintendo, games, "Nintendo Switch"]] as const) {
      for (const [until, body] of [[THREE, {}], [null, { until: "2026-12-24T19:30:00.000Z" }]] as const) {
        const group = { ...of, suspension: { active: true, until, by: nick } };
        const [first] = deviceSheet(device, group, [], unblock, TZ, NOW, undefined, ENGLISH).options;
        const store = await choose(unblock, first!.request, device, group);
        expect(store.sent).toEqual([{ path: `${AT}/unblock`, method: "POST", body }]);
        // From a block with no end the first choice is 30 minutes, which it sends.
        expect(store.notice()).toBe(`${name} unblocked until ${until ? "3:00" : "2:30"} PM.`);
      }
    }
  });

  it("starts a rule's notice with a capital, as its group's does", async () => {
    const target = { ...social, name: "kid apps" };
    const lift = { kind: "pauseFor", minutes: 60 } as const;
    expect((await choose(target, lift)).notice()).toBe("Kid apps unblocked for Cassie’s iPad until 3:00 PM.");
    const group = recorder();
    await applyGroupSheet(group.mutate, cassie, target, lift, TZ, NOW, ENGLISH);
    expect(group.notice()).toBe("Kid apps unblocked for Cassie until 3:00 PM.");
    const button = recorder();
    await runDeviceHeaderAction(button.mutate, ipad(row("r-kids", "pause")), "resumeRule", "r-kids", "kid apps", NOW, ENGLISH);
    expect(button.notice()).toBe("Kid apps blocked again for Cassie’s iPad.");
  });

  it("sends nothing for a choice its sheet never offers", async () => {
    for (const target of [block, social]) expect((await choose(target, { kind: "current" })).sent).toEqual([]);
  });

  it("goes by the network's name for a device with none in FamilyFi, and Unnamed device without either", async () => {
    const bare = { ...ipad(), name: undefined };
    expect((await choose(unblock, { kind: "current" }, bare)).notice()).toBe("ipad-7 unblocked until the block ends.");
    expect((await choose(unblock, { kind: "current" }, { ...bare, hostname: null })).notice()).toBe("Unnamed device unblocked until the block ends.");
  });

  it("undoes a block, an unblock and one rule's unblock on that device alone", async () => {
    const until = { kind: "pauseUntil", until: FOUR } as const;
    expect(await (await choose(block, until)).undo()).toEqual([{ path: `${AT}/resume`, method: "POST", body: { of: "block" } }]);
    expect(await (await choose(social, until)).undo()).toEqual([{ path: `${AT}/resume`, method: "POST", body: { ruleId: "r-social" } }]);
    // Blocked with its group: the group's block is still there to go back to.
    for (const request of [until, { kind: "current" } as const]) {
      const store = await choose(unblock, request, ipad(), paused);
      expect(store.options[0]!.feedback!.action!.label).toBe("Undo");
      expect(await store.undo()).toEqual([{ path: `${AT}/resume`, method: "POST", body: { of: "unblock" } }]);
    }
  });

  it("offers no Undo for an unblock that ended the device's own block", async () => {
    for (const group of [cassie, paused]) {
      const store = await choose(unblock, { kind: "pauseUntil", until: FOUR }, ipad(row("internet", "block")), group);
      expect(store.options[0]!.feedback).toEqual({ notice: "Cassie’s iPad unblocked until 4:00 PM." });
    }
    // A block that is already over was not ended by this.
    expect((await choose(unblock, { kind: "current" }, ipad(row("internet", "block", NOW.toISOString())))).options[0]!.feedback!.action).toBeDefined();
  });
});

describe("one device's button, at once", () => {
  it("ends its own block, its unblock or one rule's, with one request to that device", async () => {
    const store = recorder();
    await runDeviceHeaderAction(store.mutate, ipad(), "unblockNow", undefined, undefined, undefined, ENGLISH);
    await runDeviceHeaderAction(store.mutate, ipad(), "resume", undefined, undefined, undefined, ENGLISH);
    await runDeviceHeaderAction(store.mutate, ipad(), "resumeRule", "r-social", undefined, undefined, ENGLISH);
    expect(store.sent).toEqual([
      { path: `${AT}/unblock`, method: "POST", body: {} },
      { path: `${AT}/resume`, method: "POST", body: { of: "unblock" } },
      { path: `${AT}/resume`, method: "POST", body: { ruleId: "r-social" } },
    ]);
    expect(store.options.map((item) => item.groupId)).toEqual(["g1", "g1", "g1"]);
  });

  it("sends nothing to put back a rule it wasn't given", async () => {
    const store = recorder();
    await runDeviceHeaderAction(store.mutate, ipad(), "resumeRule", undefined, undefined, undefined, ENGLISH);
    expect(store.sent).toEqual([]);
  });

  it("says which rule blocks it again, and Undo lifts it until when it was lifted", async () => {
    const store = recorder();
    await runDeviceHeaderAction(store.mutate, ipad(row("r-social", "pause", FOUR)), "resumeRule", "r-social", "Social", NOW, ENGLISH);
    expect(store.notice()).toBe("Social blocked again for Cassie’s iPad.");
    expect(await store.undo()).toEqual([{ path: `${AT}/unblock`, method: "POST", body: { ruleId: "r-social", until: FOUR } }]);
  });
});

describe("a yes to a child's ask about one device", () => {
  const ask: GroupAsk = { id: "ask-1", about: "pause", deviceMac: MAC, state: "waiting", at: NOW.toISOString(), expiresAt: FOUR };
  const option: AskSheetOption = { label: "Unblock", note: "ends its block now", request: { kind: "unblockDevice", mac: MAC } };

  it("answers the ask alone, and leaves every device of the group as it shows", async () => {
    const asking = { ...cassie, ask };
    const kindle = { ...ipad(row("internet", "block")), mac: "02:00:00:00:00:02" };
    const store = recorder({ groups: [asking], devices: [kindle] });
    await answerAsk(store.mutate, asking, ask, option, undefined, NOW, undefined, undefined, ENGLISH);
    expect(store.sent).toEqual([{ path: "/api/v1/groups/g1/asks/ask-1/answer", method: "POST", body: { answer: "yes" } }]);
    // The line goes at once, and the group's other devices keep what they have.
    expect(store.shown().groups[0]!.ask?.state).toBe("yes");
    expect(store.shown().devices).toEqual([kindle]);
  });
});

describe.each(["family", "things"] as const)("a %s group's own actions, over what its devices do apart from it", (kind) => {
  const group: Group = { ...cassie, kind };
  const elsewhere = { ...ipad(row("internet", "block"), row("r-social", "pause")), mac: "02:00:00:00:00:09", groupId: "g2" };
  const lists = (): HouseholdLists => ({ groups: [group], devices: [ipad(row("internet", "allow"), row("r-social", "pause"), row("r-video", "allow")), elsewhere] });
  const ask: GroupAsk = { id: "ask-1", about: "pause", minutes: 30, state: "waiting", at: NOW.toISOString(), expiresAt: FOUR };
  const ruleAsk: GroupAsk = { ...ask, about: "rule", ruleId: "r-social" };
  const answer = (request: AskSheetOption["request"]): AskSheetOption => ({ label: "", note: "", request });
  const pauseRule = { kind: "unblockFor", run: "pauseRule", ruleId: "r-social", name: "Social", minutes: 30 } as const;
  type Mutate = HouseholdStore["mutate"];
  const after = async (act: (mutate: Mutate) => unknown, from = lists()) => {
    const store = recorder(from);
    await act(store.mutate);
    return store.shown().devices;
  };

  it.each<[string, (mutate: Mutate) => unknown]>([
    ["Block", (mutate) => applyGroupPause(mutate, group, { kind: "pauseUntil", until: null }, TZ, NOW, ENGLISH)],
    ["Block from its sheet", (mutate) => applyGroupSheet(mutate, group, block, { kind: "pauseFor", minutes: 30 }, TZ, NOW, ENGLISH)],
    ["Unblock until the block ends", (mutate) => applyGroupSheet(mutate, group, unblock, { kind: "current" }, TZ, NOW, ENGLISH)],
    ["Unblock until a time", (mutate) => applyGroupSheet(mutate, group, unblock, { kind: "pauseUntil", until: FOUR }, TZ, NOW, ENGLISH)],
    ["Unblock at once", (mutate) => runGroupHeaderAction(mutate, group, "unblockNow")],
    ["Resume", (mutate) => runGroupHeaderAction(mutate, group, "resume")],
    ["a yes to unblock", (mutate) => answerAsk(mutate, group, ask, answer({ kind: "asked" }), undefined, NOW, undefined, undefined, ENGLISH)],
    ["a yes to unblock for a while", (mutate) => answerAsk(mutate, group, ask, answer({ kind: "unblockFor", run: "unblockNow", minutes: 30 }), undefined, NOW, undefined, undefined, ENGLISH)],
    ["More time on its block", (mutate) => applyGroupPause(mutate, group, { kind: "extend", minutes: 30 }, TZ, NOW, ENGLISH)],
    ["More time on its unblock", (mutate) => applyGroupSheet(mutate, group, { ...unblock, mode: "extend" }, { kind: "extend", minutes: 30 }, TZ, NOW, ENGLISH)],
    ["More time on one rule", (mutate) => applyGroupSheet(mutate, group, { ...social, mode: "extend" }, { kind: "extend", minutes: 30 }, TZ, NOW, ENGLISH)],
    ["Unblock <rule>", (mutate) => applyGroupSheet(mutate, group, social, { kind: "pauseFor", minutes: 30 }, TZ, NOW, ENGLISH)],
    ["Block <rule> again", (mutate) => resumeGroupRules(mutate, group, ["r-social"], { name: "Social", until: null }, ENGLISH)],
    ["a rule area's Resume", (mutate) => resumeGroupRules(mutate, group, ["r-social"], undefined, ENGLISH)],
    ["a yes to time off a rule", (mutate) => answerAsk(mutate, group, ruleAsk, answer({ kind: "asked" }), "Social", NOW, undefined, undefined, ENGLISH)],
    ["a yes to its Block button rule for a while", (mutate) => answerAsk(mutate, group, ask, answer(pauseRule), undefined, NOW, undefined, undefined, ENGLISH)],
  ])("%s drops its devices' own blocks and lifts at once", async (_, act) => {
    // The key goes, as the server leaves it out; another group's device keeps its own.
    expect(await after(act)).toStrictEqual([ipad(), elsewhere]);
  });

  it.each<[string, (mutate: Mutate) => unknown]>([
    ["a rule paused for everyone", (mutate) => applyRulePause(mutate, { id: "r-social", name: "Social" }, { kind: "pauseFor", minutes: 30 }, TZ, NOW, ENGLISH)],
    ["a rule switched off", (mutate) => toggleRuleEnabled(mutate, { id: "r-social", name: "Social", enabled: true }, ENGLISH)],
    ["Not now", (mutate) => answerAsk(mutate, group, ask, answer({ kind: "decline" }), undefined, NOW, undefined, undefined, ENGLISH)],
  ])("%s leaves them", async (_, act) => {
    expect(await after(act)).toStrictEqual(lists().devices);
  });
});
