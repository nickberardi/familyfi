import { Prisma } from "@prisma/client";
import { signsInForGroup } from "@/lib/client-type";
import { CLIENT_TYPES } from "@/lib/client-type";
import { isMeProtection, newlyRefused, parseMeRoutineReport, type MeProtection, type MeRoutineReport } from "@/lib/me-protection";
import { z } from "zod";
import { isAdministrator, removeDevice, revokeDevice } from "./connection";
import { refusedRoutines } from "@/lib/routine-status";
import { recordMeProtectionLost, recordMeRoutineRefused, routinePatternFor } from "./alerts/producers";
import { prisma } from "./db";
import { isFullApp, isValidScope } from "./device-scope";
import { ApiError } from "./http";
import { chooseNetworkDevice } from "./paired-network";
import { isNetworkLinked } from "@/lib/paired-app";

type Viewer = Parameters<typeof isAdministrator>[0];

/**
 * Which paired devices a caller may see and manage: an administrator sees them all; a paired device
 * sees itself and the devices it paired: a phone's Watches, and the phones and agents its invites paired. Anyone else sees none.
 */
function visibleDevices(session: Viewer): Prisma.PairedDeviceWhereInput | null {
  if (isAdministrator(session)) return {};
  if (session.deviceId) return { OR: [{ id: session.deviceId }, { parentDeviceId: session.deviceId }] };
  return null;
}

/** What a listed device carries, with the sessions still able to call or renew: a live bearer or refresh token. */
function deviceInclude(now = new Date()) {
  return {
    account: { select: { username: true, displayName: true } },
    group: { select: { id: true, name: true } },
    edgeTokens: { select: { endpointId: true, version: true } },
    pushRegistration: { select: { deviceId: true } },
    pairings: { include: { endpoint: true }, take: 1 },
    sessions: {
      where: { revokedAt: null, OR: [{ expiresAt: { gt: now } }, { refreshExpiresAt: { gt: now } }] },
      select: { id: true, username: true, expiresAt: true, refreshExpiresAt: true, createdAt: true },
    },
  } satisfies Prisma.PairedDeviceInclude;
}

type Listed = Prisma.PairedDeviceGetPayload<{ include: ReturnType<typeof deviceInclude> }>;

/** `administrator`: the viewer is an administrator, who alone reads what a child's phone reports of its routine. */
function publicPairedDevice(device: Listed, administrator: boolean) {
  const route = device.pairings[0]?.endpoint ?? null;
  return {
    id: device.id,
    displayName: device.displayName,
    clientType: device.clientType,
    scope: device.scope,
    actsAs: device.account ? { username: device.account.username, displayName: device.account.displayName } : null,
    // A child's phone (FamilyFi Me) and its Watch sign in for a person, their family group, instead of an account.
    ...(signsInForGroup(device.clientType) ? { person: device.group ? { id: device.group.id, name: device.group.name } : null } : {}),
    // What it last said of its Screen Time permission, once it has (an iPhone or iPad; Android never says).
    ...(device.clientType === "me" && isMeProtection(device.protection)
      ? { protection: device.protection, protectionAt: device.protectionAt?.toISOString() ?? null }
      : {}),
    // What it last said it applied of its Screen Time routine, and when FamilyFi last sent it a change: for parents, never for the phone itself.
    ...(device.clientType === "me" && administrator
      ? { routineReport: parseMeRoutineReport(device.routineReport), routineSentAt: device.routineSentAt?.toISOString() ?? null }
      : {}),
    parentDeviceId: device.parentDeviceId,
    enrolledAt: device.createdAt.toISOString(),
    lastSeenAt: device.lastSeenAt?.toISOString() ?? null,
    // The app version it last said it runs; null for an app before 2.0, an MCP server before 2.3.0, and an assistant FamilyFi claims for itself.
    appVersion: device.appVersion,
    // The device on the network it runs on, and how FamilyFi knows: only for apps FamilyFi ties to one.
    ...(isNetworkLinked(device.clientType) ? { networkMac: device.networkMac, networkMacSource: device.networkMacSource } : {}),
    revokedAt: device.revokedAt?.toISOString() ?? null,
    pairedVia: route ? { endpointId: route.id, url: route.url, transport: route.transport } : null,
    edgeTokens: device.edgeTokens,
    // Whether the app gets phone alerts; only the app itself registers, so other devices leave it out.
    ...(isFullApp(device) ? { alerts: Boolean(device.pushRegistration) } : {}),
    // A paired device's sign-in ends when its refresh token does, not its one-hour bearer.
    sessions: device.sessions.map((session) => ({
      id: session.id,
      username: session.username,
      expiresAt: (session.refreshExpiresAt ?? session.expiresAt).toISOString(),
      createdAt: session.createdAt.toISOString(),
    })),
  };
}

