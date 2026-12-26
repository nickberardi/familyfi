/**
 * The Devices list every client shows: its filters, what a search matches, the groups a device can
 * be put in, and the list's copy.
 */
import { byDeviceName, byNewestDevice, deviceName, knownDeviceName } from "./device-assign";
import { effectivePresence } from "./device-presence";
import { deviceKind, type DeviceKind } from "./display";
import { pairedAppMark } from "./paired-app";
import type { Device, Group } from "./types";

export const DEVICE_FILTERS = [
  { id: "all", label: "Everything" },
  { id: "assigned", label: "Assigned" },
  { id: "loose", label: "Unassigned" },
] as const;

export type DeviceFilterId = (typeof DEVICE_FILTERS)[number]["id"];

/** The group a device is assigned to, or null when it is Unassigned. */
export function deviceOwner(device: Pick<Device, "groupId">, groups: Group[]): Group | null {
  return groups.find((group) => group.id === device.groupId) ?? null;
}

/** Whether a device matches a search: its name in FamilyFi or UniFi, MAC, IP, the paired app it runs or, given its group's name, that. */
export function matchesDeviceSearch(device: Pick<Device, "hostname" | "name" | "mac" | "ip" | "pairedApp">, query: string, groupName?: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const app = device.pairedApp ? pairedAppMark(device.pairedApp) : "";
  return [device.name ?? "", device.hostname ?? "", device.mac, device.ip ?? "", app, groupName ?? ""].join(" ").toLowerCase().includes(q);
}

/**
 * The devices a filter and a search show: a search matches the name, MAC, IP or group. Unassigned
 * lists the newest first, so a device that just joined is at the top; the others list by name.
 */
export function filterDevices(devices: Device[], groups: Group[], filter: DeviceFilterId, query: string): Device[] {
  const q = query.trim().toLowerCase();
  return devices
    .filter((device) => {
      if (filter === "assigned") return device.assignment === "assigned";
      if (filter === "loose") return device.assignment === "quarantined" && !device.runsFamilyFi;
      return true;
    })
    .filter((device) => !q || matchesDeviceSearch(device, q, deviceOwner(device, groups)?.name ?? "unassigned"))
    // The computer FamilyFi runs on leads, so its mark is the first thing on the list.
    .sort((a, b) => Number(Boolean(b.runsFamilyFi)) - Number(Boolean(a.runsFamilyFi)) || (filter === "loose" ? byNewestDevice(a, b) : byDeviceName(a, b)));
}

/** Kinds that never run FamilyFi, left out of the computers offered for it. */
const NOT_A_COMPUTER: ReadonlySet<DeviceKind> = new Set(["tv", "phone", "tablet", "watch", "speaker", "printer", "console", "network"]);

/**
 * The computers offered as the one FamilyFi runs on: the one chosen now, then each device online now
 * that isn't a phone, TV, speaker or the like, by name.
 */
export function familyfiCandidates(devices: Device[], now: Date): Device[] {
  const online = devices.filter((device) => {
    const presence = effectivePresence(device, now);
    return (presence === "online" || presence === "stale_online") && !NOT_A_COMPUTER.has(deviceKind(knownDeviceName(device)));
  });
  const current = devices.find((device) => device.runsFamilyFi);
  return [...(current ? [current] : []), ...online.filter((device) => device !== current).sort(byDeviceName)];
}

/** The Unassigned filter's count: every quarantined device but the computer FamilyFi runs on, which belongs to FamilyFi. */
export function unassignedCount(devices: Pick<Device, "assignment" | "runsFamilyFi">[]): number {
  return devices.filter((device) => device.assignment === "quarantined" && !device.runsFamilyFi).length;
}

/** The Devices navigation badge: quarantined devices on a managed network, the ones FamilyFi holds back. */
export function unassignedBadgeCount(devices: Pick<Device, "assignment" | "inScope" | "runsFamilyFi">[]): number {
  return devices.filter((device) => device.assignment === "quarantined" && device.inScope && !device.runsFamilyFi).length;
}

/**
 * What turning quarantine on asks first, while devices aren't in a group: they go offline as soon
 * as it is on. Declining shows them on Unassigned, to assign first. Null when none would.
 */
