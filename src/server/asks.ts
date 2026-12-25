import { AskState, GroupKind, RuleMode, type Ask } from "@prisma/client";
import { isGroupDevice } from "@/lib/client-type";
import { deviceName } from "@/lib/device-assign";
import { z } from "zod";
import { ASK_MINUTES } from "@/lib/child-day";
import { isWindowActive } from "@/lib/rule-windows";
import { recordAsk, recordAskAnswered } from "./alerts/producers";
import type { SignedInSession } from "./auth";
import { askingDevice, groupForChild, recoveryAccountIds, requireChildReads } from "./child-day";
import { afterCommit, prisma, withTransaction } from "./db";
import { type EndedAlone, liveOverride } from "./device-overrides";
import { askingAppSelect, blockButtonRuleOf, blockRuleOf, groupInclude, type GroupWithRules, internetLinks, internetWindows, lifted, pauseOf, publicGroup, sessionActor } from "./groups";
import { loadHousehold } from "./household";
import { ApiError } from "./http";
import { askableWindows, builtInRule, ruleInternetWindows } from "./rules";
import { askedDeviceMac, askingMac, asDeviceHasIt, buttonBlockEnd, deviceApart, unblockAskEnd, unblockTargets } from "./unblock-targets";

/*
 * Asking for more time (FamilyFi Me). A child's phone files an ask on its own group, or on a Things
 * group shared with children, to unblock it (while it is paused, a Thing's Block button rule blocks
 * it, or the asking device alone is blocked) or to lift one rule's window for a number of minutes. A
 * parent answers no with decline, or yes with what lifts it: for an ask to unblock, whatever the
 * group's own Unblock button sends (its unblock, or the Block button rule lifted for it), or the
 * end of that device's own block when the ask is about it alone (`askedDeviceMac`), for a window the rule's
 * `allow` for the group with the ask's `askId`. Any write that lifts what a waiting ask is about
 * answers it yes, however the parent gave it (`answerAsks`); `resume` on `internet` with `askId`
 * still answers an ask to unblock that only a pause is behind.
 */

/** At most this many asks an hour from one child about one group. */
export const ASKS_PER_HOUR = 6;
const HOUR_MS = 60 * 60_000;

export const AskBody = z.discriminatedUnion("about", [
  // How long the child asks to be unblocked for, optional: a parent's yes may still end the block outright.
  z.object({ about: z.literal("pause"), minutes: z.number().int().min(ASK_MINUTES.min).max(ASK_MINUTES.max).optional() }).strict(),
  z
    .object({ about: z.literal("rule"), ruleId: z.string().min(1), minutes: z.number().int().min(ASK_MINUTES.min).max(ASK_MINUTES.max) })
    .strict(),
]);

export type AskInput = z.infer<typeof AskBody>;

/** A waiting ask, not yet past its end. */
function open(now: Date) {
  return { state: AskState.waiting, expiresAt: { gt: now } };
}

/**
 * Whether a Thing's Block button rule blocks it now, besides any pause: then a resume ends the
 * pause alone, so it never answers the group's ask to unblock by its id (`liftForAsk`).
 */
export function blockedBeyondPause(group: GroupWithRules, now: Date, timezone: string): boolean {
  return group.kind === GroupKind.things && buttonBlockEnd(unblockTargets(group, now, timezone), now) !== undefined;
}

/** Refuses anyone but FamilyFi Me, on a child's phone, its Watch or a TV, which alone asks for more time. */
export function requireChild(session: SignedInSession) {
  if (!isGroupDevice(session.device)) throw new ApiError(403, "child_only", "Only FamilyFi Me asks for more time.");
  return session.device;
}

/**
 * Files a child's ask on its own group, or on a Things group shared with children (`kidsCanAsk`).
 * Only FamilyFi Me asks. A group, the child's own or a Thing, has one waiting ask at a time, which a
 * parent answers once; the wait after a no and the hourly limit are each child's own.
 */
