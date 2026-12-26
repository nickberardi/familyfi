import type { Words } from "@/i18n/words";
import { formatClock } from "./display";
import { groupAddedNotice, groupEditBody, newGroupBody, type GroupEditDraft, type NewGroupDraft } from "./group-form";
import { groupPath, type GroupRuleRun, type GroupRun } from "./group-actions";
import type { GroupPauseSheetTarget, GroupSheetTarget } from "./group-pause-sheet";
import { TransportError, type ApiRequest } from "./api-client";
import type { HouseholdStore, NoticeAction } from "./household-store";
import type { AskSheetOption } from "./group-ask";
import type { PauseSheetRequest } from "./pause-sheet";
import { ruleName, type InternetRulePreset, type Rule } from "./rules";
import { deviceBulkCopy } from "./device-list";
import { assignDeviceLocally, type HouseholdLists } from "./household-state";
import { ruleToggleNotice } from "./rule-list";
import type { Device, Group, GroupAsk } from "./types";

/**
 * The internet writes every client sends from a card or a pause sheet, with their notices. A
 * group is blocked and unblocked, as a whole or from one of its rules; a rule is paused for every
 * group it covers.
 */

type Mutate = HouseholdStore["mutate"];

/** When a sheet's choice ends, from the tap (`now`); null for no end. */
export function pauseUntil(request: Exclude<PauseSheetRequest, { kind: "extend" } | { kind: "current" }>, now: Date): string | null {
  return request.kind === "pauseFor" ? new Date(now.getTime() + request.minutes * 60_000).toISOString() : request.until;
}

/** "Undo" beside a notice, and the write that takes it back. */
export const undoAction = (run: NoticeAction["run"], { t }: Words): NoticeAction => ({ label: t("groups.noticeUndo"), run });

/** A rule's name where it starts a notice: "Kid apps" for a rule named "kid apps". */
export const capitalised = (name: string) => `${name.charAt(0).toUpperCase()}${name.slice(1)}`;

/** "All internet blocked for Emma until 6:00 PM.": a group's or a device's block; `until` null with no end. */
export function blockedNotice(name: string, until: string | null, timezone: string, words: Words): string {
  return until ? words.t("groups.noticeBlockedUntil", { name, time: formatClock(new Date(until), timezone, words) }) : words.t("groups.noticeBlocked", { name });
}

/** "Emma unblocked until 6:00 PM.": a group's or a device's; `until` null with no end, undefined when it lasts as long as what blocks it. */
export function unblockedNotice(name: string, until: string | null | undefined, timezone: string, words: Words): string {
  if (until === undefined) return words.t("groups.noticeUnblockedUntilEnd", { name });
  return until ? words.t("groups.noticeUnblockedUntil", { name, time: formatClock(new Date(until), timezone, words) }) : words.t("groups.noticeUnblocked", { name });
}

/** "Video unblocked for Emma until 6:00 PM.": one rule, for a group or a device. */
export function ruleUnblockedNotice(ruleName: string, name: string, until: string | null, timezone: string, words: Words): string {
  const rule = capitalised(ruleName);
  return until ? words.t("groups.noticeRuleUnblockedUntil", { rule, name, time: formatClock(new Date(until), timezone, words) }) : words.t("groups.noticeRuleUnblocked", { rule, name });
}

/**
 * A change to a group overrides what was done to its devices one by one, and the server clears it, so it
 * all goes from the store at once: with Block, Unblock and Resume, More time, and any of them on one rule.
 */
const dropDeviceOverrides = (groupId: string) => (lists: HouseholdLists): HouseholdLists => ({
  ...lists,
  devices: lists.devices.map((device) => {
    if (device.groupId !== groupId || !device.overrides) return device;
    const next = { ...device };
    delete next.overrides;
    return next;
  }),
});

/** A group's block-sheet choice: give its block more time, or block all its internet until a time or until unblocked. */
export function applyGroupPause(mutate: Mutate, group: Group, request: PauseSheetRequest, timezone: string, now: Date = new Date(), words: Words) {
  const { t } = words;
  const { name } = group;
  const path = groupPath(group);
  if (request.kind === "extend") {
    return mutate((send) => send(`${path}/extend`, { method: "POST", body: { of: "block", minutes: request.minutes } }), { groupId: group.id, optimistic: dropDeviceOverrides(group.id) });
  }
  if (request.kind === "current") return Promise.resolve(undefined);
  const to = pauseUntil(request, now);
  // Name the scope and who it hits, and offer the way back.
  return mutate((send) => send(`${path}/block`, { method: "POST", body: to === null ? {} : { until: to } }), {
    groupId: group.id,
    optimistic: dropDeviceOverrides(group.id),
    feedback: {
      notice: blockedNotice(name, to, timezone, words),
      action: undoAction((send) => send(`${path}/resume`, { method: "POST", body: { of: "block" } }), words),
    },
  });
}