export function quarantineTurnOnCopy(devices: Pick<Device, "assignment" | "inScope" | "runsFamilyFi" | "hostname" | "name" | "mac">[]) {
  const offline = devices.filter((device) => device.assignment === "quarantined" && device.inScope && !device.runsFamilyFi).sort(byDeviceName);
  if (offline.length === 0) return null;
  const computer = devices.find((device) => device.runsFamilyFi);
  const names = offline.map((device) => knownDeviceName(device) ?? device.mac.toUpperCase());
  const listed = names.length <= 4 ? names.slice(0, -1).join(", ") + (names.length > 1 ? " and " : "") + names.at(-1) : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
  const one = offline.length === 1;
  return {
    title: "Turn on quarantine?",
    message:
      `${one ? "1 device isn’t" : `${offline.length} devices aren’t`} in a group yet, so ${one ? "it goes" : "they go"} offline as soon as quarantine is on: ${listed}.` +
      (computer ? (knownDeviceName(computer) ? ` ${knownDeviceName(computer)} runs FamilyFi and stays online.` : " The computer FamilyFi runs on stays online.") : ""),
    confirmLabel: `Turn on, take ${offline.length} offline`,
    destructive: true,
  } as const;
}

/** A device's MAC and IP, to follow its presence on a narrow line: " · 02:00:…:0A · 10.0.0.7". */
export function deviceAddressSuffix(device: Pick<Device, "mac" | "ip">): string {
  return ` · ${device.mac.toUpperCase()}${device.ip ? ` · ${device.ip}` : ""}`;
}

/** The filter's label, with the Unassigned count when there are any. */
export function deviceFilterLabel(filter: (typeof DEVICE_FILTERS)[number], devices: Pick<Device, "assignment">[]): string {
  const count = filter.id === "loose" ? unassignedCount(devices) : 0;
  return count ? `${filter.label} · ${count}` : filter.label;
}

/** Where a device can go: Unassigned, then each family group, then each things group marked "(group)". */
export function deviceGroupOptions(groups: Pick<Group, "id" | "name" | "kind">[]): { value: string; label: string }[] {
  return [
    { value: "", label: "Unassigned" },
    ...groups.filter((group) => group.kind === "family").map((group) => ({ value: group.id, label: group.name })),
    ...groups.filter((group) => group.kind === "things").map((group) => ({ value: group.id, label: `${group.name} (group)` })),
  ];
}

/** The quarantine switch's title: the state quarantine is in, warning when it is off or paused. */
export function quarantineTitle(enforced: boolean, paused = false): string {
  if (enforced && paused) return "Quarantine is paused — unassigned devices may have internet";
  return enforced ? "Quarantine unassigned devices" : "Quarantine is off — unassigned devices may have internet";
}

export const DEVICES_COPY = {
  title: "Devices",
  subtitle: "Assignment is by MAC address and persists while a device is offline",
  detailSubtitle: "Assignment persists while a device is offline.",
  noDevices: "No devices yet. New in-scope MACs appear as unassigned.",
  noMatch: "Nothing matches this filter.",
  search: "Search name, IP or MAC",
  quarantineLabel: "Quarantine unassigned devices",
  quarantineBody: "New arrivals stay off the internet until assigned. A new household starts with it off; turn it on once your devices are in groups.",
  quarantineOn: "Enforced",
  quarantineOff: "Off",
  quarantineResume: "Resume",
  loading: "Loading devices…",
  detailLoading: "Loading device…",
  detailUnavailable: "Device details are unavailable right now.",
  detailNotFound: "Device not found.",
  detailNotFoundTitle: "Device not found",
  /** A device page's subtitle under its name: "Phone · Nick", "Phone · Unassigned". */
  detailSub: (kind: string, group: string | null | undefined) => `${kind} · ${group ?? "Unassigned"}`,
  detailNotFoundLine: "This device was removed, or the link is out of date.",
  detailDone: "Done",
  /** A device's own name in FamilyFi, on its page. */
  nameLabel: "Name",
  nameSave: "Save name",
  nameSaving: "Saving…",
  nameFailed: "FamilyFi couldn’t save this name. Try again.",
  nameNote: (unifiName: string | null) =>
    `${unifiName ? `UniFi calls it “${unifiName}”.` : "UniFi has no name for it."} FamilyFi keeps this name for itself and never changes UniFi.`,
} as const;

