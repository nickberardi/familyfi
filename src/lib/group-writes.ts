import type { Words } from "@/i18n/words";
import { formatClock } from "./display";
import { groupAddedNotice, groupEditBody, newGroupBody, type GroupEditDraft, type NewGroupDraft } from "./group-form";
import { internetRulePath, type GroupRuleRun, type GroupRun } from "./group-actions";
import type { GroupPauseSheetTarget, GroupSheetTarget } from "./group-pause-sheet";
import { TransportError, type ApiRequest } from "./api-client";
import type { HouseholdStore } from "./household-store";
import type { AskSheetOption } from "./group-ask";
import type { PauseSheetRequest } from "./pause-sheet";
import { ruleName, type InternetRulePreset, type Rule } from "./rules";
import { deviceBulkCopy } from "./device-list";
import { assignDeviceLocally } from "./household-state";
import { ruleToggleNotice } from "./rule-list";
import type { Device, Group, GroupAsk } from "./types";

/**
 * The internet writes every client sends from a card or a pause sheet, with their notices. A
 * group's verbs act on its built-in `internet` rule; a rule's on the rule for every group it covers.
 */

type Mutate = HouseholdStore["mutate"];

function pauseUntil(request: Exclude<PauseSheetRequest, { kind: "extend" } | { kind: "current" }>, now: Date): string | null {
  return request.kind === "pauseFor" ? new Date(now.getTime() + request.minutes * 60_000).toISOString() : request.until;
}

/** "Undo" beside a notice, and the write that takes it back. */
const undo = (run: (send: ApiRequest) => Promise<unknown>, { t }: Words) => ({ label: t("groups.noticeUndo"), run });

/** A name at the start of a notice, with a capital. */
const capital = (name: string) => `${name.charAt(0).toUpperCase()}${name.slice(1)}`;