const Filter = z.object({
  clientType: z.array(z.enum(CLIENT_TYPES)),
  status: z.enum(["active", "revoked"]).optional(),
});

function deviceNotFound() {
  return new ApiError(404, "not_found", "Paired device not found.");
}

function requireVisible(session: Viewer) {
  const visible = visibleDevices(session);
  if (!visible) throw new ApiError(403, "administrator_required", "A FamilyFi administrator or a paired device is required.");
  return visible;
}

/** Paired devices the caller may see, narrowed by the query's `clientType` (repeatable) and `status`, as sent. */
export async function listPairedDevices(session: Viewer, query: { clientType: string[]; status?: string }) {
  const visible = requireVisible(session);
  const filter = Filter.safeParse(query);
  if (!filter.success) throw new ApiError(400, "invalid_request", "clientType must be app, app-watch, app-controls, me, me-watch, agent or home-assistant, and status active or revoked.");
  const { status } = filter.data;
  const clientTypes = filter.data.clientType;
  const devices = await prisma().pairedDevice.findMany({
    where: {
      AND: [
        visible,
        clientTypes.length ? { clientType: { in: clientTypes } } : {},
        status === "active" ? { revokedAt: null } : status === "revoked" ? { revokedAt: { not: null } } : {},
      ],
    },
    orderBy: { lastSeenAt: "desc" },
    include: deviceInclude(),
  });
  const administrator = isAdministrator(session);
  return devices.map((device) => publicPairedDevice(device, administrator));
}

export async function getPairedDevice(session: Viewer, id: string) {
  const visible = requireVisible(session);
  const device = await prisma().pairedDevice.findFirst({ where: { AND: [visible, { id }] }, include: deviceInclude() });
  if (!device) throw deviceNotFound();
  return publicPairedDevice(device, isAdministrator(session));
}

/**
 * Rename a paired device, choose the device on the network it runs on, or change an agent's scope among `agent:full`, `agent:rulesOnly` and `agent:readOnly`. No
 * other client type changes scope: each holds only its own from the moment it joins.
 */
export async function updatePairedDevice(session: Viewer, id: string, input: { displayName?: string; scope?: string; networkMac?: string | null; notThisMac?: string }) {
  if (!isAdministrator(session)) throw new ApiError(403, "administrator_required", "A FamilyFi administrator is required.");
  const device = await prisma().pairedDevice.findUnique({ where: { id } });
  if (!device) throw deviceNotFound();
  const scope = input.scope && input.scope !== device.scope ? (device.clientType === "agent" && isValidScope("agent", input.scope) ? input.scope : null) : undefined;
  if (scope === null) throw new ApiError(400, "invalid_scope", `A device of client type ${device.clientType} cannot hold the ${input.scope} scope.`);
  if (input.networkMac !== undefined || input.notThisMac !== undefined) await chooseNetworkDevice(id, input);
  await prisma().pairedDevice.update({ where: { id }, data: { displayName: input.displayName, ...(scope ? { scope } : {}) } });
  const updated = await prisma().pairedDevice.findUniqueOrThrow({ where: { id }, include: deviceInclude() });
  return publicPairedDevice(updated, isAdministrator(session));
}

/**
 * A child's phone (FamilyFi Me) tells its own Screen Time permission. Only that phone, and only
 * this: an administrator or any other device gets 403 `own_device_required`, and a phone that sends
 * a name or scope with it gets 403 `administrator_required`. A permission that was on and no longer
 * is tells the parents' phones (`me.protection`).
 */
export async function setMeProtection(session: Viewer, id: string, protection: MeProtection, rest: { displayName?: string; scope?: string }) {
  if (!session.deviceId || session.deviceId !== id) throw new ApiError(403, "own_device_required", "Only FamilyFi Me on this phone can tell its Screen Time permission.");
  if (rest.displayName !== undefined || rest.scope !== undefined) throw new ApiError(403, "administrator_required", "A FamilyFi administrator is required.");
  const device = await prisma().pairedDevice.findUnique({ where: { id }, include: { group: { select: { id: true, name: true } } } });
  if (!device || device.clientType !== "me" || device.revokedAt) throw new ApiError(403, "own_device_required", "Only FamilyFi Me on this phone can tell its Screen Time permission.");
  const now = new Date();
  if (device.protection !== protection) {
    // Only from what it read, so two reports at once change it, and tell parents, once.
    const changed = await prisma().pairedDevice.updateMany({ where: { id, protection: device.protection }, data: { protection, protectionAt: now } });
    if (changed.count && device.protection === "on") await recordMeProtectionLost({ phone: device.displayName, group: device.group }, now);
  }
  const updated = await prisma().pairedDevice.findUniqueOrThrow({ where: { id }, include: deviceInclude() });
  return publicPairedDevice(updated, isAdministrator(session));
}