/** What Devices says about the computer FamilyFi runs on, on its row, its ? and its notice. */
export const FAMILYFI_COMPUTER_COPY = {
  tag: "Runs FamilyFi",
  neverBlocked: "Never blocked",
  owner: "FamilyFi",
  ownerLabel: "Belongs to FamilyFi, which never blocks the computer it runs on",
  ask: "Is this the computer FamilyFi runs on?",
  askBody: {
    install: "FamilyFi keeps this device online whatever your rules say, so remote access, alerts and updates keep working. You set it when you installed FamilyFi.",
    address: "FamilyFi keeps this device online whatever your rules say, so remote access, alerts and updates keep working. FamilyFi found it from the address you open FamilyFi at.",
    chosen: "FamilyFi keeps this device online whatever your rules say, so remote access, alerts and updates keep working. You chose it.",
  },
  facts: { device: "Device", address: "Address", hardware: "Hardware", connected: "Connected" },
  yes: "Yes, that’s it",
  no: "No, choose another",
  chooseTitle: "Which computer runs FamilyFi?",
  chooseBody: "These computers are on now. The one you pick stays online whatever your rules say.",
  chosenNow: "Chosen now",
  notListed: "It isn’t on this list",
  notListedLine: "FamilyFi stops looking for it, and every device follows your rules.",
  goesBack: (name: string) => `${name} goes back to Unassigned and follows your rules like any other device.`,
  cancel: "Cancel",
  pick: (name: string) => `Use ${name}`,
  pickNone: "Stop looking",
  saving: "Saving…",
  noticeTitle: "FamilyFi found the computer it runs on",
  noticeBody: (name: string, group: string | undefined) =>
    `${group ? `${name} was in ${group}. FamilyFi took it out, and it` : name} now stays online whatever your rules say, so remote access, alerts and updates keep working.`,
  check: "Check it’s the right one",
  unknown: "FamilyFi doesn’t know which computer it runs on, so your rules could block it.",
  chooseIt: "Choose it",
  noMatch: "No computer that’s on matches this search.",
} as const;

/** What a device's group control is called: its group "for" the device. */
export function deviceGroupLabel(device: Pick<Device, "hostname" | "name" | "mac">): string {
  return `Group for ${knownDeviceName(device) ?? device.mac}`;
}

/**
 * What removing a device is called, and the confirmation every client asks. A device that is still
 * connected comes straight back unassigned; only with quarantine on does that leave it offline.
 */
export function deviceRemoveCopy(device: Pick<Device, "hostname" | "name" | "mac">, quarantineEnforced = false) {
  const name = deviceName(device);
  return {
    label: `Delete ${name} (${device.mac.toUpperCase()})`,
    action: "Remove",
    title: `Remove ${name}?`,
    message: quarantineEnforced
      ? "FamilyFi forgets this device. While it’s connected, it comes back unassigned and stays offline until you assign it."
      : "FamilyFi forgets this device.",
    confirm: "Remove device",
  } as const;
}

