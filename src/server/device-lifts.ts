import { GroupKind, Prisma, RuleLiftKind } from "@prisma/client";
import { z } from "zod";
import { COUNTRIES_RULE_ID } from "@/lib/rules";
import { extendSuspensionUntil } from "@/lib/schedule";
import { answerDeviceAsks } from "./asks";
import { enqueueChange } from "./changes";
import { prisma, withTransaction } from "./db";
import { liveOverride } from "./device-overrides";
import { deviceInclude, deviceNotFound, presentDevice, type DeviceWithRules, type PublicDevice } from "./devices";
import { refuseBlockOfFamilyfi } from "./familyfi-computer";
import { INTERNET_RULE_ID, savePauseRule } from "./group-internet";
import type { UnblockAction } from "./group-unblock";
import { blockRuleOf, groupInclude, type GroupWithRules, lifted, pauseOf, sessionActor } from "./groups";
import { readJson } from "./guard";
import { ApiError, jsonError } from "./http";
import { loadHousehold } from "./household";
import { lockRules, pauseChanged, readOptionalJson, type LiftAction, type LiftBody } from "./rule-lifts";
import { isLockDnsRule, lockHousehold } from "./rules";
import { unblockTargets } from "./unblock-targets";

/**
 * Blocks, unblocks and lifts one rule for a single device, apart from its group, which these never
 * change. Each is a row in `RuleDevice`: on an ordinary rule, `allow` (the device's unblock) or `pause`
 * (that rule lifted) leaves it out of the rule; on its group's hidden pause rule, `pause` is the
 * device's own block and `allow` leaves it out of the group's pause.
 */

export type DeviceRuleAction = Extract<LiftAction, "pause" | "resume" | "extend">;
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
 */
async function onDevice(session: Session, mac: string, scope: string, which: Prisma.RuleWhereInput, work: (held: Held) => Promise<boolean>): Promise<Answer> {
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
      await answerDeviceAsks(session, { id: device.id, mac, groupId: group.id }, anew);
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

function futureUntil(value: string, now: Date): Date {
  const until = new Date(value);
  if (until.getTime() <= now.getTime()) throw new ApiError(400, "invalid_request", "until must be in the future.");
  return until;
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

/**
 * Unblocks a device: its own block ends, and it is left out of what its group's Unblock would lift
 * (`unblockTargets`), but for a rule already lifted for it alone, and out of the group's pause. With no
 * time, only what blocks it now and it isn't already unblocked from, each until its own end as it is now,
 * refused when one has none; when that was only the device's own block, it follows its group again. `end`
 * drops the unblock, and `extend` gives its lifts one new end. `body` is what `readDeviceLiftBody` read.
 */
export async function unblockDevice(session: Session, action: UnblockAction, mac: string, body: LiftBody): Promise<Answer> {
  const scope = action === "extend" ? "extend" : "unblock";
  return onDevice(session, mac, scope, {}, async (held) => {
    const { device, group, rows, seen, now, timezone } = held;
    const allows = (list: Row[]) => list.filter((row) => row.kind === RuleLiftKind.allow);
    if (action === "end") {
      const { count } = await prisma().ruleDevice.deleteMany({ where: { deviceId: device.id, kind: RuleLiftKind.allow } });
      return count > 0;
    }
    if (action === "extend") {
      await extendRows(held, allows(rows), allows(seen), body.minutes!, () => new ApiError(409, "not_unblocked", "Extend requires an active unblock."));
      return false;
    }

    const requested = body.until ? futureUntil(body.until, now) : undefined;
    const { block, blockedByPause, candidates, ends } = unblockTargets(group, now, timezone);
    const liftedAlone = new Set(rows.filter((row) => row.kind === RuleLiftKind.pause).map((row) => row.ruleId));
    // With no time, what the device is already unblocked from keeps its own end.
    const unblocked = new Set(requested ? [] : allows(rows).map((row) => row.ruleId));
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

/**
 * A verb on one rule for a device alone: on `internet`, the device's own block; on a rule its group
 * has, that rule lifted. `body` is what `readDeviceLiftBody` read.
 */
export async function liftDeviceRule(session: Session, action: DeviceRuleAction, target: { mac: string; ruleId: string }, body: LiftBody): Promise<Answer> {
  const internet = target.ruleId === INTERNET_RULE_ID;
  return onDevice(session, target.mac, action, internet ? { systemGroupId: { not: null } } : { id: target.ruleId, systemGroupId: null }, async (held) => {
    const { device, group, rows, seen, now } = held;
    const rule = internet ? blockRuleOf(group) : deviceRuleOf(group, target.ruleId);
    // As for a group: its block, or on a Thing the Block button rule, blocks or unblocks it.
    const blocks = internet || (group.kind === GroupKind.things && rule?.id === group.blockButtonRuleId);
    const own = (list: Row[]) => list.filter((row) => row.ruleId === rule?.id && row.kind === RuleLiftKind.pause);

    if (action === "resume") {
      if (!rule) return false;
      const { count } = await prisma().ruleDevice.deleteMany({ where: { deviceId: device.id, ruleId: rule.id, kind: RuleLiftKind.pause } });
      return blocks && count > 0;
    }
    if (!internet && !rule!.enabled) throw new ApiError(409, "rule_off", "This rule is off.");
    if (action === "extend") {
      await extendRows(held, own(rows), own(seen), body.minutes!, () => new ApiError(409, "not_paused", "Extend requires an active pause."));
      return false;
    }
    const until = futureUntil(body.until!, now);
    if (internet) {
      // A block replaces every lift the device had.
      await prisma().ruleDevice.deleteMany({ where: { deviceId: device.id } });
      await writeRow(session, device.id, await savePauseRule(group), RuleLiftKind.pause, until);
    } else {
      await writeRow(session, device.id, rule!.id, RuleLiftKind.pause, until);
    }
    return blocks;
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

const PauseBody = z.object({ until: z.string().datetime() }).strict();
const UnblockBody = PauseBody.partial();
const ExtendBody = z.object({ minutes: z.number().int().positive() }).strict();
const EmptyBody = z.object({}).strict();

/**
 * The request body a device's verb takes: `until` to block it or lift a rule, an optional `until` to
 * unblock it, `minutes` to extend, none to end. A time is never null, as nothing a device does alone is forever. Unlike the group's, a field it does not know is refused.
 */
export async function readDeviceLiftBody(
  request: Request,
  action: DeviceRuleAction | UnblockAction,
): Promise<{ ok: true; body: LiftBody } | { ok: false; response: Response }> {
  const read = action === "extend" ? await readJson(request) : await readOptionalJson(request);
  if (!read.ok) return read;
  const [schema, message] =
    action === "extend"
      ? ([ExtendBody, "minutes, a positive integer, is all this takes."] as const)
      : action === "pause"
        ? ([PauseBody, "until, a time, is required, and is all this takes."] as const)
        : action === "unblock"
          ? ([UnblockBody, "until, a time, is all this takes."] as const)
          : ([EmptyBody, "This takes no fields."] as const);
  const parsed = schema.safeParse(read.value);
  if (!parsed.success) return { ok: false, response: jsonError(400, "invalid_request", message) };
  return { ok: true, body: parsed.data };
}
