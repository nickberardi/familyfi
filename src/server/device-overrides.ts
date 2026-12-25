import { RuleLiftKind } from "@prisma/client";
import { prisma } from "./db";

/** Whether a row still applies. */
export function liveOverride(row: { until: Date }, now: Date): boolean {
  return row.until > now;
}

/**
 * What devices do now apart from their groups on one rule, by MAC address: those it is lifted for
 * alone, and on a group's hidden pause rule (`system`), which blocks, those with a block of their own.
 * Only a device still in a group the rule covers counts.
 */
export function devicesApart(
  rule: { rows: { deviceId: string; kind: RuleLiftKind; until: Date }[]; groupIds: string[]; system: boolean },
  deviceById: ReadonlyMap<string, { mac: string; groupId: string | null }>,
  now: Date,
): { liftedMacs: string[]; blockedMacs: string[] } {
  const apart = { liftedMacs: [] as string[], blockedMacs: [] as string[] };
  for (const row of rule.rows) {
    const device = deviceById.get(row.deviceId);
    if (!device?.groupId || !rule.groupIds.includes(device.groupId) || !liveOverride(row, now)) continue;
    (rule.system && row.kind === RuleLiftKind.pause ? apart.blockedMacs : apart.liftedMacs).push(device.mac);
  }
  return apart;
}

/** Removes what devices do apart from their group: the devices named, or those now in a group, on one of its rules or on all. */
export async function clearDeviceOverrides(where: { deviceIds: string[] } | { groupId: string; ruleId?: string }): Promise<number> {
  const { count } = await prisma().ruleDevice.deleteMany({
    where: "deviceIds" in where ? { deviceId: { in: where.deviceIds } } : { ruleId: where.ruleId, device: { groupId: where.groupId } },
  });
  return count;
}

/** Whether the device has a block of its own now, on its group's hidden pause rule. */
export async function hasOwnBlock(deviceId: string, now = new Date()): Promise<boolean> {
  const rows = await prisma().ruleDevice.findMany({ where: { deviceId, rule: { systemGroupId: { not: null } }, kind: RuleLiftKind.pause }, select: { until: true } });
  return rows.some((row) => liveOverride(row, now));
}

/** What a change to a group ended for its devices: a block one had alone, or an unblock one had alone. */
export type EndedAlone = { blocked: boolean; unblocked: boolean };

/** A person's change to a group overrides what its devices do on their own, on every rule: all of it ends. */
export async function endDevicesOwn(groupId: string): Promise<EndedAlone> {
  const now = new Date();
  const rows = await prisma().ruleDevice.findMany({ where: { device: { groupId } }, select: { kind: true, until: true, rule: { select: { systemGroupId: true } } } });
  await clearDeviceOverrides({ groupId });
  const live = rows.filter((row) => liveOverride(row, now));
  return {
    blocked: live.some((row) => row.kind === RuleLiftKind.pause && row.rule.systemGroupId === groupId),
    unblocked: live.some((row) => row.kind === RuleLiftKind.allow),
  };
}

export async function expireDeviceOverrides(now: Date): Promise<void> {
  await prisma().ruleDevice.deleteMany({ where: { until: { lte: now } } });
}