/** The words of a name, for matching a group's name in a device's: lowercase, accents dropped ("José" is "jose"), without a trailing 's. */
function nameWords(name: string): string[] {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .split(/[^\p{L}\p{N}']+/u)
    .map((word) => word.replace(/'s$|'$/, "").replace(/'/g, ""))
    .filter(Boolean);
}

/** Whether the group's name appears in the device's as whole words: "Emma" in "Emmas-iPhone" and "iPad (Emma)", never in "Emmanuel-PC". */
function nameHasGroup(deviceWords: string[], groupWords: string[]): boolean {
  if (!groupWords.length) return false;
  return deviceWords.some((_, start) =>
    groupWords.every((word, index) => {
      const seen = deviceWords[start + index];
      if (seen === word) return true;
      // "Emmas-iPhone": a possessive written without its apostrophe, on the name's last word.
      return index === groupWords.length - 1 && seen === `${word}s`;
    }),
  );
}

export type DeviceSuggestion = { group: Pick<Group, "id" | "name" | "kind">; devices: Device[] };

/**
 * Unassigned devices whose name has a group's name in it, by group (family, then things, in the
 * groups' order), each group's newest first. Only the name says whose a device is: a maker or a kind
 * never does. A device whose name names two groups, and the computer FamilyFi runs on, are left out.
 */
export function deviceSuggestions(devices: Device[], groups: Pick<Group, "id" | "name" | "kind">[]): DeviceSuggestion[] {
  const ordered = [...groups.filter((group) => group.kind === "family"), ...groups.filter((group) => group.kind === "things")];
  const groupWords = ordered.map((group) => ({ group, words: nameWords(group.name) }));
  const byGroup = new Map<string, Device[]>();
  for (const device of devices) {
    if (device.assignment !== "quarantined" || device.runsFamilyFi) continue;
    const name = knownDeviceName(device);
    if (!name) continue;
    const words = nameWords(name);
    const [match, ...others] = groupWords.filter((item) => nameHasGroup(words, item.words));
    if (!match || others.length) continue;
    const id = match.group.id;
    byGroup.set(id, [...(byGroup.get(id) ?? []), device]);
  }
  return ordered
    .filter((group) => byGroup.has(group.id))
    .map((group) => ({ group, devices: [...byGroup.get(group.id)!].sort(byNewestDevice) }));
}

/** "Joined 4 minutes ago", from when FamilyFi first saw the device; null when an older server didn't say. */
export function deviceJoinedLabel(device: Pick<Device, "firstSeenAt">, now: Date): string | null {
  if (!device.firstSeenAt) return null;
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(device.firstSeenAt)) / 60_000));
  if (minutes < 1) return "Joined just now";
  if (minutes < 60) return `Joined ${minutes === 1 ? "1 minute" : `${minutes} minutes`} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Joined ${hours === 1 ? "1 hour" : `${hours} hours`} ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "Joined yesterday" : `Joined ${days} days ago`;
}

/** An Unassigned row's extra line: when it joined and who made it, "Joined 4 minutes ago · Apple". */
export function deviceJoinedLine(device: Pick<Device, "firstSeenAt" | "manufacturer">, now: Date): string | null {
  const parts = [deviceJoinedLabel(device, now), device.manufacturer].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

const count = (n: number) => (n === 1 ? "1 device" : `${n} devices`);
/** A group as an owner: "Emma’s" for a person, "the TV group" for things. */
const owner = (group: Pick<Group, "name" | "kind">) => (group.kind === "family" ? `${group.name}’s` : `the ${group.name} group`);

/** What the suggestions and putting several devices in a group say, on every client. */
export const DEVICE_BULK_COPY = {
  suggestionTitle: (group: Pick<Group, "name" | "kind">, n: number) => `Looks like ${owner(group)} · ${count(n)}`,
  suggestionBody: (group: Pick<Group, "name">, n: number) => (n === 1 ? `Its name has “${group.name}” in it.` : `Their names have “${group.name}” in them.`),
  suggestionNot: "Not now",
  /** "Put 3 in Emma"; with none chosen, "Put 3 in a group". */
  put: (n: number, group: Pick<Group, "name"> | null | undefined) => `Put ${n} in ${group ? group.name : "a group"}`,
  putPrompt: "Put in",
  /** The apps' group menu in Select mode: its label, naming the group an Assign devices link opened the page with. */
  putMenu: (group?: Pick<Group, "name"> | null) => (group ? `Put in ${group.name}…` : "Put in…"),
  choose: "Choose a group",
  selected: (n: number) => `${n} selected`,
  select: "Select",
  selectAll: "Select all",
  deselectAll: "Deselect all",
  done: "Done",
  clear: "Clear",
  menuTitle: (n: number) => `Put ${count(n)} in`,
  checkLabel: (name: string) => `Select ${name}`,
  notice: (n: number, group: Pick<Group, "name">) => `${count(n)} put in ${group.name}.`,
  failed: (done: number, n: number, group: Pick<Group, "name">) => `FamilyFi put ${done} of ${n} devices in ${group.name}. Try the rest again.`,
} as const;