export async function fileAsk(session: SignedInSession, groupId: string, input: AskInput) {
  const device = requireChild(session);
  const fromGroupId = device.groupId;
  if (!fromGroupId) throw new ApiError(404, "not_found", "Group not found.");
  await requireChildReads(fromGroupId, groupId);
  const household = await loadHousehold();
  // A TV (FamilyFi Me on a TV) asks for its own Things group, under its own name.
  const tv = device.clientType === "me-tv";

  const filed = await withTransaction(async () => {
    // One ask at a time for a group: two phones asking at once wait on its row, and so does an ask
    // sent while a parent unblocks the group or the device, which is then judged by how that left it.
    await prisma().$queryRaw`SELECT "id" FROM "Group" WHERE "id" = ${groupId} FOR UPDATE`;
    const group = await prisma().group.findUnique({ where: { id: groupId }, include: groupInclude });
    if (!group) throw new ApiError(404, "not_found", "Group not found.");
    // A Thing's words name it; the child's own group is "you".
    const thing = groupId !== fromGroupId || tv ? group.name : null;
    const now = new Date();
    const own = await askingDevice(session.deviceId!, fromGroupId);
    const mac = groupId === fromGroupId ? (own?.mac ?? null) : null;

    // What blocks the child now, and when it ends on its own; null: it has no end.
    let blockEnd: Date | null;
    let ruleName: string | undefined;
    let windowFrom: Date | undefined;
    if (input.about === "pause") {
      // An ask to unblock is the group's Unblock, or its device's: it may be asked while the group is
      // paused, its Block button rule blocks it (Video on TV) or the device has a block of its own, and
      // it ends with the last of them.
      const end = unblockAskEnd(group, now, household.timezone, mac);
      if (end === undefined) throw new ApiError(409, "not_blocked", thing ? `${thing} isn't blocked right now.` : "You aren't blocked right now.");
      blockEnd = end;
    } else {
      const link = group.rules.find((item) => item.ruleId === input.ruleId && item.rule.systemGroupId === null && !builtInRule(item.rule));
      if (!link) throw new ApiError(404, "not_found", thing ? `That rule doesn't cover ${thing}.` : "That rule isn't one of yours.");
      const { rule } = link;
      if (rule.mode === RuleMode.always) throw new ApiError(409, "always_on", "You can't ask for more time on this one.");
      // A window on now, or one starting within the heads-up's five minutes (familyfi issue 457).
      const window = askableWindows(ruleInternetWindows(rule), now, household.timezone, household.askAheadMinutes);
      const liftedAlone = deviceApart(group, mac, now).liftedRuleIds.has(rule.id);
      if (!rule.enabled || lifted(rule, now) || lifted(link, now) || liftedAlone || !window?.end) {
        throw new ApiError(409, "not_blocked", thing ? `That rule isn't blocking ${thing} right now.` : "That rule isn't blocking you right now.");
      }
      blockEnd = window.end;
      ruleName = rule.name;
      // Only a window still to start: once one is on, a yes counts from the answer (`askableWindows`
      // says `now`), so the alert has no start to give.
      if (window.from > now) windowFrom = window.from;
    }
    const timeout = new Date(now.getTime() + household.askTimeoutMinutes * 60_000);
    const endsWithBlock = blockEnd !== null && blockEnd <= timeout;

    const waiting = await prisma().ask.findFirst({ where: { groupId, ...open(now) } });
    if (waiting) {
      // On a Thing, another child may have asked first: a parent answers that one.
      const someoneElse = waiting.fromGroupId !== fromGroupId;
      throw new ApiError(409, "ask_waiting", someoneElse ? `Someone already asked about ${thing ?? group.name}. Waiting for an answer.` : "You already asked. Waiting for an answer.");
    }
    const no = await prisma().ask.findFirst({ where: { groupId, fromGroupId, state: AskState.no, askAgainAt: { gt: now } } });
    if (no) throw new ApiError(409, "ask_too_soon", "Not this time. You can ask again later.");
    const recent = await prisma().ask.count({ where: { groupId, fromGroupId, createdAt: { gt: new Date(now.getTime() - HOUR_MS) } } });
    if (recent >= ASKS_PER_HOUR) throw new ApiError(429, "too_many_asks", "You've asked a lot this hour. Try again later.");
    const ask = await prisma().ask.create({
      data: {
        groupId,
        fromGroupId,
        deviceId: session.deviceId,
        about: input.about,
        ruleId: input.about === "rule" ? input.ruleId : null,
        minutes: input.minutes ?? null,
        createdAt: now,
        expiresAt: endsWithBlock ? blockEnd! : timeout,
        endsWithBlock,
      },
    });
    const fresh = await prisma().group.findUniqueOrThrow({ where: { id: groupId }, include: groupInclude });
    return { ask, group: fresh, own, thing, now, ruleName, windowFrom, blockEnd };
  });
  const { ask, group, own, thing, now, ruleName, windowFrom, blockEnd } = filed;
  // Who asked: the child, or the TV by its name ("Living room TV asked to unblock Den TV").
  const child = tv ? { name: device.displayName } : thing ? await prisma().group.findUnique({ where: { id: fromGroupId }, select: { name: true } }) : group;
  // About one device: the alert names it as it names a Thing, and gives no length, since a yes ends its block for good.
  const alone = own && askedDeviceMac(group, now, household.timezone) ? deviceName(own) : null;
  const asked = alone ?? thing;
  await recordAsk(
    {
      id: ask.id,
      groupId,
      groupName: child?.name ?? group.name,
      ...(asked ? { thingName: asked } : {}),
      about: input.about,
      ruleName,
      minutes: alone ? undefined : (ask.minutes ?? undefined),
      windowFrom,
      blockEnd: blockEnd ?? undefined,
    },
    now,
  );
  return { group: await groupForChild(publicGroup(group, household.timezone, now), fromGroupId, own) };
}

