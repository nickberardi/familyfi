import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";

import { askSheetChoices, askSheetCustom, askSheetTitle, groupAskLine } from "@/lib/group-ask";
import { answerAsk, runGroupCardAction } from "@/lib/group-writes";
import type { HouseholdLists } from "@/lib/household-state";
import type { ApiRequest } from "@/lib/api-client";
import type { HouseholdStore, MutateOptions, NoticeAction } from "@/lib/household-store";
import type { Rule } from "@/lib/rules";
import { askWaitChoices, askWaitLabel } from "@/lib/settings-copy";
import { setAskWait } from "@/lib/settings-writes";
import type { Device, Group, GroupAsk } from "@/lib/types";
import { groupCardControls } from "@/ui/group-card-controls";
import { categories } from "../helpers/filter-values";

const TZ = "America/New_York";
// Monday 16 November 2026, 10:30 PM in New York.
const NOW = new Date("2026-11-17T03:30:00Z");

const bedtime = {
  id: "r1",
  name: "Bedtime",
  kind: "internet",
  scope: "group",
  groupIds: ["g1"],
  networkIds: [],
  enabled: true,
  pause: { active: false, until: null, by: null },
  groupPauses: [],
  mode: "scheduled",
  windows: [{ name: "", days: [0, 1, 2, 3, 4, 5, 6], start: "21:00", end: "07:00" }],
  useGeneratedName: false,
  policyNames: [],
} as unknown as Rule;

const ruleAsk: GroupAsk = { id: "a1", about: "rule", ruleId: "r1", minutes: 30, state: "waiting", at: "2026-11-17T03:25:00Z", expiresAt: "2026-11-17T04:25:00Z" };
const pauseAsk: GroupAsk = { id: "a2", about: "pause", state: "waiting", at: "2026-11-17T03:25:00Z", expiresAt: "2026-11-17T04:25:00Z" };

function emma(ask: GroupAsk | undefined): Group {
  return {
    id: "g1",
    kind: "family",
    name: "Emma",
    familyRole: "child",
    deviceCount: 1,
    suspension: { active: false, until: null, by: null },
    allowance: { active: false, until: null, by: null },
    ...(ask ? { ask } : {}),
  } as unknown as Group;
}

/** A store's mutate that records what each write sends, and what it shows before the answer comes back. */
function recorder(lists: HouseholdLists) {
  const sent: { path: string; init?: { method?: string; body?: unknown }; options: MutateOptions }[] = [];
  let shown = lists;
  const mutate = (async (run: (send: (path: string, init?: { method?: string; body?: unknown }) => Promise<unknown>) => Promise<unknown>, options: MutateOptions = {}) => {
    if (options.optimistic) shown = options.optimistic(shown);
    await run(async (path, init) => {
      sent.push({ path, init, options });
      return {};
    });
    return {};
  }) as unknown as HouseholdStore["mutate"];
  return { sent, mutate, shown: () => shown };
}

