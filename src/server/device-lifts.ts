import { GroupKind, Prisma, RuleLiftKind } from "@prisma/client";
import { COUNTRIES_RULE_ID } from "@/lib/rules";
import { extendSuspensionUntil } from "@/lib/schedule";
import { answerDeviceAsks } from "./asks";
import { enqueueChange } from "./changes";
import { prisma, withTransaction } from "./db";
import { liveOverride } from "./device-overrides";
import { deviceInclude, deviceNotFound, presentDevice, type DeviceWithRules, type PublicDevice } from "./devices";
import { refuseBlockOfFamilyfi } from "./familyfi-computer";
import { ruleEnd, ruleOff, savePauseRule } from "./group-lifts";
import { blockRuleOf, groupInclude, type GroupWithRules, lifted, pauseOf, sessionActor } from "./groups";
import { ApiError } from "./http";
import { loadHousehold } from "./household";
import type { LiftTarget } from "./lift-bodies";
import { futureUntil, lockRules, pauseChanged } from "./rule-lifts";
import { isLockDnsRule, lockHousehold } from "./rules";
import { unblockTargets } from "./unblock-targets";

/*
 * A device's four verbs, its group's own, for it alone: the group never changes, and nothing a device
 * does alone is forever. Each is a row in `RuleDevice`: on an ordinary rule, a lift that leaves it out of
 * the rule (`allow` from an unblock, `pause` from one rule lifted); on its group's hidden pause rule,
 * `pause` is the device's own block and `allow` leaves it out of the group's block.
 */

type Session = Parameters<typeof sessionActor>[0];
type Row = DeviceWithRules["rules"][number];
type Answer = { device: PublicDevice; change: Awaited<ReturnType<typeof enqueueChange>> };

/** What a verb decides from, all read under its locks. `seen` is the device's rows as they were when the request arrived. */
type Held = { device: DeviceWithRules; group: GroupWithRules; rows: Row[]; seen: Row[]; now: Date; timezone: string };

/**
 * Runs one verb on a device in its group, in one transaction with its change. Locks are taken in the
 * order every other writer takes them: household, group, device, then each rule `which` picks, in id
 * order, with its cover of the group. A device that changed group while this waited is not written for
 * the group it left: the verb starts again, as if it had arrived after the move. `work` says whether it
 * blocked or unblocked the device; a child's ask from that device is then answered or followed, last.
 * `answering`: the ask this answers, already taken as yes (`answerAsk`).
 */
async function onDevice(session: Session, mac: string, scope: string, which: Prisma.RuleWhereInput, work: (held: Held) => Promise<boolean>, answering?: string): Promise<Answer> {
  for (;;) {
    const arrived = await prisma().device.findUnique({ where: { mac }, include: deviceInclude });
    if (!arrived) throw deviceNotFound();
    const answer = await withTransaction(async (): Promise<Answer | null> => {
      const db = prisma();
      await lockHousehold(db);
      const household = await loadHousehold();
      refuseBlockOfFamilyfi(mac, household.familyfiMac);
      if (arrived.groupId) await db.$queryRaw`SELECT "id" FROM "Group" WHERE "id" = ${arrived.groupId} FOR UPDATE`;
      const [locked] = await db.$queryRaw<{ groupId: string | null }[]>`SELECT "groupId" FROM "Device" WHERE "id" = ${arrived.id} FOR UPDATE`;
      if (!locked) throw deviceNotFound();
      if (locked.groupId !== arrived.groupId) return null;
      if (!locked.groupId) throw new ApiError(409, "no_group", "This device is not in a group, so there is nothing to block or unblock.");
      await lockRules(locked.groupId, which);

      const now = new Date();
      const device = await db.device.findUniqueOrThrow({ where: { mac }, include: deviceInclude });
      const group = await db.group.findUniqueOrThrow({ where: { id: locked.groupId }, include: groupInclude });
      const live = (rows: Row[]) => rows.filter((row) => liveOverride(row, now));
      const anew = await work({ device, group, rows: live(device.rules), seen: live(arrived.rules), now, timezone: household.timezone });
      await answerDeviceAsks(session, { id: device.id, mac, groupId: group.id }, anew, answering);
      const change = await enqueueChange(scope, mac);
      return { device: await presentDevice(await db.device.findUniqueOrThrow({ where: { mac }, include: deviceInclude })), change };
    });
    if (answer) return answer;
  }
}

