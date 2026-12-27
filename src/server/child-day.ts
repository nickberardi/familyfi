import { AccountKind, GroupKind } from "@prisma/client";
import { asOwnGroup, asPhoneGroup } from "@/lib/device-overrides";
import { isWindowActive } from "@/lib/rule-windows";
import { groupLift, ruleInternetWindows, rulePaused, type Rule } from "@/lib/rules";
import type { Actor, Device, Group } from "@/lib/types";
import { say } from "@/i18n/message";
import { prisma } from "./db";
import { deviceInclude, publicDevice } from "./devices";
import { ASK_SHOWN_MS, askingAppSelect, getGroup, presentAsk } from "./groups";
import { loadHousehold } from "./household";
import { ApiError } from "./http";
import { listRules } from "./rules";
import { askingMac } from "./unblock-targets";

/*
 * What a child's phone (FamilyFi Me) reads, through the routes every client uses: `GET /groups`,
 * `GET /groups/{id}` and `GET /rules`. It reads its own group and the Things groups a parent shares
 * with children (`kidsCanAsk`), and builds each one's day with `groupDayOf` (src/lib/child-day.ts).
 * FamilyFi Me on a TV reads only the Things group it signs in for.
 * On its own group it is told what applies to the device it runs on, when FamilyFi has matched it to one
 * in that group: that device's own block, unblock and rule lifts, in the fields it already reads.
 * These trim the answers to those groups, and name no one for the recovery account, which is no
 * person, so FamilyFi Me tells the pause without a name.
 */

export async function recoveryAccountIds(): Promise<Set<string>> {
  const accounts = await prisma().account.findMany({ where: { kind: AccountKind.recovery }, select: { id: true } });
  return new Set(accounts.map((account) => account.id));
}

function unnamed(recovery: Set<string>) {
  return (by: Actor): Actor => (by?.accountId && recovery.has(by.accountId) ? null : by);
}

/** The Things groups a parent shares with children, oldest first. */
export async function sharedThingIds(): Promise<string[]> {
  const things = await prisma().group.findMany({ where: { kind: GroupKind.things, kidsCanAsk: true }, select: { id: true }, orderBy: { createdAt: "asc" } });
  return things.map((thing) => thing.id);
}

/**
 * Every group a child's phone reads: its own first, then the shared Things. A TV (`me-tv`) signs in for
 * a Things group, and reads that group alone.
 */
export async function childGroupIds(ownGroupId: string): Promise<string[]> {
  const own = await prisma().group.findUnique({ where: { id: ownGroupId }, select: { kind: true } });
  if (own?.kind === GroupKind.things) return [ownGroupId];
  return [ownGroupId, ...(await sharedThingIds())];
}

/** Refuses a group a child's phone does not read, as if it were not there. */
export async function requireChildReads(ownGroupId: string, groupId: string): Promise<void> {
  if (!(await childGroupIds(ownGroupId)).includes(groupId)) throw new ApiError(404, "not_found", say("errors.groupNotFound"));
}

/**
 * The device on the network a FamilyFi Me sign-in runs on, a Watch's being its phone's, or null while
 * it is matched to none or that device is not in `groupId`, its own group.
 */
export async function askingDevice(pairedDeviceId: string, groupId: string): Promise<Device | null> {
  const mac = askingMac(await prisma().pairedDevice.findUnique({ where: { id: pairedDeviceId }, select: askingAppSelect }), groupId);
  const device = mac ? await prisma().device.findFirst({ where: { mac, groupId }, include: deviceInclude }) : null;
  return device && (publicDevice(device) as Device);
}