/** A parent's Not now: the ask closes, and the child can ask again after the household's wait. */
export async function declineAsk(session: SignedInSession, groupId: string, askId: string) {
  const ask = await prisma().ask.findUnique({ where: { id: askId } });
  if (!ask || ask.groupId !== groupId) throw new ApiError(404, "not_found", "Ask not found.");
  const household = await loadHousehold();
  const now = new Date();
  const by = sessionActor(session);
  const closed = await prisma().ask.updateMany({
    where: { id: askId, ...open(now) },
    data: {
      state: AskState.no,
      answeredAt: now,
      answeredByAccountId: by.accountId,
      answeredByName: by.name,
      askAgainAt: new Date(now.getTime() + household.askWaitMinutes * 60_000),
    },
  });
  if (!closed.count) throw askClosed();
  await tellAnsweredAsks();
  const fresh = await prisma().group.findUniqueOrThrow({ where: { id: groupId }, include: groupInclude });
  return { group: publicGroup(fresh, household.timezone, now) };
}

function askClosed() {
  return new ApiError(409, "ask_closed", "This ask has already been answered or has closed.");
}

/**
 * Takes a waiting ask for the yes a parent is giving it with `askId`, before the write that gives
 * it, so two parents answering at once cannot both say yes. It is taken in the yes's transaction
 * (`liftForAsk`), so a write that fails puts it back. The ask must be on `groupId` and about what
 * the verb lifts.
 */
export async function claimAsk(session: Parameters<typeof sessionActor>[0], askId: string, target: { groupId: string; about: "pause" | "rule"; ruleId?: string }): Promise<Ask> {
  const ask = await prisma().ask.findUnique({ where: { id: askId } });
  if (!ask || ask.groupId !== target.groupId) throw new ApiError(404, "not_found", "Ask not found.");
  if (ask.about !== target.about || (target.about === "rule" && ask.ruleId !== target.ruleId)) {
    throw new ApiError(400, "invalid_request", "This ask is about something else.");
  }
  const now = new Date();
  const by = sessionActor(session);
  const claimed = await prisma().ask.updateMany({
    where: { id: askId, ...open(now) },
    // Told only once the write that gives the yes succeeds (`tellAnsweredAsks` with its id).
    data: { state: AskState.yes, answeredAt: now, answeredByAccountId: by.accountId, answeredByName: by.name, answerToldAt: now },
  });
  if (!claimed.count) throw askClosed();
  return ask;
}

/** The later of a rule's lifts now, its own and this group's: null when one has no end, undefined when neither is on. */
function liftEnd(link: GroupWithRules["rules"][number] | undefined, now: Date): Date | null | undefined {
  if (!link) return undefined;
  const ends = [link.rule, link].filter((lift) => lifted(lift, now)).map((lift) => lift.pauseUntil);
  if (!ends.length) return undefined;
  return ends.some((end) => end === null) ? null : new Date(Math.max(...ends.map((end) => end!.getTime())));
}

/**
 * What a yes gave, as the child's alert says it: the rule lifted and when the lift ends, or when an
 * unblock ends (null: no end), read from the group as it is now, since a yes may give more or less
 * than was asked. Nothing when that can't be told: the lift is over, or the group is blocked still or
 * again, when "until 9:30 PM" would promise time the child doesn't have. `mac` is the device the child
 * asked from on its own group, whose own block, unblock and lifts count as the group's do.
 */