/**
 * A group sheet's choice (`groupSheet`): its block, its unblock (what blocks now until it ends,
 * or every rule until a time), or a pause of a rule area's rules for this group alone.
 */
export function applyGroupSheet(mutate: Mutate, group: Group, target: GroupPauseSheetTarget, request: PauseSheetRequest, timezone: string, now: Date = new Date(), words: Words) {
  if (target.kind === "block") return applyGroupPause(mutate, group, request, timezone, now, words);
  const { t } = words;
  const { name } = group;
  if (target.kind === "unblock") {
    const path = groupPath(group);
    if (request.kind === "extend") {
      return mutate((send) => send(`${path}/extend`, { method: "POST", body: { of: "unblock", minutes: request.minutes } }), { groupId: group.id, optimistic: dropDeviceOverrides(group.id) });
    }
    const to = request.kind === "current" ? undefined : pauseUntil(request, now);
    return mutate((send) => send(`${path}/unblock`, { method: "POST", body: to === undefined ? {} : { until: to } }), {
      groupId: group.id,
      optimistic: dropDeviceOverrides(group.id),
      feedback: {
        notice: unblockedNotice(name, to, timezone, words),
        // Undo can bring back its rules, but not a block the unblock ended.
        ...(group.suspension.active ? {} : { action: undoAction((send) => send(`${path}/resume`, { method: "POST", body: { of: "unblock" } }), words) }),
      },
    });
  }
  if (request.kind === "current") return Promise.resolve(undefined);
  if (request.kind === "extend") {
    return mutate((send) => sendEach(send, group, target.ruleIds, "extend", { minutes: request.minutes }), { groupId: group.id, optimistic: dropDeviceOverrides(group.id) });
  }
  const to = pauseUntil(request, now);
  const rule = capitalised(target.name);
  const notice =
    target.wording === "unblock"
      ? ruleUnblockedNotice(target.name, name, to, timezone, words)
      : to
        ? t("groups.noticeRulePausedForUntil", { rule, name, time: formatClock(new Date(to), timezone, words) })
        : t("groups.noticeRulePausedFor", { rule, name });
  return mutate((send) => sendEach(send, group, target.ruleIds, "unblock", { until: to }), {
    groupId: group.id,
    optimistic: dropDeviceOverrides(group.id),
    feedback: {
      notice,
      action: undoAction((send) => sendEach(send, group, target.ruleIds, "resume"), words),
    },
  });
}

/** One verb for each of a group's rules, for it alone, as one write: the rules they return, and the last change. */
async function sendEach(send: ApiRequest, group: Pick<Group, "id">, ruleIds: string[], verb: "unblock" | "resume" | "extend", body?: object) {
  const results = await Promise.all(
    ruleIds.map((ruleId) => send<{ rules: Rule[]; change: { changeId: string } }>(`${groupPath(group)}/${verb}`, { method: "POST", body: { ruleId, ...body } })),
  );
  return { rules: results.flatMap((result) => result.rules), change: results.at(-1)?.change };
}

/** A group card's direct header actions: unblock when only its own block holds it, or end its unblock. */
export function runGroupHeaderAction(mutate: Mutate, group: Group, run: "unblockNow" | "resume") {
  const path = groupPath(group);
  return mutate((send) => (run === "unblockNow" ? send(`${path}/unblock`, { method: "POST", body: {} }) : send(`${path}/resume`, { method: "POST", body: { of: "unblock" } })), {
    groupId: group.id,
    optimistic: dropDeviceOverrides(group.id),
  });
}

/**
 * A rule area's Resume: its rules apply to the group again. From the card's dropdown (`blockedAgain`:
 * the rule's name, and until when it was lifted) it says so, and Undo lifts it again until then.
 */
export function resumeGroupRules(mutate: Mutate, group: Group, ruleIds: string[], blockedAgain: { name: string; until: string | null } | undefined, words: Words) {
  const optimistic = dropDeviceOverrides(group.id);
  if (!blockedAgain) return mutate((send) => sendEach(send, group, ruleIds, "resume"), { groupId: group.id, optimistic });
  const { name, until: lifted } = blockedAgain;
  return mutate((send) => sendEach(send, group, ruleIds, "resume"), {
    groupId: group.id,
    optimistic,
    feedback: {
      notice: words.t("groups.noticeRuleBlockedAgain", { rule: capitalised(name), name: group.name }),
      action: undoAction((send) => sendEach(send, group, ruleIds, "unblock", { until: lifted }), words),
    },
  });
}