describe("a child's ask, as a parent answers it", () => {
  it("shows the line while the ask waits, and opens the answer sheet from it", () => {
    const opened: unknown[] = [];
    const controls = groupCardControls(emma(ruleAsk), [bedtime], TZ, NOW, (tap) => runGroupCardAction((async () => undefined) as never, emma(ruleAsk), tap, (target) => opened.push(target), ENGLISH), undefined, undefined, undefined, ENGLISH);
    expect(controls.ask).toMatchObject({ label: "Asked for 30 more minutes", at: "10:25 PM", testID: "group-ask-g1", lineTestID: "group-ask-line-g1" });
    controls.ask!.onPress();
    expect(opened).toEqual([{ kind: "ask" }]);
    expect(groupCardControls(emma(undefined), [bedtime], TZ, NOW, () => undefined, undefined, undefined, undefined, ENGLISH).ask).toBeNull();
    expect(groupAskLine(emma({ ...ruleAsk, state: "no" }), NOW, undefined, ENGLISH)).toBeNull();
    // The sheet names a shared Thing: time off its rule is not the child's own.
    const tvAsk = { ...ruleAsk, from: { groupId: "g1", name: "Emma" } };
    expect(askSheetTitle({ name: "Den TV" }, tvAsk, undefined, ENGLISH)).toBe("Emma asked for 30 more minutes on Den TV");
    expect(groupAskLine(emma(tvAsk), NOW, undefined, ENGLISH)).toBe("Emma asked for 30 more minutes");
  });

  it("says yes as asked with the ask's answer, and takes the line away at once", async () => {
    const { sent, mutate, shown } = recorder({ groups: [emma(ruleAsk)], devices: [] });
    const [asked] = askSheetChoices(ruleAsk, [bedtime], TZ, NOW, 30, undefined, undefined, ENGLISH);
    await answerAsk(mutate, emma(ruleAsk), ruleAsk, asked as never, "Bedtime", NOW, undefined, undefined, ENGLISH);
    expect(sent[0]).toMatchObject({ path: "/api/v1/groups/g1/asks/a1/answer", init: { method: "POST", body: { answer: "yes" } } });
    expect(sent[0]!.options.feedback?.notice).toBe("Bedtime is off for Emma until 11:00 PM.");
    expect(shown().groups[0]!.ask?.state).toBe("yes");
    expect(groupAskLine(shown().groups[0]!, NOW, undefined, ENGLISH)).toBeNull();
  });

  it("says yes for a time of the parent's own, as a time on the answer", async () => {
    const { sent, mutate } = recorder({ groups: [emma(ruleAsk)], devices: [] });
    const option = askSheetCustom({ kind: "for", minutes: 15 }, ruleAsk, [bedtime], TZ, NOW, undefined, ENGLISH)!;
    await answerAsk(mutate, emma(ruleAsk), ruleAsk, option, "Bedtime", NOW, undefined, undefined, ENGLISH);
    expect(sent[0]!.init).toEqual({ method: "POST", body: { answer: "yes", until: "2026-11-17T03:45:00.000Z" } });
    const ends = askSheetChoices(ruleAsk, [bedtime], TZ, NOW, 30, undefined, undefined, ENGLISH).find((choice) => choice.label === "Until Bedtime ends")!;
    await answerAsk(mutate, emma(ruleAsk), ruleAsk, ends as never, "Bedtime", NOW, undefined, undefined, ENGLISH);
    expect(sent[1]!.init).toEqual({ method: "POST", body: { answer: "yes", until: "2026-11-17T12:00:00.000Z" } });
  });

  it("runs the card's own Unblock: a pause that alone blocks ends at once, and the ask closes on the server", async () => {
    const paused = { ...emma(pauseAsk), suspension: { active: true, until: null, by: null } } as Group;
    const { sent, mutate } = recorder({ groups: [paused], devices: [] });
    const [unblock] = askSheetChoices(pauseAsk, [], TZ, NOW, 30, paused, undefined, ENGLISH);
    expect(unblock).toMatchObject({ label: "Unblock", note: "ends the block now", request: { kind: "unblock", run: "unblockNow" } });
    await answerAsk(mutate, paused, pauseAsk, unblock as never, undefined, NOW, undefined, undefined, ENGLISH);
    expect(sent[0]).toMatchObject({ path: "/api/v1/groups/g1/unblock", init: { method: "POST", body: {} } });
  });

  it("opens the card's own Unblock sheet when the Unblock asks how long, sending nothing itself", async () => {
    const paused = { ...emma(pauseAsk), suspension: { active: true, until: null, by: null } } as Group;
    const { sent, mutate } = recorder({ groups: [paused], devices: [] });
    const [unblock] = askSheetChoices(pauseAsk, [bedtime], TZ, NOW, 30, paused, undefined, ENGLISH);
    expect(unblock).toMatchObject({ label: "Unblock", note: "ends the block and lifts Bedtime, for as long as you choose" });
    const opened: unknown[] = [];
    await answerAsk(mutate, paused, pauseAsk, unblock as never, undefined, NOW, (target) => opened.push(target), undefined, ENGLISH);
    expect(opened).toEqual([{ kind: "unblock", mode: "pause" }]);
    expect(sent).toEqual([]);
    // Nothing to unblock: the card's button is Block, so only Not now is offered.
    expect(askSheetChoices(pauseAsk, [], TZ, NOW, 30, emma(pauseAsk), undefined, ENGLISH).map((choice) => choice.label)).toEqual(["Not now"]);
  });

  it("offers the length a child asked to be unblocked for, as a break in a block a parent set", async () => {
    const timed: GroupAsk = { ...pauseAsk, minutes: 30 };
    // Blocked until 12:39 AM by a parent: a yes for 30 minutes blocks again at 11 PM.
    const paused = { ...emma(timed), suspension: { active: true, until: "2026-11-17T05:39:00Z", by: null } } as Group;
    expect(groupAskLine(paused, NOW, undefined, ENGLISH)).toBe("Asked to be unblocked for 30 minutes");
    const [allow, unblock] = askSheetChoices(timed, [], TZ, NOW, 30, paused, undefined, ENGLISH);
    expect(allow).toMatchObject({ label: "Allow 30 minutes", note: "blocks again at 11:00 PM", request: { kind: "unblockFor", run: "unblockNow", minutes: 30 } });
    expect(unblock).toMatchObject({ label: "Unblock", note: "ends the block now" });
    const { sent, mutate, shown } = recorder({ groups: [paused], devices: [] });
    await answerAsk(mutate, paused, timed, allow as never, undefined, NOW, undefined, TZ, ENGLISH);
    expect(sent[0]).toMatchObject({ path: "/api/v1/groups/g1/asks/a2/answer", init: { method: "POST", body: { answer: "yes", until: "2026-11-17T04:00:00.000Z" } } });
    expect(sent[0]!.options.feedback).toMatchObject({ notice: "Emma unblocked until 11:00 PM, then blocked again." });
    expect(shown().groups[0]!.ask?.state).toBe("yes");
    // A block that ends first: Unblock alone, as it ends the block anyway.
    const ending = { ...paused, suspension: { active: true, until: "2026-11-17T03:45:00Z", by: null } } as Group;
    expect(askSheetChoices(timed, [], TZ, NOW, 30, ending, undefined, ENGLISH).map((choice) => choice.label)).toEqual(["Unblock", "Not now"]);
  });

  it("offers the length a child asked to unblock a Thing for, as its Unblock sheet would give it", async () => {
    const video = { ...bedtime, id: "r-video", name: "Video", kind: "filter", filterValues: categories(4), mode: "always", windows: [], groupIds: ["tv"] } as unknown as Rule;
    const timed: GroupAsk = { ...pauseAsk, minutes: 120, from: { groupId: "g1", name: "Cassie" } };
    const tv = { ...emma(timed), id: "tv", kind: "things", name: "TV", familyRole: null, blockButtonRuleId: "r-video" } as unknown as Group;
    expect(groupAskLine(tv, NOW, undefined, ENGLISH)).toBe("Cassie asked to unblock it for 2 hours");
    const [allow] = askSheetChoices(timed, [video], TZ, NOW, 30, tv, undefined, ENGLISH);
    expect(allow).toMatchObject({ label: "Allow 2 hours", note: "lifts Video until 12:30 AM", request: { kind: "unblockFor", run: "pauseRule", ruleId: "r-video", minutes: 120 } });
    const { sent, mutate } = recorder({ groups: [tv], devices: [] });
    await answerAsk(mutate, tv, timed, allow as never, undefined, NOW, undefined, TZ, ENGLISH);
    expect(sent[0]).toMatchObject({ path: "/api/v1/groups/tv/asks/a2/answer", init: { method: "POST", body: { answer: "yes", until: "2026-11-17T05:30:00.000Z" } } });
    // The sheet's own notice, whose Undo puts Video back.
    const { notice, action } = sent[0]!.options.feedback as { notice: string; action: NoticeAction };
    expect(notice).toBe("Video unblocked for TV until 12:30 AM.");
    expect(action.label).toBe("Undo");
    const undone: unknown[] = [];
    await action.run((async (path: string, init: unknown) => undone.push([path, init])) as unknown as ApiRequest);
    expect(undone).toEqual([["/api/v1/groups/tv/resume", { method: "POST", body: { ruleId: "r-video" } }]]);
  });

  it("offers Undo on a yes that lifts all a group's rules, but not once it ended the group's block too", async () => {
    const timed: GroupAsk = { ...pauseAsk, minutes: 30 };
    const allow = { label: "Allow 30 minutes", note: "", request: { kind: "unblockFor", run: "unblock", minutes: 30 } };
    const answer = async (group: Group) => {
      const { sent, mutate } = recorder({ groups: [group], devices: [] });
      await answerAsk(mutate, group, timed, allow as never, undefined, NOW, undefined, TZ, ENGLISH);
      return sent[0]!.options.feedback as { action?: NoticeAction };
    };
    const undone: unknown[] = [];
    const { action } = await answer(emma(timed));
    await action!.run((async (path: string, init: unknown) => undone.push([path, init])) as unknown as ApiRequest);
    expect(undone).toEqual([["/api/v1/groups/g1/resume", { method: "POST", body: { of: "unblock" } }]]);
    expect((await answer({ ...emma(timed), suspension: { active: true, until: null, by: null } } as Group)).action).toBeUndefined();
  });

  it("says Not now with the ask's answer", async () => {
    const { sent, mutate, shown } = recorder({ groups: [emma(pauseAsk)], devices: [] });
    const notNow = askSheetChoices(pauseAsk, [], TZ, NOW, 30, undefined, undefined, ENGLISH).at(-1)!;
    expect(notNow.label).toBe("Not now");
    await answerAsk(mutate, emma(pauseAsk), pauseAsk, notNow as never, undefined, NOW, undefined, undefined, ENGLISH);
    expect(sent[0]).toMatchObject({ path: "/api/v1/groups/g1/asks/a2/answer", init: { method: "POST", body: { answer: "no" } } });
    expect(shown().groups[0]!.ask?.state).toBe("no");
  });
});

