import { AssignmentState, Prisma, RuleLiftKind } from "@prisma/client";
import type { DeviceOverride } from "@/lib/types";
import { unblockAskAfterMove } from "./asks";
import { say } from "@/i18n/message";
import { enqueueChange } from "./changes";
import { prisma, withTransaction } from "./db";
import { clearDeviceOverrides, hasOwnBlock, liveOverride } from "./device-overrides";
import { loadHousehold } from "./household";
import { INTERNET_RULE_ID } from "./group-lifts";
import { familyfiMac, findFamilyfiComputer, refuseGroupForFamilyfi } from "./familyfi-computer";
import { ApiError } from "./http";
import { normalizeMac } from "./mac";
import { pairedAppsByMac, refuseMoveFromOwner, type PairedAppLink } from "./paired-network";
import { networkInScope, type NetworkScope } from "./unifi/scope";

export function deviceScope(household: {
  unifiManageAllNetworks: boolean;
  unifiManagedNetworkIds: string[];
}): NetworkScope {
  return {
    manageAllNetworks: household.unifiManageAllNetworks,
    managedNetworkIds: household.unifiManagedNetworkIds,
  };
}

/** Everything `publicDevice` reads: the device and what it does apart from its group. */
export const deviceInclude = {
  rules: { include: { rule: { select: { systemGroupId: true, groups: { select: { groupId: true } } } } }, orderBy: { ruleId: "asc" } },
} satisfies Prisma.DeviceInclude;

export type DeviceWithRules = Prisma.DeviceGetPayload<{ include: typeof deviceInclude }>;

export type PublicDevice = ReturnType<typeof publicDevice>;

/**
 * What the device does apart from its group now, on the rules that cover that group, as sync applies
 * them. On the group's hidden pause rule, named `internet` as
 * the group's verbs name it, a `pause` is the device's own block and reads as `block`.
 */
function deviceOverrides(rows: DeviceWithRules["rules"], groupId: string | null, now: Date): DeviceOverride[] {
  return rows
    .filter((row) => liveOverride(row, now) && row.rule.groups.some((link) => link.groupId === groupId))
    .map((row) => {
      const hidden = row.rule.systemGroupId !== null;
      return {
        ruleId: hidden ? INTERNET_RULE_ID : row.ruleId,
        kind: hidden && row.kind === RuleLiftKind.pause ? "block" : row.kind,
        until: row.until.toISOString(),
        by: row.byName ? { accountId: row.byAccountId, name: row.byName } : null,
      };
    });
}

export function publicDevice(
  device: {
    mac: string;
    hostname: string | null;
    name?: string | null;
    ip: string | null;
    networkId: string | null;
    zoneId: string | null;
    groupId: string | null;
    assignment: AssignmentState;
    lastSeenAt: Date | null;
    presenceOnline: boolean | null;
    presenceCheckedAt: Date | null;
    connectedAt: Date | null;
    connectionType: string | null;
    accessPointName: string | null;
    manufacturer: string | null;
    createdAt: Date;
    rules?: DeviceWithRules["rules"];
  },
  scope?: NetworkScope,
  now = new Date(),
  /** `Household.presenceCheckedAt`: the last pass checked every device that existed then. */
  sweptAt: Date | null = null,
  /** `Household.familyfiMac`: the computer FamilyFi runs on. */
  familyfi: string | null = null,
  /** The paired app this device runs, if any. */
  pairedApp: PairedAppLink | undefined = undefined,
) {
  const inScope = scope ? networkInScope(scope, device.networkId) : true;
  // A pass writes a device only when it comes online or goes offline; every later pass checked it too.
  const swept = sweptAt && device.presenceOnline !== null && device.presenceCheckedAt && device.createdAt <= sweptAt && sweptAt > device.presenceCheckedAt;
  const checkedAt = swept ? sweptAt : device.presenceCheckedAt;
  const stale = checkedAt && now.getTime() - checkedAt.getTime() > 90_000;
  const presence = device.presenceOnline === null || !checkedAt
    ? "unknown"
    : device.presenceOnline
      ? stale ? "stale_online" : "online"
      : stale ? "stale_offline" : "offline";
  const overrides = deviceOverrides(device.rules ?? [], device.groupId, now);
  return {
    mac: device.mac,
    manufacturer: device.manufacturer,
    hostname: device.hostname,
    // Left out while the device has no name of its own in FamilyFi.
    ...(device.name ? { name: device.name } : {}),
    firstSeenAt: device.createdAt.toISOString(),
    ip: device.ip,
    networkId: device.networkId,
    zoneId: device.zoneId,
    groupId: device.groupId,
    assignment: device.assignment,
    lastSeenAt: device.lastSeenAt?.toISOString() ?? null,
    presence,
    presenceCheckedAt: checkedAt?.toISOString() ?? null,
    connectedAt: device.connectedAt?.toISOString() ?? null,
    connectionType: device.connectionType,
    accessPointName: device.accessPointName,
    unresolved: !device.zoneId,
    inScope,
    // Left out for every other device.
    ...(familyfi === device.mac ? { runsFamilyFi: true as const } : {}),
    ...(pairedApp ? { pairedApp } : {}),
    // Left out for a device that only follows its group.
    ...(overrides.length ? { overrides } : {}),
  };
}

export function deviceNotFound() {
  return new ApiError(404, "not_found", say("errors.deviceNotFound"));
}

/** The MAC address a request's path names, percent-encoded as it arrives. */
export function deviceMac(raw: string): string {
  try {
    return normalizeMac(decodeURIComponent(raw));
  } catch {
    throw new ApiError(400, "invalid_mac", say("errors.macInvalid"));
  }
}

