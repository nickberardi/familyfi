import { BlockList, isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";
import { AssignmentState, NetworkMacSource, type PairedDevice } from "@prisma/client";
import { say } from "@/i18n/message";
import { HOME_HEADER, TUNNEL_HEADER } from "@/lib/constants";
import { NETWORK_LINKED_CLIENTS, isNetworkLinked } from "@/lib/paired-app";
import { enqueueChange } from "./changes";
import { prisma } from "./db";
import { familyfiMac } from "./familyfi-computer";
import { runsAsHomeAssistantApp } from "./home-assistant-app";
import { ApiError, clientIp } from "./http";
import { normalizeMac } from "./mac";

/**
 * Which device on the network a paired app runs on: the FamilyFi app, either Watch, FamilyFi Me on
 * a child's phone or a TV, and Home Assistant. Agents and the app's controls are left out: an agent runs on
 * a computer no person owns, and the controls run on the app's own phone.
 *
 * FamilyFi learns it when the app calls from the home network, by the address it called from, at
 * pairing and then every quarter of an hour it is heard from: straight to FamilyFi, or at the home
 * port, whose gateway passes on the address that connected (`HOME_HEADER`). Through a tunnel the
 * address is the internet's, which no device on the network has. Home Assistant calling FamilyFi
 * inside the Home Assistant app comes from that app's internal network instead, and runs on the
 * computer FamilyFi runs on; so does a Home Assistant that calls from that computer itself, or from a
 * container network on it (Docker's), whose address no device on the household's network has
 * (`fromFamilyfiComputer`). An administrator can choose the
 * device instead (`chosen`), which FamilyFi never replaces, or say a device isn't this one.
 *
 * A device seen for a person's app (FamilyFi Me and its Watch, or the app of an administrator whose
 * account is a family member), or for a TV's (its Things group), that is in no group goes into that group; one already in
 * another group stays there, and Checkup says so. While it is in its person's group, moving it out
 * needs an administrator's override (`paired_device_locked`).
 */

type Linkable = Pick<PairedDevice, "id" | "clientType" | "networkMac" | "networkMacSource" | "notThisMac" | "groupId" | "accountId" | "revokedAt">;

/**
 * The address a device called from on the home network, or null when it came through a tunnel.
 * `direct` when it connected to FamilyFi itself, with no proxy forwarding for it: FamilyFi's own
 * server is then the only hop on `X-Forwarded-For` (`scripts/runtime/forwarded-for.mjs`). A call
 * at the home port has two, its gateway's and FamilyFi's, so it is never direct.
 */
export type HomeAddress = { ip: string; direct: boolean };

export function homeNetworkAddress(request: Request): HomeAddress | null {
  if (request.headers.get(TUNNEL_HEADER) === "tunnel" && request.headers.get(HOME_HEADER) !== "1") return null;
  const ip = clientIp(request);
  if (ip === "unknown") return null;
  const hops = (request.headers.get("x-forwarded-for") ?? "").split(",").filter((hop) => hop.trim());
  return { ip, direct: hops.length === 1 };
}

/** The group a paired app belongs to: FamilyFi Me's or a TV's, or its administrator's when their account is a family member. */
async function ownerGroupId(device: Pick<Linkable, "clientType" | "groupId" | "accountId">): Promise<string | null> {
  if (device.clientType === "me" || device.clientType === "me-watch" || device.clientType === "me-tv") return device.groupId;
  if ((device.clientType === "app" || device.clientType === "app-watch") && device.accountId) {
    const account = await prisma().account.findUnique({ where: { id: device.accountId }, select: { group: { select: { id: true, kind: true } } } });
    return account?.group?.kind === "family" ? account.group.id : null;
  }
  return null;
}

/**
 * Puts a device just seen for a person's app in that person's group, when it is in no group. Never
 * the computer FamilyFi runs on, and never a device already in a group.
 */
async function adoptIntoOwnerGroup(mac: string, device: Linkable): Promise<void> {
  const groupId = await ownerGroupId(device);
  if (!groupId || (await familyfiMac()) === mac) return;
  const moved = await prisma().device.updateMany({ where: { mac, groupId: null }, data: { groupId, assignment: AssignmentState.assigned } });
  if (moved.count) await enqueueChange("assignment", mac);
}

let readInterfaces: typeof networkInterfaces = networkInterfaces;

/** Stands in for this computer's network interfaces. For tests. */
export function setNetworkInterfacesForTests(read: typeof networkInterfaces | null): void {
  readInterfaces = read ?? networkInterfaces;
}

/**
 * Whether an address no device on the household's network has, that connected to FamilyFi directly,
 * is the computer FamilyFi runs on: its loopback, or an address on one of its own networks that isn't
 * the household's (a container network, such as Docker's bridge, that a program beside FamilyFi calls
 * from). A network is the household's when any device FamilyFi sees has an address on it. A proxy
 * forwarding for another computer is never direct, so it is never taken for this one.
 */
async function fromFamilyfiComputer(address: string): Promise<boolean> {
  const loopback = new BlockList();
  loopback.addSubnet("127.0.0.0", 8, "ipv4");
  loopback.addAddress("::1", "ipv6");
  if (loopback.check(address, isIPv4(address) ? "ipv4" : "ipv6")) return true;
  if (!isIPv4(address)) return false;
  const own = Object.values(readInterfaces())
    .flat()
    .filter((entry) => entry && !entry.internal && entry.family === "IPv4" && entry.cidr); // not shown: a code or name to match
  // Only the networks of FamilyFi's that hold the address.
  const containing = new BlockList();
  for (const entry of own) {
    const prefix = Number(entry!.cidr!.split("/")[1]);
    const network = new BlockList();
    network.addSubnet(entry!.address, prefix, "ipv4");
    if (network.check(address, "ipv4")) containing.addSubnet(entry!.address, prefix, "ipv4");
  }
  if (!containing.rules.length) return false;
  // The household's network (FamilyFi on the host's network, or on macvlan): a device FamilyFi sees is on it.
  const known = await prisma().device.findMany({ where: { ip: { not: null } }, select: { ip: true } });
  return !known.some((device) => isIPv4(device.ip!) && containing.check(device.ip!, "ipv4"));
}

/**
 * Notes the device a paired app called from, when it called from the home network. Returns the MAC
 * address it is linked to now. Never throws: a sign-in or claim doesn't fail over this.
 */
export async function noteNetworkAddress(device: Linkable, home: HomeAddress | null): Promise<string | null> {
  try {
    const address = home?.ip;
    if (!address || device.revokedAt || !isNetworkLinked(device.clientType) || device.networkMacSource === NetworkMacSource.chosen) return device.networkMac;
    const matches = await prisma().device.findMany({ where: { ip: address }, select: { mac: true, presenceOnline: true } });
    // An offline device can keep an old address: one online now wins, and one known offline never does. Two still holding it: not sure which.
    const online = matches.filter((match) => match.presenceOnline);
    const seen = online.length === 1 ? online[0]!.mac : matches.length === 1 && matches[0]!.presenceOnline !== false ? matches[0]!.mac : null;
    // Inside the Home Assistant app, Home Assistant calls from the app's own internal network, which no
    // device on the household's network has: it runs on the computer FamilyFi runs on.
    const mac = seen ?? (!matches.length && device.clientType === "home-assistant" && (runsAsHomeAssistantApp() || (home!.direct && (await fromFamilyfiComputer(address)))) ? await familyfiMac() : null);
    if (!mac || mac === device.notThisMac) return device.networkMac;
    // Already linked: nothing new, and an administrator who moved it out of the person's group keeps that.
    if (mac === device.networkMac) return mac;
    // A Watch near its phone calls through the phone, from the phone's address: that device is the phone's.
    if (WATCHES.has(device.clientType) && (await heldByPhone(mac, device.id))) return device.networkMac;
    // Only while nobody has chosen meanwhile.
    const changed = await prisma().pairedDevice.updateMany({
      where: { id: device.id, OR: [{ networkMacSource: null }, { networkMacSource: NetworkMacSource.seen }] },
      data: { networkMac: mac, networkMacSource: NetworkMacSource.seen },
    });
    if (!changed.count) return device.networkMac;
    // A Watch that was matched to this phone before the phone was: the device is the phone's.
    if (!WATCHES.has(device.clientType)) {
      await prisma().pairedDevice.updateMany({ where: { networkMac: mac, networkMacSource: NetworkMacSource.seen, clientType: { in: [...WATCHES] } }, data: { networkMac: null, networkMacSource: null } });
    }
    await adoptIntoOwnerGroup(mac, device);
    return mac;
  } catch (error) {
    console.warn("Could not note a paired device's network address:", error);
    return device.networkMac;
  }
}

const WATCHES = new Set(["app-watch", "me-watch"]);

/** Whether a live paired app other than a Watch already runs on this device. */
async function heldByPhone(mac: string, exceptId: string): Promise<boolean> {
  const holder = await prisma().pairedDevice.findFirst({
    where: { id: { not: exceptId }, networkMac: mac, revokedAt: null, clientType: { in: NETWORK_LINKED_CLIENTS.filter((type) => !WATCHES.has(type)) } },
    select: { id: true },
  });
  return Boolean(holder);
}

/** Notes the device a just-paired app claimed its code from. Never throws: the code is already spent. */
export async function noteClaimAddress(id: string, address: HomeAddress | null): Promise<void> {
  if (!address) return;
  try {
    const device = await prisma().pairedDevice.findUnique({ where: { id } });
    if (device) await noteNetworkAddress(device, address);
  } catch (error) {
    console.warn("Could not note a paired device's network address:", error);
  }
}

/**
 * An administrator's choice for a paired app: `networkMac` is the device it runs on (null: none
 * FamilyFi sees), or `notThisMac` is a device it isn't, which FamilyFi stops matching. Choosing a
 * device puts it in the person's group when it is in no group.
 */
export async function chooseNetworkDevice(id: string, input: { networkMac?: string | null; notThisMac?: string }): Promise<void> {
  const device = await prisma().pairedDevice.findUnique({ where: { id } });
  if (!device || device.revokedAt) throw new ApiError(404, "not_found", say("errors.pairedDeviceNotFound"));
  if (!isNetworkLinked(device.clientType)) {
    throw new ApiError(400, "invalid_request", say("errors.pairedDeviceNotOnNetwork", { types: NETWORK_LINKED_CLIENTS.join(", ") }));
  }
  const mac = (raw: string) => {
    try {
      return normalizeMac(raw);
    } catch {
      throw new ApiError(400, "invalid_mac", say("errors.macInvalid"));
    }
  };
  if (input.notThisMac !== undefined) {
    const not = mac(input.notThisMac);
    const unlinks = device.networkMac === not;
    await prisma().pairedDevice.update({
      where: { id },
      data: { notThisMac: not, ...(unlinks ? { networkMac: null, networkMacSource: null } : {}) },
    });
    return;
  }
  if (input.networkMac === undefined) return;
  if (input.networkMac === null) {
    await prisma().pairedDevice.update({ where: { id }, data: { networkMac: null, networkMacSource: NetworkMacSource.chosen } });
    return;
  }
  const chosen = mac(input.networkMac);
  if (!(await prisma().device.findUnique({ where: { mac: chosen }, select: { mac: true } }))) throw new ApiError(404, "not_found", say("errors.deviceNotFound"));
  const updated = await prisma().pairedDevice.update({
    where: { id },
    data: { networkMac: chosen, networkMacSource: NetworkMacSource.chosen, ...(device.notThisMac === chosen ? { notThisMac: null } : {}) },
  });
  await adoptIntoOwnerGroup(chosen, updated);
}

type Db = Parameters<Parameters<ReturnType<typeof prisma>["$transaction"]>[0]>[0];

/**
 * Before a household import: each device locked to its person, in that person's group because it
 * runs their paired app. Only these go back after the import, whatever the export says; a device an
 * administrator moved out, or one in another group, is left as the export has it.
 */
export async function lockedPairedDevices(db: Db): Promise<{ mac: string; groupId: string }[]> {
  const links = await pairedAppsByMac(undefined, db);
  const devices = await db.device.findMany({ where: { mac: { in: [...links.keys()] } }, select: { mac: true, groupId: true } });
  return devices.flatMap((device) => {
    const groupId = links.get(device.mac)?.groupId;
    return groupId && device.groupId === groupId ? [{ mac: device.mac, groupId }] : [];
  });
}

/** After a household import: puts back the devices `lockedPairedDevices` found, when their group is still there. Never the computer FamilyFi runs on. */
export async function restoreLockedPairedDevices(db: Db, locked: { mac: string; groupId: string }[], familyfiMac: string | null): Promise<void> {
  for (const { mac, groupId } of locked) {
    if (mac === familyfiMac || !(await db.group.findUnique({ where: { id: groupId }, select: { id: true } }))) continue;
    await db.device.updateMany({ where: { mac }, data: { groupId, assignment: AssignmentState.assigned } });
  }
}

/** The paired apps each network device runs, by MAC address: the live ones, newest first. */
export async function pairedAppsByMac(macs?: string[], db: Db = prisma() as unknown as Db) {
  const devices = await db.pairedDevice.findMany({
    where: { revokedAt: null, networkMac: macs ? { in: macs } : { not: null }, clientType: { in: [...NETWORK_LINKED_CLIENTS] } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      clientType: true,
      displayName: true,
      networkMac: true,
      groupId: true,
      accountId: true,
      account: { select: { displayName: true, username: true, group: { select: { id: true, kind: true, name: true } } } },
      group: { select: { id: true, name: true } },
    },
  });
  const byMac = new Map<string, PairedAppLink>();
  const personOf = (device: (typeof devices)[number]) =>
    device.clientType === "me" || device.clientType === "me-watch" || device.clientType === "me-tv"
      ? device.group
      : (device.clientType === "app" || device.clientType === "app-watch") && device.account?.group?.kind === "family"
        ? device.account.group
        : null;
  // A person's app names its device (and keeps its lock) before one for nobody, and a phone's app before
  // a Watch that was ever matched to it; otherwise the newest.
  const rank = (device: (typeof devices)[number]) => (personOf(device) ? 0 : 2) + (WATCHES.has(device.clientType) ? 1 : 0);
  const ordered = [...devices].sort((a, b) => rank(a) - rank(b));
  for (const device of ordered) {
    if (!device.networkMac || byMac.has(device.networkMac)) continue;
    const person = personOf(device);
    byMac.set(device.networkMac, {
      id: device.id,
      clientType: device.clientType,
      displayName: device.displayName,
      ...(person ? { groupId: person.id, person: person.name } : {}),
    });
  }
  return byMac;
}

export type PairedAppLink = { id: string; clientType: string; displayName: string; groupId?: string; person?: string };

/**
 * Refuses to move a device out of its person's group while it runs their paired app, unless an
 * administrator overrides it. Only from that group: a device elsewhere moves freely.
 */
export async function refuseMoveFromOwner(mac: string, currentGroupId: string | null, groupId: string | null, override: boolean): Promise<void> {
  if (override || !currentGroupId || currentGroupId === groupId) return;
  const link = (await pairedAppsByMac([mac])).get(mac);
  if (link?.groupId && link.groupId === currentGroupId) {
    throw new ApiError(
      409,
      "paired_device_locked",
      link.person ? say("errors.deviceRunsPersonsApp", { device: link.displayName, person: link.person }) : say("errors.deviceRunsPairedApp", { device: link.displayName }),
    );
  }
}