function yesGave(ask: Pick<Ask, "about" | "ruleId">, stored: GroupWithRules, mac: string | null, now: Date, timezone: string): { r?: string; u?: number | null } {
  const group = asDeviceHasIt(stored, mac, now);
  const seconds = (end: Date | null) => (end ? Math.floor(end.getTime() / 1000) : null);
  const block = blockRuleOf(group);
  const { blocking, onBreak } = pauseOf(block, now);
  if (blocking || unblockAskEnd(group, now, timezone, mac) !== undefined || internetWindows(group, now).some((window) => isWindowActive(window, now, timezone))) return {};
  if (ask.about === "rule") {
    const link = group.rules.find((item) => item.ruleId === ask.ruleId);
    const end = liftEnd(link, now);
    return link && end !== undefined ? { r: link.rule.name, u: seconds(end) } : {};
  }
  // A child's ask to unblock is answered when its pause ends, though its group's Block button rule may block it still.
  if (buttonBlockEnd(unblockTargets(group, now, timezone), now) !== undefined) return {};
  // Blocked again at the first of the pause's break ending, and the lift of an internet rule or the
  // Block button rule ending inside its window (one that lasts to the window's end brings nothing back).
  const button = group.rules.filter((link) => link.ruleId === blockButtonRuleOf(group)?.id).map((link) => ({ rule: link.rule, link }));
  const lifts = [...internetLinks(group), ...button]
    .filter(({ rule }) => rule.enabled)
    .map(({ rule, link }) => ({ rule, end: liftEnd(link, now) }))
    .filter(({ rule, end }) => end && ruleInternetWindows(rule).some((window) => isWindowActive(window, end, timezone)));
  const ends = [onBreak ? block!.pauseUntil : null, ...lifts.map(({ end }) => end)].filter((end): end is Date => Boolean(end));
  return { u: ends.length ? seconds(new Date(Math.min(...ends.map((end) => end.getTime())))) : null };
}

/** An answer older than this is never told: the child has long seen it in the app. */
const TELL_WITHIN_MS = 10 * 60_000;

/**
 * Tells each child's phone the answers to its asks that it has not been told (`ask.answered`), once
 * each: every ask a parent just answered, or with `taken` the one a parent's yes by its id took
 * (`claimAsk`), once that yes has been given.
 */
export async function tellAnsweredAsks(taken?: string): Promise<void> {
  const now = new Date();
  const asks = await prisma().ask.findMany({
    where: taken
      ? { id: taken, state: AskState.yes }
      : { answerToldAt: null, state: { in: [AskState.yes, AskState.no] }, answeredAt: { gte: new Date(now.getTime() - TELL_WITHIN_MS) } },
    include: { device: { select: { ...askingAppSelect, parentDeviceId: true } }, group: { include: groupInclude } },
  });
  if (!asks.length) return;
  // Named as the child's day names them: never the recovery account.
  const recovery = await recoveryAccountIds();
  const { timezone } = await loadHousehold();
  for (const ask of asks) {
    if (!ask.deviceId) continue;
    // An ask from FamilyFi Me's Watch is told on the phone that set the Watch up: the Watch has no alerts of its own.
    const phone = ask.device?.clientType === "me-watch" ? ask.device.parentDeviceId : ask.deviceId;
    if (!phone) continue;
    const told = await recordAskAnswered(
      phone,
      {
        a: ask.state === AskState.no ? "no" : "yes",
        ...(ask.answeredByName && !(ask.answeredByAccountId && recovery.has(ask.answeredByAccountId)) ? { b: ask.answeredByName } : {}),
        ...(ask.state === AskState.yes ? { ...yesGave(ask, ask.group, askingMac(ask.device, ask.groupId), now, timezone), ...(ask.groupId !== ask.fromGroupId ? { t: ask.group.name } : {}) } : {}),
      },
      now,
      // Marked told with its alert: a sweep running beside this one tells it no second time.
      taken ? undefined : async (tx) => (await tx.ask.updateMany({ where: { id: ask.id, answerToldAt: null }, data: { answerToldAt: now } })).count > 0,
    );
    // A yes by its id was marked told when it was taken: unmarked, the next sweep tells it.
    if (!told && taken) await prisma().ask.updateMany({ where: { id: ask.id }, data: { answerToldAt: null } }).catch(() => undefined);
  }
}

