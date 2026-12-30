/** The household's devices as the gateway sees them: found, online, offline or forgotten. */
import { isDeepStrictEqual } from "node:util";
import { AssignmentState } from "@prisma/client";
import { recordNewDevices } from "../alerts/producers";
import { prisma } from "../db";
import { familyfiMac, findFamilyfiComputer } from "../familyfi-computer";
import { currentHouseholdId } from "../household-context";
import { normalizeMac } from "../mac";
import { macRegistrants } from "../mac-vendor";
import { networkInScope } from "../unifi/scope";
import type { GatewayState } from "./gateway-state";
import type { Pass } from "./pass";

/** How long an unassigned device may go unseen before a pass forgets it. */
const UNASSIGNED_DEVICE_MS = 24 * 60 * 60 * 1000;

let registrantWarning = false;

/** The IEEE registrant for this pass, or the last recorded one when the registry cannot be read. */
function recordedManufacturer(mac: string, previous: string | null): string | null {
  try {
    return macRegistrants().forMac(mac);
  } catch (error) {
    if (!registrantWarning) console.warn("MAC registrant database unavailable:", error);
    registrantWarning = true;
    return previous;
  }
}

/** Records the devices this pass sees. Returns the MAC of the computer FamilyFi runs on, when it is known. */
export async function recordDevices({ household, now }: Pass, { clients, accessPoints, mappingByMac, scope }: GatewayState): Promise<string | null> {
  // One read for every listed client, and writes only for what changed: a pass over hundreds of
  // clients used to be two round trips and a full row rewrite for each.
  const observedMacs = new Set<string>();
  const listed = new Map<string, (typeof clients)[number]>();
  for (const clientRow of clients) {
    if (!clientRow.macAddress) continue;
    const mac = normalizeMac(clientRow.macAddress);
    observedMacs.add(mac);
    listed.set(mac, clientRow);
  }
  const known = new Map(
    (await prisma().device.findMany({ where: { mac: { in: [...listed.keys()] } } })).map((device) => [device.mac, device]),
  );
  const seenMacs: string[] = [];
  const discovered: { hostname: string | null }[] = [];
  for (const [mac, clientRow] of listed) {
    const mapped = mappingByMac.get(mac);
    const existing = known.get(mac);
    const seenOnManagedNetwork = networkInScope(scope, mapped?.networkId ?? null);
    if (!existing && !seenOnManagedNetwork) continue;
    const connectionType = ["WIRED", "WIRELESS", "VPN", "TELEPORT"].includes(clientRow.type) // not shown: a code or name to match
      ? clientRow.type.toLowerCase()
      : null;
    const connectedAt = clientRow.connectedAt && !Number.isNaN(Date.parse(clientRow.connectedAt))
      ? new Date(clientRow.connectedAt)
      : null;
    const accessPointName = connectionType === "wireless" && clientRow.uplinkDeviceId
      ? accessPoints === null
        ? existing?.accessPointName ?? null
        : accessPoints.get(clientRow.uplinkDeviceId) ?? null
      : null;
    const observed = {
      hostname: clientRow.name,
      ip: clientRow.ipAddress,
      networkId: mapped?.networkId ?? existing?.networkId ?? null,
      zoneId: mapped?.sourceZoneId ?? existing?.zoneId ?? null,
      connectedAt,
      connectionType,
      accessPointName,
      manufacturer: recordedManufacturer(mac, existing?.manufacturer ?? null),
    };
    // Upserted and updated by MAC, so a device deleted or imported since the read above
    // neither fails the pass nor is written twice.
    if (!existing) {
      await prisma().device.upsert({
        where: { mac },
        create: {
          mac,
          ...observed,
          assignment: AssignmentState.quarantined,
          lastSeenAt: now,
          presenceOnline: true,
          presenceCheckedAt: now,
        },
        update: { ...observed, lastSeenAt: now, presenceOnline: true, presenceCheckedAt: now },
      });
      discovered.push({ hostname: clientRow.name || null });
      continue;
    }
    seenMacs.push(mac);
    // A field the gateway left out (undefined) keeps what is stored, as Prisma reads it.
    const changed = Object.entries(observed).filter(
      ([field, value]) => value !== undefined && !isDeepStrictEqual(value, existing[field as keyof typeof observed]),
    );
    if (changed.length) await prisma().device.updateMany({ where: { mac }, data: Object.fromEntries(changed) });
  }
  // Only devices coming online now: one already online stays as it was, and the household's
  // presenceCheckedAt below says it was checked, so an idle pass writes no device.
  await prisma().device.updateMany({
    where: { mac: { in: seenMacs }, OR: [{ presenceOnline: false }, { presenceOnline: null }] },
    data: { presenceOnline: true, presenceCheckedAt: now },
  });
  // Only devices going offline now: one already offline stays as it was. One that was online was
  // last seen by the previous pass, the last one that found it online; one never seen online keeps
  // the last seen it has (none for a device never seen), so the forget below still counts from it.
  const offline = { presenceOnline: false, presenceCheckedAt: now, connectedAt: null, connectionType: null, accessPointName: null };
  await prisma().device.updateMany({
    where: { mac: { notIn: [...observedMacs] }, presenceOnline: true },
    data: { ...offline, lastSeenAt: household.presenceCheckedAt ?? now },
  });
  await prisma().device.updateMany({
    where: { mac: { notIn: [...observedMacs] }, presenceOnline: null },
    data: offline,
  });
  await prisma().household.update({ where: { id: currentHouseholdId() }, data: { presenceCheckedAt: now } });
  // Phones hear about new devices, except on the household's first pass, when every device is new.
  await recordNewDevices(discovered, { firstPass: !household.presenceCheckedAt, now });
  // The computer FamilyFi runs on, found now that this pass has seen the network's devices.
  await findFamilyfiComputer();
  const familyfiComputer = await familyfiMac();
  // An unassigned device unseen for a day is forgotten, so visitors and rotating private addresses
  // leave the list and the quarantine policy; one that comes back is discovered again. A device in
  // a group, or one named in FamilyFi, stays.
  const forgetBefore = new Date(now.getTime() - UNASSIGNED_DEVICE_MS);
  await prisma().device.deleteMany({
    where: {
      assignment: AssignmentState.quarantined,
      name: null,
      mac: { notIn: [...observedMacs, ...(familyfiComputer ? [familyfiComputer] : [])] },
      OR: [{ lastSeenAt: { lt: forgetBefore } }, { lastSeenAt: null, createdAt: { lt: forgetBefore } }],
    },
  });
  return familyfiComputer;
}
