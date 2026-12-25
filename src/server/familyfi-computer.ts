import { isIP } from "node:net";
import { AssignmentState, FamilyfiMacSource, type Household } from "@prisma/client";
import { prisma, withTransaction } from "./db";
import { clearDeviceOverrides } from "./device-overrides";
import { currentHouseholdId } from "./household-context";
import { ApiError } from "./http";
import { normalizeMac } from "./mac";
import { lockHousehold } from "./rules";
import type { FirewallPolicy } from "./unifi/types";

/**
 * The computer FamilyFi runs on. Its own sync, remote access, alerts and updates go through it, so
 * no quarantine or rule policy names it and no group holds it: blocking it would cut FamilyFi off.
 * A rule on a whole network still covers it, which Checkup says.
 *
 * FamilyFi knows it in one of three ways, the first that applies:
 * - an administrator chose it, or said it isn't a device FamilyFi sees (`chosen`, kept for good);
 * - the install recorded its MAC address in `FAMILYFI_HOST_MAC` (`install`);
 * - a device on the network has the address FamilyFi is opened at, the home network address or the
 *   one a browser used, when that is an IP address (`address`). Kept once found.
 *
 * Found by FamilyFi (not chosen), it leaves the group it was in, and Devices says so once.
 */

/** `FAMILYFI_HOST_MAC`, or null when it is unset or not a MAC address. */
export function installedHostMac(source: Record<string, string | undefined> = process.env): string | null {
  const raw = source.FAMILYFI_HOST_MAC?.trim();
  if (!raw) return null;
  try {
    return normalizeMac(raw);
  } catch {
    return null;
  }
}

/** The household's FamilyFi computer as household settings serve it; left out until FamilyFi knows anything. */
export function publicFamilyfiComputer(household: Pick<Household, "familyfiMac" | "familyfiMacSource" | "familyfiMovedFrom" | "familyfiNotice">) {
  if (!household.familyfiMacSource) return undefined;
  return {
    mac: household.familyfiMac,
    source: household.familyfiMacSource,
    ...(household.familyfiNotice ? { notice: household.familyfiMovedFrom ? { movedFromGroup: household.familyfiMovedFrom } : {} } : {}),
  };
}

/** The address in an origin or host, when it is an IP address; brackets come off an IPv6 one. */
function ipOf(host: string | null | undefined): string | null {
  if (!host) return null;
  let name = host;
  try {
    name = new URL(host.includes("://") ? host : `http://${host}`).hostname;
  } catch {
    return null;
  }
  name = name.replace(/^\[|\]$/g, "");
  return isIP(name) ? name : null;
}

/**
 * Records `mac` as the FamilyFi computer and takes it out of its group. Returns whether anything
 * changed, so a caller outside a sync pass knows to enqueue one.
 */
async function adopt(mac: string, source: FamilyfiMacSource): Promise<boolean> {
  return withTransaction(async () => {
    const tx = prisma();
    // Household, then device, the order a device's own verbs lock them in. A choice saved meanwhile
    // waits for this one and then replaces it.
    await lockHousehold(tx);
    // Found, never chosen: only while no administrator has chosen. A choice saved first stops it here.
    if (source !== FamilyfiMacSource.chosen) {
      const open = await tx.household.updateMany({
        where: { id: currentHouseholdId(), OR: [{ familyfiMacSource: null }, { familyfiMacSource: { not: FamilyfiMacSource.chosen } }] },
        data: { familyfiMacSource: source },
      });
      if (open.count === 0) return false;
    }
    const device = await tx.device.findUnique({ where: { mac }, select: { id: true, groupId: true } });
    const before = await tx.household.findUniqueOrThrow({ where: { id: currentHouseholdId() }, select: { familyfiMac: true, familyfiNotice: true, familyfiMovedFrom: true } });
    // The same computer, now known another way, was already announced: say nothing new.
    const known = before.familyfiMac === mac && !device?.groupId;
    const group = device?.groupId ? await tx.group.findUnique({ where: { id: device.groupId }, select: { name: true } }) : null;
    if (device?.groupId) {
      await tx.device.update({ where: { mac }, data: { groupId: null, assignment: AssignmentState.quarantined } });
      // After the write that locks the device, so a row written for it meanwhile goes too.
      await clearDeviceOverrides({ deviceIds: [device.id] });
    }
    await tx.household.update({
      where: { id: currentHouseholdId() },
      data: {
        familyfiMac: mac,
        familyfiMacSource: source,
        familyfiMovedFrom: known ? before.familyfiMovedFrom : (group?.name ?? null),
        // An administrator who chose it needs no notice.
        familyfiNotice: known ? before.familyfiNotice : source !== FamilyfiMacSource.chosen,
      },
    });
    return true;
  });
}

