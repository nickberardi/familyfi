import { AssignmentState } from "@prisma/client";
import { say } from "@/i18n/message";
import { enqueueChange } from "./changes";
import { prisma } from "./db";
import { loadHousehold } from "./household";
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
  };
}

function deviceNotFound() {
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

async function present(device: Parameters<typeof publicDevice>[0]) {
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
  const device = await prisma().device.findUnique({ where: { mac } });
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
  const device = await prisma().device.update({ where: { mac }, data: { name: trimmed } });
  return { device: await present(device) };
}

/**
 * Assigns a device to a group, or with null puts it back in quarantine. A device running a person's
 * paired app leaves that person's group only with `override`.
 */
export async function assignDevice(mac: string, groupId: string | null, options: { override?: boolean } = {}) {
  const existing = await prisma().device.findUnique({ where: { mac } });
  if (!existing) throw deviceNotFound();
  refuseGroupForFamilyfi(mac, await familyfiMac(), groupId);
  await refuseMoveFromOwner(mac, existing.groupId, groupId, options.override ?? false);
  if (groupId) {
    const group = await prisma().group.findUnique({ where: { id: groupId } });
    if (!group) throw new ApiError(404, "not_found", say("errors.groupNotFound"));
  }
  const device = await prisma().device.update({
    where: { mac },
    data: { groupId, assignment: groupId ? AssignmentState.assigned : AssignmentState.quarantined },
  });
  const change = await enqueueChange("assignment", mac);
  return { device: await present(device), change };
}