describe("Settings' waits for asks", () => {
  it("lists each wait, with one set elsewhere among them", () => {
    expect(askWaitChoices("wait", 30, ENGLISH).map((choice) => choice.label)).toEqual(["Right away", "After 15 minutes", "After 30 minutes", "After an hour", "After 2 hours"]);
    expect(askWaitChoices("timeout", 45, ENGLISH).map((choice) => choice.value)).toEqual([5, 15, 30, 45, 60, 120, 240, 1440]);
    expect(askWaitLabel(1440, "timeout", ENGLISH)).toBe("For a day");
    expect(askWaitLabel(90, "timeout", ENGLISH)).toBe("For 1 hour 30 minutes");
  });

  it("saves each wait on the household's settings", async () => {
    const { sent, mutate } = recorder({ groups: [], devices: [] });
    await setAskWait(mutate, { askTimeoutMinutes: 120 });
    await setAskWait(mutate, { askWaitMinutes: 0 });
    expect(sent.map((item) => item.init)).toEqual([
      { method: "PUT", body: { askTimeoutMinutes: 120 } },
      { method: "PUT", body: { askWaitMinutes: 0 } },
    ]);
  });
});

describe("a child's ask about their own device, when only it is blocked", () => {
  const ipad = { mac: "02:00:00:00:00:01", hostname: "ipad-7", name: "Cassie’s iPad" };
  const deviceAsk: GroupAsk = { ...pauseAsk, deviceMac: ipad.mac };
  const cassie = (ask: GroupAsk) => ({ ...emma(ask), name: "Cassie" });

  it("names the device on the card's line and the sheet's title", () => {
    expect(groupAskLine(cassie(deviceAsk), NOW, [ipad], ENGLISH)).toBe("Asked to unblock Cassie’s iPad");
    expect(askSheetTitle(cassie(deviceAsk), deviceAsk, [ipad], ENGLISH)).toBe("Cassie asked to unblock Cassie’s iPad");
    // The length is not said: a yes ends the device's block for good.
    expect(groupAskLine(cassie({ ...deviceAsk, minutes: 30 }), NOW, [ipad], ENGLISH)).toBe("Asked to unblock Cassie’s iPad");
    // A list without the device still never says the group is what's blocked.
    expect(groupAskLine(cassie(deviceAsk), NOW, undefined, ENGLISH)).toBe("Asked to unblock one device");
    expect(groupCardControls(cassie(deviceAsk), [], TZ, NOW, () => undefined, true, [ipad as unknown as Device], undefined, ENGLISH).ask?.label).toBe("Asked to unblock Cassie’s iPad");
  });

  it("offers Unblock and Not now, even when the child asked for a length", () => {
    const unblock = { label: "Unblock", note: "ends its block now", request: { kind: "unblockDevice", mac: ipad.mac } };
    for (const ask of [deviceAsk, { ...deviceAsk, minutes: 30 }]) {
      for (const group of [undefined, cassie(ask)]) {
        const choices = askSheetChoices(ask, [bedtime], TZ, NOW, 30, group, undefined, ENGLISH);
        expect(choices).toEqual([unblock, { label: "Not now", note: "they can ask again at 11:00 PM", request: { kind: "decline" } }]);
      }
    }
  });
});