/**
 * Finds the FamilyFi computer when it isn't known yet, from the install's record or an address.
 * `address` is the host a browser opened FamilyFi at. Returns whether anything changed.
 */
export async function findFamilyfiComputer(input: { address?: string | null } = {}): Promise<boolean> {
  const household = await prisma().household.findUniqueOrThrow({
    where: { id: currentHouseholdId() },
    select: { familyfiMac: true, familyfiMacSource: true, homeUrl: true },
  });
  if (household.familyfiMacSource === FamilyfiMacSource.chosen) return false;
  const installed = installedHostMac();
  if (installed) {
    if (household.familyfiMac === installed && household.familyfiMacSource === FamilyfiMacSource.install) return false;
    return adopt(installed, FamilyfiMacSource.install);
  }
  if (household.familyfiMac) return false;
  for (const ip of [ipOf(household.homeUrl), ipOf(input.address)]) {
    if (!ip) continue;
    const devices = await prisma().device.findMany({ where: { ip }, select: { mac: true } });
    // Two devices claiming one address (one went offline and the other took it): not sure which.
    if (devices.length === 1) return adopt(devices[0]!.mac, FamilyfiMacSource.address);
  }
  return false;
}

/** An administrator's choice: `mac` runs FamilyFi, or null when it isn't a device FamilyFi sees. */
export async function chooseFamilyfiComputer(mac: string | null): Promise<void> {
  if (mac === null) {
    await prisma().household.update({
      where: { id: currentHouseholdId() },
      data: { familyfiMac: null, familyfiMacSource: FamilyfiMacSource.chosen, familyfiMovedFrom: null, familyfiNotice: false },
    });
    return;
  }
  let normalized: string;
  try {
    normalized = normalizeMac(mac);
  } catch {
    throw new ApiError(400, "invalid_mac", "MAC address must contain 12 hex digits.");
  }
  const device = await prisma().device.findUnique({ where: { mac: normalized }, select: { mac: true } });
  if (!device) throw new ApiError(404, "not_found", "Device not found.");
  await adopt(normalized, FamilyfiMacSource.chosen);
}

/** Devices' notice was read. */
export async function dismissFamilyfiNotice(): Promise<void> {
  await prisma().household.update({ where: { id: currentHouseholdId() }, data: { familyfiNotice: false } });
}

/**
 * Whether a FamilyFi policy on the gateway names the computer FamilyFi runs on. Sync keeps a policy
 * it can't replan as it is; one that names this computer goes instead, so it never blocks it.
 */
export function policyNamesMac(policy: Pick<FirewallPolicy, "source"> | undefined, mac: string | null): boolean {
  if (!policy || !mac) return false;
  const macs = policy.source?.trafficFilter?.type === "MAC_ADDRESS" ? (policy.source.trafficFilter.macAddressFilter?.macAddresses ?? []) : [];
  return macs.some((item) => item.toLowerCase() === mac.toLowerCase());
}

/** The FamilyFi computer's MAC address, or null. */
export async function familyfiMac(): Promise<string | null> {
  const household = await prisma().household.findUnique({ where: { id: currentHouseholdId() }, select: { familyfiMac: true } });
  return household?.familyfiMac ?? null;
}

/** Refuses to put the FamilyFi computer in a group. */
export function refuseGroupForFamilyfi(mac: string, familyfi: string | null, groupId: string | null): void {
  if (groupId) refuseBlockOfFamilyfi(mac, familyfi);
}

/** Refuses to block or unblock the FamilyFi computer on its own. */
export function refuseBlockOfFamilyfi(mac: string, familyfi: string | null): void {
  if (familyfi === mac) throw new ApiError(409, "familyfi_computer", "This computer runs FamilyFi, so it stays out of groups and is never blocked.");
}