/** A rule's pause-sheet choice: extend its pause, or pause the rule until a time or until resumed. */
export function applyRulePause(mutate: Mutate, rule: Pick<Rule, "id" | "name"> & Partial<Pick<Rule, "builtIn">>, request: PauseSheetRequest, timezone: string, now: Date = new Date(), words: Words) {
  const path = `/api/v1/rules/${rule.id}`;
  if (request.kind === "extend") {
    return mutate((send) => send(`${path}/extend`, { method: "POST", body: { minutes: request.minutes } }));
  }
  if (request.kind === "current") return Promise.resolve(undefined);
  const to = pauseUntil(request, now);
  return mutate((send) => send(`${path}/pause`, { method: "POST", body: to === null ? {} : { until: to } }), {
    feedback: {
      notice: to
        ? words.t("groups.noticeRulePausedUntil", { rule: ruleName(rule, words), time: formatClock(new Date(to), timezone, words) })
        : words.t("groups.noticeRulePaused", { rule: ruleName(rule, words) }),
      action: undoAction((send) => send(`${path}/resume`, { method: "POST" }), words),
    },
  });
}

/**
 * A parent's answer to a child's ask (`askSheetChoices`): the ask's `answer`, yes or no, with the time
 * a yes lasts when the sheet names one (`now` is the tap). Yes to unblock (`unblock`) is instead the
 * group card's own Unblock button, run as if the parent tapped it (`runGroupCardAction`): it ends the
 * pause at once or opens its sheet (`openSheet`), and whatever that sheet lifts answers the ask yes on
 * the server.
 */