/**
 * A parent's write lifted a group's pause (`pause`) or rules (`ruleIds`), for one group or, with
 * `groupId` null, every group a rule covers: each waiting ask about what was lifted is answered yes,
 * by that parent, whether or not they answered it by its id. An ask to unblock is answered only once
 * nothing it is about blocks the asking device: its group's pause, its Block button rule or its own block.
 */
export async function answerAsks(
  session: Parameters<typeof sessionActor>[0],
  groupId: string | null,
  lifted: { pause?: boolean; ruleIds?: string[] },
): Promise<void> {
  await answerLiftedAsks(session, groupId, lifted);
  // Inside a yes's transaction, the child is told once it commits, never of a yes that rolls back.
  await afterCommit(() => tellAnsweredAsks());
}

async function answerLiftedAsks(
  session: Parameters<typeof sessionActor>[0],
  groupId: string | null,
  lifted: { pause?: boolean; ruleIds?: string[] },
): Promise<void> {
  const now = new Date();
  const by = sessionActor(session);
  const yes = { state: AskState.yes, answeredAt: now, answeredByAccountId: by.accountId, answeredByName: by.name };
  if (lifted.ruleIds?.length) {
    await prisma().ask.updateMany({ where: { ...(groupId ? { groupId } : {}), ...open(now), about: "rule", ruleId: { in: lifted.ruleIds } }, data: yes });
  }
  // A rule lifted may be a group's Block button rule, which an ask to unblock is about too.
  if (!lifted.pause && !lifted.ruleIds?.length) return;
  const waiting = await prisma().ask.findMany({ where: { ...(groupId ? { groupId } : {}), about: "pause", ...open(now) }, include: { device: { select: askingAppSelect } } });
  if (!waiting.length) return;
  const { timezone } = await loadHousehold();
  for (const ask of waiting) {
    const group = await prisma().group.findUnique({ where: { id: ask.groupId }, include: groupInclude });
    // Something it is about still blocks: the ask waits, closing when that does.
    if (group && unblockAskEnd(group, now, timezone, askingMac(ask.device, group.id)) !== undefined) {
      await followPause(group.id);
      continue;
    }
    await prisma().ask.updateMany({ where: { id: ask.id, ...open(now) }, data: yes });
  }
}

/** The FamilyFi Me sign-ins of a group that run on one device. */
async function askingAppIds(mac: string, groupId: string): Promise<string[]> {
  const apps = await prisma().pairedDevice.findMany({ where: { groupId }, select: { id: true, ...askingAppSelect } });
  return apps.filter((app) => askingMac(app, groupId) === mac).map((app) => app.id);
}

/**
 * A move out of `groupId` ended a device's own block (`assignDevice`). No parent said yes, so a waiting
 * ask to unblock from the child's app on it is never answered here: it follows what still blocks the
 * group, or, with nothing left that it is about, closes as `ended`, as when a block ends on its own.
 */
export async function unblockAskAfterMove(mac: string, groupId: string): Promise<void> {
  const now = new Date();
  const ask = await prisma().ask.findFirst({ where: { groupId, deviceId: { in: await askingAppIds(mac, groupId) }, about: "pause", ...open(now) } });
  if (!ask) return;
  const { timezone } = await loadHousehold();
  const group = await prisma().group.findUniqueOrThrow({ where: { id: groupId }, include: groupInclude });
  if (unblockAskEnd(group, now, timezone) !== undefined) await followPause(groupId);
  else await prisma().ask.updateMany({ where: { id: ask.id, ...open(now) }, data: { state: AskState.ended } });
}

/**
 * A parent's write on one device alone (`device-lifts.ts`): what a waiting ask from the child's app on
 * that device is about is answered yes once it no longer blocks the device, and else followed, as
 * `answerAsks` does for a group. `anew`: the write blocked or unblocked the device, so an earlier yes
 * to unblock it is over (`endEarlierUnblockYes`).
 */