/** Writes the device's one row on a rule, replacing what it had there. */
async function writeRow(session: Session, deviceId: string, ruleId: string, kind: RuleLiftKind, until: Date): Promise<void> {
  const actor = sessionActor(session);
  const data = { kind, until, byAccountId: actor.accountId, byName: actor.name };
  await prisma().ruleDevice.upsert({ where: { ruleId_deviceId: { ruleId, deviceId } }, update: data, create: { ruleId, deviceId, ...data } });
}

/**
 * Gives the rows one new end: the latest of them plus `minutes`. Only over the rows the request saw:
 * a second parent's More time that waited for the first is refused, not added on top.
 */
async function extendRows({ device, now }: Held, rows: Row[], seen: Row[], minutes: number, none: () => ApiError): Promise<void> {
  const key = (list: Row[]) => list.map((row) => `${row.ruleId}@${row.until.getTime()}`).sort().join(",");
  if (key(rows) !== key(seen)) throw pauseChanged();
  if (rows.length === 0) throw none();
  const latest = new Date(Math.max(...rows.map((row) => row.until.getTime())));
  const until = extendSuspensionUntil(latest, now, minutes * 60_000);
  await prisma().ruleDevice.updateMany({ where: { deviceId: device.id, ruleId: { in: rows.map((row) => row.ruleId) } }, data: { until } });
}

/** Blocks all the device's internet until `until`, replacing every lift it had. */
export async function blockDevice(session: Session, mac: string, body: { until: string }): Promise<Answer> {
  return onDevice(session, mac, "block", {}, async ({ device, group, now }) => {
    const until = futureUntil(body.until, now)!;
    await prisma().ruleDevice.deleteMany({ where: { deviceId: device.id } });
    await writeRow(session, device.id, await savePauseRule(group), RuleLiftKind.pause, until);
    return true;
  });
}

/**
 * Unblocks a device: its own block ends, and it is left out of what its group's Unblock would lift
 * (`unblockTargets`), but for a rule already lifted for it alone, and out of the group's block. With no
 * time, only what blocks it now and it isn't already unblocked from, each until its own end as it is now,
 * refused when one has none; when that was only the device's own block, it follows its group again. With
 * `ruleId`, only that rule is lifted for it.
 */
export async function unblockDevice(session: Session, mac: string, body: { ruleId?: string; until?: string }): Promise<Answer> {
  if (body.ruleId !== undefined) return liftDeviceRule(session, mac, body.ruleId, body.until);
  return onDevice(session, mac, "unblock", {}, async ({ device, group, rows, now, timezone }) => {
    const requested = futureUntil(body.until, now) ?? undefined;
    const { block, blockedByPause, candidates, ends } = unblockTargets(group, now, timezone);
    const liftedAlone = new Set(rows.filter((row) => row.kind === RuleLiftKind.pause).map((row) => row.ruleId));
    // With no time, what the device is already unblocked from keeps its own end.
    const unblocked = new Set(requested ? [] : rows.filter((row) => row.kind === RuleLiftKind.allow).map((row) => row.ruleId));
    const targets = candidates.filter(
      // A rule the group's own unblock lifts is not blocking this device now.
      ({ rule, ...link }) => !liftedAlone.has(rule.id) && !unblocked.has(rule.id) && (requested || (ends.get(rule.id) !== undefined && !lifted(link, now))),
    );
    const ownBlock = block !== undefined && liftedAlone.has(block.id);
    // A pause on a break blocks nothing now, but would again before this unblock is over.
    const { set } = pauseOf(block, now);
    const liftsPause = set && !unblocked.has(block!.id) && (requested !== undefined || blockedByPause || targets.length > 0);
    if (targets.length === 0 && !liftsPause && !ownBlock) throw new ApiError(409, "not_blocked", "Nothing is blocking this device now.");

    // Each end is known before anything is written: a device is never unblocked with none.
    const lifts = [
      ...targets.map(({ rule }) => ({ ruleId: rule.id, end: ends.get(rule.id) })),
      ...(liftsPause ? [{ ruleId: block!.id, end: block!.expiresAt }] : []),
    ].map(({ ruleId, end }) => {
      const until = requested ?? end;
      if (!until) throw new ApiError(409, "indefinite", "This block has no end. Choose how long to unblock for.");
      return { ruleId, until };
    });

    if (ownBlock) await prisma().ruleDevice.deleteMany({ where: { deviceId: device.id, ruleId: block.id } });
    for (const { ruleId, until } of lifts) await writeRow(session, device.id, ruleId, RuleLiftKind.allow, until);
    return ownBlock || liftsPause || targets.some(({ rule }) => rule.id === group.blockButtonRuleId);
  });
}