export function answerAsk(
  mutate: Mutate,
  group: Group,
  ask: GroupAsk,
  option: AskSheetOption,
  ruleName: string | undefined,
  now: Date = new Date(),
  openSheet: (target: GroupSheetTarget) => void = () => undefined,
  /** The household's, for the notice a yes for the child's length shows. */
  timezone = "UTC",
  words: Words,
) {
  const { t } = words;
  const { name } = group;
  const answered = (state: GroupAsk["state"]) => (lists: HouseholdLists): HouseholdLists => ({
    ...lists,
    groups: lists.groups.map((item) => (item.id === group.id && item.ask?.id === ask.id ? { ...item, ask: { ...ask, state, answeredAt: now.toISOString() } } : item)),
  });
  // A yes for the group overrides its devices' own state, as the group action it performs does.
  const allowed = (lists: HouseholdLists) => dropDeviceOverrides(group.id)(answered("yes")(lists));
  const { request } = option;
  if (request.kind === "unblock") {
    const rule = request.ruleId ? { ruleId: request.ruleId, name: request.name ?? "" } : {};
    return Promise.resolve(runGroupCardAction(mutate, group, { kind: "header", run: request.run, ...rule }, openSheet, words));
  }
  const send = (body: object, optimistic: (lists: HouseholdLists) => HouseholdLists, notice?: string, action?: NoticeAction) =>
    mutate((request) => request(`${groupPath(group)}/asks/${ask.id}/answer`, { method: "POST", body }), {
      groupId: group.id,
      optimistic,
      ...(notice ? { feedback: { notice, ...(action ? { action } : {}) } } : {}),
    });
  const after = (minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();
  switch (request.kind) {
    case "decline":
      return send({ answer: "no" }, answered("no"), t("groups.noticeDeclined", { name: ask.from?.name ?? name }));
    case "unblockDevice":
      // The child's own device alone: its block ends, and the group never changes.
      return send({ answer: "yes" }, answered("yes"));
    case "unblockFor": {
      // For the child's length: a break in the pause, or a lift of what blocks the group.
      const until = after(request.minutes);
      if (request.run === "unblockNow") return send({ answer: "yes", until }, allowed, t("groups.noticeBreak", { name, time: formatClock(new Date(until), timezone, words) }));
      const notice =
        request.run === "pauseRule" && request.name
          ? ruleUnblockedNotice(request.name, name, until, timezone, words)
          : unblockedNotice(name, until, timezone, words);
      // Undo puts back what the yes lifted, as its sheet's own write does, but not a block the unblock ended.
      const lifted = request.run === "pauseRule" ? { ruleId: request.ruleId } : { of: "unblock" };
      const undo = undoAction((request) => request(`${groupPath(group)}/resume`, { method: "POST", body: lifted }), words);
      return send({ answer: "yes", until }, allowed, notice, request.run === "unblock" && group.suspension.active ? undefined : undo);
    }
    default: {
      if (ask.about === "pause") return send({ answer: "yes", until: null }, allowed, t("groups.noticeUnpaused", { name }));
      // Without a time, a yes to time off a rule is for the minutes asked for.
      const until = request.kind === "for" ? after(request.minutes) : request.kind === "until" ? request.until : undefined;
      // The option's note is its whole time phrase, "until 9:00 PM".
      const off = { name, until: option.note };
      return send({ answer: "yes", ...(until === undefined ? {} : { until }) }, allowed, ruleName === undefined ? t("groups.noticeTheRuleOff", off) : t("groups.noticeRuleOff", { ...off, rule: ruleName }));
    }
  }
}

/**
 * Adding, editing and deleting a group, and assigning a device to one. Each resolves to the
 * store's payload, or undefined when there was nothing to send or the write failed (the store
 * reports a failure).
 */
export function createGroup(mutate: Mutate, draft: NewGroupDraft, words: Words) {
  const body = newGroupBody(draft);
  if (!body) return Promise.resolve(undefined);
  return mutate((send) => send<{ group: Group; change: { changeId: string } }>("/api/v1/groups", { method: "POST", body }), {
    feedback: { notice: groupAddedNotice(body.name, words) },
  });
}

export function updateGroup(mutate: Mutate, group: Group, draft: GroupEditDraft, feedback?: { notice: string }) {
  const body = groupEditBody(group, draft);
  if (!body) return Promise.resolve(undefined);
  return mutate((send) => send<{ group: Group; change: { changeId: string } }>(`/api/v1/groups/${group.id}`, { method: "PUT", body }), {
    groupId: group.id,
    feedback,
  });
}

/**
 * Deletes a group; its devices become quarantined (Unassigned). `onDeleted` runs once the server
 * has deleted it and before it leaves the household, so a page showing the group can move away
 * without ever drawing it as missing.
 */
export function deleteGroup(mutate: Mutate, group: Pick<Group, "id">, onDeleted?: () => void) {
  return mutate(async (send) => {
    const result = await send<{ change: { changeId: string } }>(`/api/v1/groups/${group.id}`, { method: "DELETE" });
    onDeleted?.();
    return { ...result, removedGroupId: group.id };
  }, { groupId: group.id });
}

/** One device's own address, the start of every write about it. */
export function devicePath(mac: string): string {
  return `/api/v1/devices/${encodeURIComponent(mac)}`;
}

export function assignDevicePath(mac: string): string {
  return `${devicePath(mac)}/assignment`;
}

/**
 * Puts a device in a group, or leaves it Unassigned (`null`); the card updates at once. `override`
 * moves a device out of the group of the person whose paired app it runs.
 */
export function assignDevice(mutate: Mutate, device: Pick<Device, "mac">, groupId: string | null, override = false) {
  const body = override ? { groupId, override: true } : { groupId };
  return mutate((send) => send<{ device: Device; change: { changeId: string } }>(assignDevicePath(device.mac), { method: "PUT", body }), {
    optimistic: (state) => assignDeviceLocally(state, device.mac, groupId),
  });
}

/**
 * Puts several devices in one group with one button, each through the same call as one device; the
 * one sync pass that follows applies them all. They move at once. When one fails part way, the
 * store reports it and reads the household again, since the ones before it did move.
 */
export async function assignDevices(store: Pick<HouseholdStore, "mutate" | "reload">, devices: Pick<Device, "mac">[], group: Pick<Group, "id" | "name">, words: Words) {
  if (!devices.length) return undefined;
  const copy = deviceBulkCopy(words);
  let done = 0;
  const result = await store.mutate(
    async (send) => {
      let last: unknown;
      for (const device of devices) {
        try {
          last = await send<{ device: Device; change: { changeId: string } }>(assignDevicePath(device.mac), { method: "PUT", body: { groupId: group.id } });
        } catch (error) {
          // A lost connection keeps its own error, so the store says it may not have been sent.
          if (done === 0 || error instanceof TransportError) throw error;
          throw new Error(copy.failed(done, devices.length, group));
        }
        done += 1;
      }
      return last;
    },
    {
      optimistic: (state) => devices.reduce((next, device) => assignDeviceLocally(next, device.mac, group.id), state),
      feedback: { notice: copy.notice(devices.length, group) },
    },
  );
  if (!result && done > 0) await store.reload();
  return result;
}

/** Turn a rule on or off for every group it covers. */
export function toggleRuleEnabled(mutate: Mutate, rule: Pick<Rule, "id" | "name" | "enabled"> & Partial<Pick<Rule, "builtIn">>, words: Words) {
  return mutate((send) => send<{ rule: Rule }>(`/api/v1/rules/${rule.id}/enable`, { method: "POST", body: { enabled: !rule.enabled } }), {
    feedback: { notice: ruleToggleNotice(rule, words) },
  });
}

/** A rule card's Resume: its pause for everyone ends. */
export function resumeRule(mutate: Mutate, rule: Pick<Rule, "id">) {
  return mutate((send) => send(`/api/v1/rules/${rule.id}/resume`, { method: "POST" }));
}

/** One tap to a common internet rule for a group (`internetRulePresets`): a scheduled rule with that one window. */
export function addInternetPreset(mutate: Mutate, group: Pick<Group, "id" | "name">, preset: Omit<InternetRulePreset, "id">, { t }: Words) {
  return mutate(
    (send) =>
      send<{ rule: Rule }>("/api/v1/rules", {
        method: "POST",
        body: {
          name: preset.name,
          kind: "internet",
          groupIds: [group.id],
          mode: "scheduled",
          windows: [{ name: preset.name, days: preset.days, start: preset.start, end: preset.end }],
        },
      }),
    { feedback: { notice: t("groups.noticePresetAdded", { rule: preset.name, name: group.name }) } },
  );
}

/** A tap on a group card: its header's button or More time, a rule area's (`ruleIds`, called `name`), or its ask strip's Answer. */
export type GroupCardRun =
  /**
   * `ruleId` and `name`: the Block button rule a rule run acts on. `liftedUntil`: when its lift for
   * the group ended, so the Undo of `resumeRule` lifts it until then again.
   */
  | { kind: "header"; run: GroupRun; ruleId?: string; name?: string; liftedUntil?: string | null }
  | {
      kind: "rule";
      run: GroupRuleRun;
      ruleIds: string[];
      name: string;
      /** From the card's dropdown: its sheet and notices say unblock, and a Block again can be undone back to `liftedUntil`. */
      wording?: "unblock";
      liftedUntil?: string | null;
    }
  /** The line for a child's waiting ask: opens its answer sheet. */
  | { kind: "ask" };

/**
 * What a group card's tap does, the same on every client: Block, Unblock, Pause and every More
 * time open a sheet (`openSheet`, each platform its own way); Unblock with only the group's own
 * block holding it, Resume of an unblock, and a rule area's Resume write at once.
 */
export function runGroupCardAction(mutate: Mutate, group: Group, tap: GroupCardRun, openSheet: (target: GroupSheetTarget) => void, words: Words) {
  if (tap.kind === "ask") return openSheet({ kind: "ask" });
  if (tap.kind === "header" && tap.ruleId && tap.name !== undefined) {
    const rule = { ruleIds: [tap.ruleId], name: tap.name, wording: "unblock" as const };
    // The Block button rule's lift for the group is one rule's, as its dropdown item would be.
    if (tap.run === "pauseRule") return runGroupCardAction(mutate, group, { kind: "rule", run: "pause", ...rule }, openSheet, words);
    if (tap.run === "moreRule") return runGroupCardAction(mutate, group, { kind: "rule", run: "extend", ...rule }, openSheet, words);
    if (tap.run === "resumeRule") return void resumeGroupRules(mutate, group, rule.ruleIds, { name: tap.name, until: tap.liftedUntil ?? null }, words);
  }
  if (tap.kind === "rule") {
    if (tap.run === "resume") {
      return void resumeGroupRules(mutate, group, tap.ruleIds, tap.wording === "unblock" ? { name: tap.name, until: tap.liftedUntil ?? null } : undefined, words);
    }
    return openSheet({ kind: "rule", ruleIds: tap.ruleIds, name: tap.name, mode: tap.run === "extend" ? "extend" : "pause", ...(tap.wording ? { wording: tap.wording } : {}) });
  }
  switch (tap.run) {
    case "block":
      return openSheet({ kind: "block", mode: "pause" });
    case "moreBlock":
      return openSheet({ kind: "block", mode: "extend" });
    case "unblock":
      return openSheet({ kind: "unblock", mode: "pause" });
    case "moreUnblock":
      return openSheet({ kind: "unblock", mode: "extend" });
    case "unblockNow":
    case "resume":
      return void runGroupHeaderAction(mutate, group, tap.run);
    default:
      // A Block button rule's run without its rule has nothing to act on.
      return undefined;
  }
}