/** One device as the API serves it after a write. */
export async function presentDevice(device: DeviceWithRules): Promise<PublicDevice> {
  const household = await loadHousehold();
  const apps = await pairedAppsByMac([device.mac]);
  return publicDevice(device, deviceScope(household), new Date(), household.presenceCheckedAt, household.familyfiMac, apps.get(device.mac));
}

/**
 * Every device, or only the `quarantined` or `assigned` ones. `address` is the host the caller
 * opened FamilyFi at, which can tell FamilyFi which device it runs on.
 */
export async function listDevices(assignment: string | null, address: string | null = null) {
  if (await findFamilyfiComputer({ address })) await enqueueChange("household");
  return publicDevices(assignment);
}

/** Every device, or only the `quarantined` or `assigned` ones, as the API serves them, without looking for the FamilyFi computer. */
export async function publicDevices(assignment: string | null = null) {
  const household = await loadHousehold();
  const devices = await prisma().device.findMany({
    where:
      assignment === "quarantined"
        ? { assignment: AssignmentState.quarantined }
        : assignment === "assigned"
          ? { assignment: AssignmentState.assigned }
          : {},
    include: deviceInclude,
    orderBy: { mac: "asc" },
  });
  const apps = await pairedAppsByMac();
  return devices.map((device) => {
    // The list leaves out the times, which move on every pass; the device's own read keeps them.
    type Listed = Omit<ReturnType<typeof publicDevice>, "lastSeenAt" | "presenceCheckedAt"> & { lastSeenAt?: string | null; presenceCheckedAt?: string | null };
    const listed: Listed = publicDevice(device, deviceScope(household), new Date(), household.presenceCheckedAt, household.familyfiMac, apps.get(device.mac));
    delete listed.lastSeenAt;
    delete listed.presenceCheckedAt;
    return listed;
  });
}

export async function getDevice(mac: string) {
  const household = await loadHousehold();
  const device = await prisma().device.findUnique({ where: { mac }, include: deviceInclude });
  if (!device) throw deviceNotFound();
  const apps = await pairedAppsByMac([mac]);
  return publicDevice(device, deviceScope(household), new Date(), household.presenceCheckedAt, household.familyfiMac, apps.get(mac));
}

export async function forgetDevice(mac: string) {
  const removed = await prisma().device.deleteMany({ where: { mac } });
  if (removed.count === 0) throw deviceNotFound();
  return { change: await enqueueChange("device", mac) };
}

/** The longest name FamilyFi keeps for a device. */
export const DEVICE_NAME_MAX = 64;

/**
 * Names a device in FamilyFi, or with an empty or null name goes back to the one UniFi reports. It
 * stays in FamilyFi: nothing reaches UniFi, so no reconciliation is queued.
 */
export async function renameDevice(mac: string, name: string | null) {
  const existing = await prisma().device.findUnique({ where: { mac } });
  if (!existing) throw deviceNotFound();
  const trimmed = name?.trim() || null;
  const device = await prisma().device.update({ where: { mac }, data: { name: trimmed }, include: deviceInclude });
  return { device: await presentDevice(device) };
}

/**
 * Assigns a device to a group, or with null puts it back in quarantine. A device running a person's
 * paired app leaves that person's group only with `override`. A move that ends the device's own block
 * is no parent's yes: a child's ask waiting on it is judged again, never answered (`unblockAskAfterMove`).
 */
export async function assignDevice(mac: string, groupId: string | null, options: { override?: boolean } = {}) {
  for (;;) {
    const existing = await prisma().device.findUnique({ where: { mac } });
    if (!existing) throw deviceNotFound();
    refuseGroupForFamilyfi(mac, await familyfiMac(), groupId);
    await refuseMoveFromOwner(mac, existing.groupId, groupId, options.override ?? false);
    if (groupId) {
      const group = await prisma().group.findUnique({ where: { id: groupId } });
      if (!group) throw new ApiError(404, "not_found", say("errors.groupNotFound"));
    }
    const groupIds = [existing.groupId, groupId].filter((id) => id !== null);
    const device = await withTransaction(async () => {
      // Groups, then device, the order a device's own verbs lock them in. An ask being filed holds its
      // group FOR UPDATE, so it waits for this, or this for it.
      await prisma().$queryRaw`SELECT "id" FROM "Group" WHERE "id" = ANY(${groupIds}::text[]) ORDER BY "id" FOR KEY SHARE`; // not shown: a database query
      const [locked] = await prisma().$queryRaw<{ groupId: string | null }[]>`SELECT "groupId" FROM "Device" WHERE "id" = ${existing.id} FOR UPDATE`; // not shown: a database query
      if (!locked) throw deviceNotFound();
      // Moved while this waited: the group it is in now is not held, so start again.
      if (locked.groupId !== existing.groupId) return null;
      // A block or exception of its own ends when it leaves the group.
      if (locked.groupId !== groupId) {
        const blocked = await hasOwnBlock(existing.id);
        await clearDeviceOverrides({ deviceIds: [existing.id] });
        if (blocked && locked.groupId) await unblockAskAfterMove(mac, locked.groupId);
      }
      return prisma().device.update({
        where: { mac },
        data: { groupId, assignment: groupId ? AssignmentState.assigned : AssignmentState.quarantined },
        include: deviceInclude,
      });
    });
    if (!device) continue;
    const change = await enqueueChange("assignment", mac);
    return { device: await presentDevice(device), change };
  }
}