/** Lifts one of the group's rules for the device alone: with no time, until the rule's active windows end. */
async function liftDeviceRule(session: Session, mac: string, ruleId: string, requested: string | undefined): Promise<Answer> {
  return onDevice(session, mac, "unblock", { id: ruleId, systemGroupId: null }, async ({ device, group, now, timezone }) => {
    const rule = deviceRuleOf(group, ruleId);
    if (!rule.enabled) throw ruleOff();
    const until = futureUntil(requested, now) ?? ruleEnd(rule, now, timezone);
    if (!until) throw new ApiError(409, "indefinite", "This rule is always on. Choose how long to unblock for.");
    await writeRow(session, device.id, rule.id, RuleLiftKind.pause, until);
    return isButtonRule(group, rule.id);
  });
}

/** Whether lifting this rule unblocks the device, as for its group: on a Thing, its Block button rule. */
function isButtonRule(group: GroupWithRules, ruleId: string): boolean {
  return group.kind === GroupKind.things && ruleId === group.blockButtonRuleId;
}

/** The device's rows a resume or extend acts on: its own block, its unblock, or its lift of one rule, whichever kind that is. */
function rowsOf(group: GroupWithRules, target: LiftTarget): (row: Row) => boolean {
  if (target.ruleId !== undefined) {
    const { id } = deviceRuleOf(group, target.ruleId);
    return (row) => row.ruleId === id;
  }
  const blockId = blockRuleOf(group)?.id;
  if (target.of === "block") return (row) => row.ruleId === blockId && row.kind === RuleLiftKind.pause;
  return (row) => row.kind === RuleLiftKind.allow;
}

/** Ends the device's own block, its unblock, or its lift of one rule. With nothing to end, nothing changes. */
export async function resumeDevice(session: Session, mac: string, target: LiftTarget, answering?: string): Promise<Answer> {
  const work = async ({ device, group }: Held) => {
    const mine = device.rules.filter(rowsOf(group, target)).map((row) => row.ruleId);
    const { count } = await prisma().ruleDevice.deleteMany({ where: { deviceId: device.id, ruleId: { in: mine } } });
    return count > 0 && (target.ruleId === undefined || isButtonRule(group, target.ruleId));
  };
  return onDevice(session, mac, "resume", {}, work, answering);
}

/** Adds `minutes` to the device's own block, its unblock, or its lift of one rule. */
export async function extendDevice(session: Session, mac: string, body: LiftTarget & { minutes: number }): Promise<Answer> {
  return onDevice(session, mac, "extend", {}, async (held) => {
    const { group, rows, seen } = held;
    const mine = rowsOf(group, body);
    if (body.ruleId !== undefined && !deviceRuleOf(group, body.ruleId).enabled) throw ruleOff();
    const none = () =>
      body.of === "block" ? new ApiError(409, "not_paused", "Extend requires an active block.") : new ApiError(409, "not_unblocked", "Extend requires an active unblock.");
    await extendRows(held, rows.filter(mine), seen.filter(mine), body.minutes, none);
    return false;
  });
}

/** One of the group's rules that a device can be left out of: not its hidden pause rule, and not Lock DNS or Block countries, which no device's row ever names. */
function deviceRuleOf(group: GroupWithRules, ruleId: string) {
  const rule = group.rules.map((link) => link.rule).find((item) => item.id === ruleId);
  if (!rule || rule.systemGroupId !== null || isLockDnsRule(rule) || rule.id === COUNTRIES_RULE_ID) {
    throw new ApiError(404, "not_found", "This device's group does not have a rule by that id that one device can be left out of.");
  }
  return rule;
}