/**
 * A child's phone (FamilyFi Me) tells what it applied of its Screen Time routine. Only that phone:
 * the same refusals as `setMeProtection`. Stored as sent; FamilyFi compares `appliedAt` with
 * `routineSentAt` to see whether the phone has caught up. `null`: the phone no longer follows this
 * house's routine (it moved its main house), and its report and what was last sent it are cleared,
 * so its card says nothing. The phone drops `routine.changed` from its sign-up here first; one still
 * signed up for it is sent the routine again at the next sweep.
 */
export async function setMeRoutineReport(session: Viewer, id: string, report: MeRoutineReport | null, rest: { displayName?: string; scope?: string } = {}) {
  if (!session.deviceId || session.deviceId !== id) throw new ApiError(403, "own_device_required", "Only FamilyFi Me on this phone can tell what its Screen Time routine applied.");
  if (rest.displayName !== undefined || rest.scope !== undefined) throw new ApiError(403, "administrator_required", "A FamilyFi administrator is required.");
  const device = await prisma().pairedDevice.findUnique({
    where: { id },
    select: { clientType: true, revokedAt: true, displayName: true, routineReport: true, group: { select: { id: true, name: true } } },
  });
  if (!device || device.clientType !== "me" || device.revokedAt) throw new ApiError(403, "own_device_required", "Only FamilyFi Me on this phone can tell what its Screen Time routine applied.");
  await prisma().pairedDevice.update({
    where: { id },
    data: report ? { routineReport: report } : { routineReport: Prisma.DbNull, routineSent: Prisma.DbNull, routineSentAt: null },
  });
  // A rule Screen Time refused since the last report tells parents (`me.routine`), once a refusal,
  // naming the first of them the child's Screen Time card lists. Refusals of rules deleted since,
  // which the card doesn't list, tell no one.
  if (report) {
    const newly = newlyRefused(parseMeRoutineReport(device.routineReport), report);
    const refused = newly.length && device.group ? await cardRefusals(device.group.id, newly) : { ruleIds: newly };
    if (refused.ruleIds.length) await recordMeRoutineRefused({ id, phone: device.displayName, group: device.group }, { appliedAt: report.appliedAt, ...refused });
  }
  const updated = await prisma().pairedDevice.findUniqueOrThrow({ where: { id }, include: deviceInclude() });
  return publicPairedDevice(updated, isAdministrator(session));
}

/**
 * Of the refused `ruleIds`, those the child's Screen Time card lists (`refusedRoutines`: rules the
 * household still has), and the name of the first in the card's order. When FamilyFi can't read the
 * child's routine it keeps every id and names none, and the alert then names no rule.
 */
async function cardRefusals(groupId: string, ruleIds: string[]): Promise<{ ruleIds: string[]; ruleName?: string }> {
  try {
    const pattern = await routinePatternFor(groupId, new Date());
    if (!pattern) return { ruleIds };
    const listed = refusedRoutines(ruleIds, pattern);
    return { ruleIds: [...new Set(listed.map((routine) => routine.ruleId))], ruleName: listed[0]?.name };
  } catch (error) {
    console.warn("Could not read the rules Screen Time refused:", error instanceof Error ? error.message : error);
    return { ruleIds };
  }
}

/**
 * Revoke a paired device: an administrator, the device itself, or the phone that vouched for it.
 * Revoking a device revokes everything paired from it: a phone's Watches, and the phones and agents its invites paired, in turn.
 * `remove` (administrator only) deletes the record.
 */
export async function revokePairedDevice(session: Viewer, id: string, remove: boolean) {
  const administrator = isAdministrator(session);
  const device = await prisma().pairedDevice.findUnique({ where: { id }, select: { parentDeviceId: true } });
  const own = Boolean(session.deviceId) && session.deviceId === id;
  const parent = Boolean(session.deviceId) && device?.parentDeviceId === session.deviceId;
  if (!administrator && !own && !parent) throw new ApiError(403, "administrator_required", "An administrator, this paired device or its phone is required.");
  if (remove) {
    if (!administrator) throw new ApiError(403, "administrator_required", "Only an administrator can remove a device record.");
    if (!(await prisma().$transaction((db) => removeDevice(id, db as never)))) throw deviceNotFound();
    return;
  }
  const revoked = await prisma().$transaction((db) => revokeDevice(id, db as never));
  if (!revoked) throw deviceNotFound();
}