/** A child's own group and its rules as its device has them. A device that only follows its group changes nothing. */
async function ownGroupOf(device: Device, group: Group): Promise<Group> {
  const now = new Date();
  const [{ timezone }, all] = await Promise.all([loadHousehold(), listRules(group.id)]);
  const { group: phone, rules } = asPhoneGroup(device, group, all, now);
  const blocks = rules.some(
    (rule) =>
      rule.kind === "internet" && rule.enabled && !rulePaused(rule, now) && !groupLift(rule, group.id, now) && ruleInternetWindows(rule).some((window) => isWindowActive(window, now, timezone)),
  );
  // As for a group's own break: a window on meanwhile still blocks, so nothing is allowed.
  const own = blocks && phone.suspension.resumesAt ? { ...phone, allowance: { active: false, until: null, by: null } } : phone;
  return { ...own, access: own.suspension.active ? "paused" : own.allowance.active ? "allowed" : blocks ? "blocked" : "available" };
}

/**
 * A shared Thing's latest ask from this child in the last day, whatever other children asked since,
 * so the child keeps its own answer and when it can ask again.
 */
async function ownAskOn(thingId: string, ownGroupId: string, now = new Date()): Promise<Group["ask"]> {
  const ask = await prisma().ask.findFirst({
    where: { groupId: thingId, fromGroupId: ownGroupId, createdAt: { gt: new Date(now.getTime() - ASK_SHOWN_MS) } },
    orderBy: { createdAt: "desc" },
    include: { fromGroup: { select: { name: true } }, device: { select: { displayName: true, clientType: true } } },
  });
  return ask ? presentAsk(ask, now) : undefined;
}

/**
 * A group as a child's phone reads it. On a shared Thing the child sees only its own latest ask,
 * so another child's ask is never told as theirs, and its own is never hidden by a later one. `device`
 * is the one it runs on (`askingDevice`): the child's own group reads as that device has it, and an ask
 * about another device alone is left out, since it would tell that the other is blocked.
 */
export async function groupForChild(read: Group, ownGroupId: string = read.id, device: Device | null = null): Promise<Group> {
  const actor = unnamed(await recoveryAccountIds());
  const group = device?.overrides && read.id === ownGroupId ? await ownGroupOf(device, read) : read;
  const { ask, ...rest } = group;
  // A child's own family group asked itself. A Things group may be read by a TV signed in for it and
  // by children it is shared with: the TV keeps its own ask, never a child's.
  const own = group.id === ownGroupId && group.kind === "family" ? ask : ask?.from?.groupId === ownGroupId ? ask : await ownAskOn(group.id, ownGroupId);
  const aboutAnother = ask?.deviceMac && ask.deviceMac !== device?.mac && own?.id === ask.id;
  const told = own && !aboutAnother ? { ...own } : undefined;
  delete told?.deviceMac;
  return {
    ...rest,
    // The group's own resolver address can name the household's account at a DNS service; no child's phone or TV uses it.
    dohOverrideUrl: null,
    suspension: { ...group.suspension, by: actor(group.suspension.by) },
    allowance: { ...group.allowance, by: actor(group.allowance.by) },
    ...(told ? { ask: { ...told, ...(told.by !== undefined ? { by: actor(told.by) } : {}) } } : {}),
  };
}

/**
 * The rules a child's phone reads: the household's own rules that cover one of the groups it reads
 * (never a built-in protection), each showing only those groups among those it covers and lifts.
 * `device` is the one it runs on: what is lifted for it alone reads as lifted for its group.
 */
export async function rulesForChild(rules: Rule[], groupIds: string[], ownGroupId: string, device: Device | null): Promise<Rule[]> {
  const actor = unnamed(await recoveryAccountIds());
  const reads = new Set(groupIds);
  const own = device?.overrides ? asOwnGroup(device, await getGroup(ownGroupId), rules, new Date()).rules : rules;
  return own
    .filter((rule) => rule.builtIn === null && (rule.groupIds ?? []).some((id) => reads.has(id)))
    .map((rule) => ({
      ...rule,
      groupIds: (rule.groupIds ?? []).filter((id) => reads.has(id)),
      pause: { ...rule.pause, by: actor(rule.pause.by) },
      groupPauses: (rule.groupPauses ?? []).filter((item) => reads.has(item.groupId)).map((item) => ({ ...item, pause: { ...item.pause, by: actor(item.pause.by) } })),
    }));
}