export async function answerDeviceAsks(session: Parameters<typeof sessionActor>[0], device: { id: string; mac: string; groupId: string }, anew: boolean): Promise<void> {
  const now = new Date();
  const { groupId } = device;
  const deviceId = { in: await askingAppIds(device.mac, groupId) };
  if (!deviceId.in.length) return;
  if (anew) await prisma().ask.updateMany({ where: { groupId, deviceId, about: "pause", state: AskState.yes }, data: { state: AskState.ended } });
  const ask = await prisma().ask.findFirst({ where: { groupId, deviceId, ...open(now) } });
  if (!ask) return;
  if (ask.about === "pause") {
    await answerAsks(session, groupId, { pause: true });
    return;
  }
  const lift = ask.ruleId ? await prisma().ruleDevice.findUnique({ where: { ruleId_deviceId: { ruleId: ask.ruleId, deviceId: device.id } } }) : null;
  if (lift && liveOverride(lift, now)) await answerAsks(session, groupId, { ruleIds: [ask.ruleId!] });
}

/**
 * A group's pause, or the asking device's own block, was set again or extended, or part of what blocks
 * it was lifted: a waiting ask to unblock now closes at the earlier of the household's timeout and the
 * end of what it is about (`unblockAskEnd`).
 */
export async function followPause(groupId: string): Promise<void> {
  const now = new Date();
  const waiting = await prisma().ask.findMany({ where: { groupId, about: "pause", ...open(now) }, include: { device: { select: askingAppSelect } } });
  if (!waiting.length) return;
  const { askTimeoutMinutes, timezone } = await loadHousehold();
  const group = await prisma().group.findUnique({ where: { id: groupId }, include: groupInclude });
  for (const ask of waiting) {
    const end = group ? unblockAskEnd(group, now, timezone, askingMac(ask.device, groupId)) : undefined;
    const timeout = new Date(ask.createdAt.getTime() + askTimeoutMinutes * 60_000);
    const endsWithBlock = end !== null && end !== undefined && end <= timeout;
    await prisma().ask.updateMany({ where: { id: ask.id, ...open(now) }, data: { expiresAt: endsWithBlock ? end : timeout, endsWithBlock } });
  }
}

/**
 * A group unblocked or blocked again by a parent's write (paused, resumed, unblocked, or its Block
 * button rule lifted or put back) is newer than any yes that unblocked it before: that yes ends, so
 * the child's day tells only the newest unblock and never one from before a later block. `keep` is
 * the ask this write answers by its id, already taken as yes (`claimAsk`).
 */
export async function endEarlierUnblockYes(groupIds: string | string[], keep?: string): Promise<void> {
  const ids = typeof groupIds === "string" ? [groupIds] : groupIds;
  if (!ids.length) return;
  await prisma().ask.updateMany({
    where: { groupId: { in: ids }, about: "pause", state: AskState.yes, ...(keep ? { id: { not: keep } } : {}) },
    data: { state: AskState.ended },
  });
}

/**
 * A change to a group ended what its devices did on their own (`endDevicesOwn`). One that had its own block
 * is unblocked anew, and one that had its own unblock may be blocked again, so an earlier yes to unblock is
 * over. What waits is settled after (`settleWaiting`).
 */
export async function settleEndedAlone(session: Parameters<typeof sessionActor>[0], groupId: string, ended: EndedAlone): Promise<void> {
  if (ended.blocked || ended.unblocked) await endEarlierUnblockYes(groupId);
  await settleWaiting(session, groupId, ended);
}

/**
 * Once a change to a group has ended its devices' own: a waiting ask to unblock is answered yes when a
 * block that ended was all it was about, and otherwise follows what still blocks.
 */
export async function settleWaiting(session: Parameters<typeof sessionActor>[0], groupId: string, ended: EndedAlone): Promise<void> {
  if (ended.blocked) await answerAsks(session, groupId, { pause: true });
  else await followPause(groupId);
}

/** Asks are kept a week, well past the day a group shows its latest. */
const ASK_KEPT_MS = 7 * 24 * 60 * 60_000;

/**
 * The sync pass's sweep: an ask left waiting past its end closes, `ended` with its block, else
 * `timedOut`, and asks older than a week go.
 */
export async function closeLapsedAsks(now: Date): Promise<void> {
  await prisma().ask.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - ASK_KEPT_MS) } } });
  const lapsed = { state: AskState.waiting, expiresAt: { lte: now } };
  await prisma().ask.updateMany({ where: { ...lapsed, endsWithBlock: true }, data: { state: AskState.ended } });
  await prisma().ask.updateMany({ where: { ...lapsed, endsWithBlock: false }, data: { state: AskState.timedOut } });
}