/** A group's block-sheet choice: give its block more time, or block all its internet until a time or until unblocked. */
export function applyGroupPause(mutate: Mutate, group: Group, request: PauseSheetRequest, timezone: string, now: Date = new Date(), words: Words) {
  const { t } = words;
  const { name } = group;
  const path = internetRulePath(group);
  if (request.kind === "extend") {
    return mutate((send) => send(`${path}/extend`, { method: "POST", body: { minutes: request.minutes } }), { groupId: group.id });
  }
  if (request.kind === "current") return Promise.resolve(undefined);
  const to = pauseUntil(request, now);
  // Name the scope and who it hits, and offer the way back.
  return mutate((send) => send(`${path}/pause`, { method: "POST", body: to === null ? {} : { until: to } }), {
    groupId: group.id,
    feedback: {
      notice: to ? t("groups.noticeBlockedUntil", { name, time: formatClock(new Date(to), timezone, words) }) : t("groups.noticeBlocked", { name }),
      action: undo((send) => send(`${path}/resume`, { method: "POST" }), words),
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
    const path = `/api/v1/groups/${group.id}/unblock`;
    if (request.kind === "extend") {
      return mutate((send) => send(`${path}/extend`, { method: "POST", body: { minutes: request.minutes } }), { groupId: group.id });
    }
    const to = request.kind === "current" ? undefined : pauseUntil(request, now);
    return mutate((send) => send(path, { method: "POST", body: to === undefined ? {} : { until: to } }), {
      groupId: group.id,
      feedback: {
        notice:
          to === undefined
            ? t("groups.noticeUnblockedUntilEnd", { name })
            : to
              ? t("groups.noticeUnblockedUntil", { name, time: formatClock(new Date(to), timezone, words) })
              : t("groups.noticeUnblocked", { name }),
        // Undo can bring back its rules, but not a block the unblock ended.
        ...(group.suspension.active ? {} : { action: undo((send) => send(`${path}/end`, { method: "POST" }), words) }),
      },
    });
  }
  if (request.kind === "current") return Promise.resolve(undefined);
  const paths = target.ruleIds.map((ruleId) => `/api/v1/groups/${group.id}/rules/${ruleId}`);
  if (request.kind === "extend") {
    return mutate((send) => sendEach(send, paths, "extend", { minutes: request.minutes }), { groupId: group.id });
  }
  const to = pauseUntil(request, now);
  const rule = capital(target.name);
  const unblocked = target.wording === "unblock";
  const until = to ? { rule, name, time: formatClock(new Date(to), timezone, words) } : null;
  const notice = until
    ? unblocked ? t("groups.noticeRuleUnblockedUntil", until) : t("groups.noticeRulePausedForUntil", until)
    : unblocked ? t("groups.noticeRuleUnblocked", { rule, name }) : t("groups.noticeRulePausedFor", { rule, name });
  return mutate((send) => sendEach(send, paths, "pause", to === null ? {} : { until: to }), {
    groupId: group.id,
    feedback: {
      notice,
      action: undo((send) => sendEach(send, paths, "resume"), words),
    },
  });
}

/** One verb to each of a group's rules, as one write: the rules it returns, and the last change. */
async function sendEach(send: ApiRequest, paths: string[], verb: string, body?: object) {
  const results = await Promise.all(paths.map((path) => send<{ rule: Rule; change: { changeId: string } }>(`${path}/${verb}`, { method: "POST", body })));
  return { rules: results.map((result) => result.rule), change: results.at(-1)?.change };
}

/** A group card's direct header actions: unblock when only its own block holds it, or end its unblock. */
export function runGroupHeaderAction(mutate: Mutate, group: Group, run: "unblockNow" | "resume") {
  const path = `/api/v1/groups/${group.id}/unblock`;
  return mutate((send) => send(run === "unblockNow" ? path : `${path}/end`, { method: "POST", body: run === "unblockNow" ? {} : undefined }), {
    groupId: group.id,
  });
}

/**
 * A rule area's Resume: its rules apply to the group again. From the card's dropdown (`blockedAgain`:
 * the rule's name, and until when it was lifted) it says so, and Undo lifts it again until then.
 */
export function resumeGroupRules(mutate: Mutate, group: Group, ruleIds: string[], blockedAgain: { name: string; until: string | null } | undefined, words: Words) {
  const paths = ruleIds.map((ruleId) => `/api/v1/groups/${group.id}/rules/${ruleId}`);
  if (!blockedAgain) return mutate((send) => sendEach(send, paths, "resume"), { groupId: group.id });
  const { name, until: lifted } = blockedAgain;
  return mutate((send) => sendEach(send, paths, "resume"), {
    groupId: group.id,
    feedback: {
      notice: words.t("groups.noticeRuleBlockedAgain", { rule: capital(name), name: group.name }),
      action: undo((send) => sendEach(send, paths, "pause", lifted === null ? {} : { until: lifted }), words),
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
      action: undo((send) => send(`${path}/resume`, { method: "POST" }), words),
    },
  });
}

/**
 * A parent's answer to a child's ask (`askSheetChoices`). Yes to unblock is the group card's own
 * Unblock button, run as if the parent tapped it (`runGroupCardAction`): it ends the pause at once or
 * opens its sheet (`openSheet`), and whatever that sheet lifts answers the ask yes on the server.
 * Yes to time off a rule is the rule's `allow` for the group, as the child asked or until a time of
 * the parent's own (`now` is the tap), with the ask's `askId`, so the ask closes as yes, by this
 * parent; Not now is the ask's `decline`. Yes for the length a child asked to be unblocked for
 * (`unblockFor`) is a break in a pause that alone blocks (`resume` on `internet` with `askId` and
 * `until`), or the card's Unblock sheet's own write for that length, without opening it.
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
  const answered = (state: GroupAsk["state"]) => (lists: { groups: Group[]; devices: Device[] }) => ({
    ...lists,
    groups: lists.groups.map((item) => (item.id === group.id && item.ask?.id === ask.id ? { ...item, ask: { ...ask, state, answeredAt: now.toISOString() } } : item)),
  });
  const { request } = option;
  if (request.kind === "decline") {
    return mutate((send) => send(`/api/v1/groups/${group.id}/asks/${ask.id}/decline`, { method: "POST" }), {
      groupId: group.id,
      optimistic: answered("no"),
      feedback: { notice: t("groups.noticeDeclined", { name: ask.from?.name ?? group.name }) },
    });
  }
  if (request.kind === "unblockFor" && request.run === "unblockNow") {
    // A break in the pause for the child's length, by the ask's id: it blocks again after.
    const to = new Date(now.getTime() + request.minutes * 60_000).toISOString();
    return mutate((send) => send(`${internetRulePath(group)}/resume`, { method: "POST", body: { askId: ask.id, until: to } }), {
      groupId: group.id,
      optimistic: answered("yes"),
      feedback: { notice: t("groups.noticeBreak", { name: group.name, time: formatClock(new Date(to), timezone, words) }) },
    });
  }
  if (request.kind === "unblockFor") {
    // The card's Unblock sheet, answered with the child's length: the Block button rule paused for the
    // group, or the group's unblock, until then. Either answers the ask yes once nothing it is about blocks.
    const lift = { kind: "pauseFor" as const, minutes: request.minutes };
    const target: GroupPauseSheetTarget =
      request.run === "pauseRule" && request.ruleId
        ? { kind: "rule", ruleIds: [request.ruleId], name: request.name ?? "", mode: "pause", wording: "unblock" }
        : { kind: "unblock", mode: "pause" };
    return applyGroupSheet(mutate, group, target, lift, timezone, now, words);
  }
  if (request.kind === "unblock") {
    const rule = request.ruleId ? { ruleId: request.ruleId, name: request.name ?? "" } : {};
    return Promise.resolve(runGroupCardAction(mutate, group, { kind: "header", run: request.run, ...rule }, openSheet, words));
  }
  if (ask.about === "pause") {
    return mutate((send) => send(`${internetRulePath(group)}/resume`, { method: "POST", body: { askId: ask.id } }), {
      groupId: group.id,
      optimistic: answered("yes"),
      feedback: { notice: t("groups.noticeUnpaused", { name: group.name }) },
    });
  }
  // The option's note is its whole time phrase, "until 9:00 PM".
  const off = { name: group.name, until: option.note };
  const until =
    request.kind === "for" ? new Date(now.getTime() + request.minutes * 60_000).toISOString() : request.kind === "until" ? request.until : undefined;
  return mutate(
    (send) => send(`/api/v1/groups/${group.id}/rules/${ask.ruleId}/allow`, { method: "POST", body: until === undefined ? { askId: ask.id } : { askId: ask.id, until } }),
    {
      groupId: group.id,
      optimistic: answered("yes"),
      feedback: { notice: ruleName === undefined ? t("groups.noticeTheRuleOff", off) : t("groups.noticeRuleOff", { ...off, rule: ruleName }) },
    },
  );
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

export function assignDevicePath(mac: string): string {
  return `/api/v1/devices/${encodeURIComponent(mac)}/assignment`;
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
  return mutate((send) => send<{ rule: Rule }>(`/api/v1/rules/${rule.id}`, { method: "PATCH", body: { enabled: !rule.enabled } }), {
    feedback: { notice: ruleToggleNotice(rule, words) },
  });
}

/** A rule card's direct actions: resume a pause, allow now, or end an allowance. */
export function runRuleAction(mutate: Mutate, rule: Pick<Rule, "id">, run: "resume" | "allow" | "disallow") {
  return mutate((send) => send(`/api/v1/rules/${rule.id}/${run}`, { method: "POST", body: run === "allow" ? {} : undefined }));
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
