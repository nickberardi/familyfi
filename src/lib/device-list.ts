/**
 * The Devices list every client shows: its filters, what a search matches, the groups a device can
 * be put in, and the list's copy.
 */
import { byDeviceName } from "./device-assign";
import { effectivePresence } from "./device-presence";
import { deviceKindLabel } from "./display";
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

/** Whether a device matches a search: its name, MAC, IP, the paired app it runs or, given its group's name, that. */
export function matchesDeviceSearch(device: Pick<Device, "hostname" | "mac" | "ip" | "pairedApp">, query: string, groupName?: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const app = device.pairedApp ? pairedAppMark(device.pairedApp) : "";
  return [device.hostname ?? "", device.mac, device.ip ?? "", app, groupName ?? ""].join(" ").toLowerCase().includes(q);
}

/** The devices a filter and a search show, by name: a search matches the name, MAC, IP or group. */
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
    .sort((a, b) => Number(Boolean(b.runsFamilyFi)) - Number(Boolean(a.runsFamilyFi)) || byDeviceName(a, b));
}

/** Kinds that never run FamilyFi, left out of the computers offered for it. */
const NOT_A_COMPUTER = new Set(["TV", "Phone", "Tablet", "Watch", "Speaker", "Printer", "Console", "Network"]);

/**
 * The computers offered as the one FamilyFi runs on: the one chosen now, then each device online now
 * that isn't a phone, TV, speaker or the like, by name.
 */
export function familyfiCandidates(devices: Device[], now: Date): Device[] {
  const online = devices.filter((device) => {
    const presence = effectivePresence(device, now);
    return (presence === "online" || presence === "stale_online") && !NOT_A_COMPUTER.has(deviceKindLabel(device.hostname));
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
export function quarantineTurnOnCopy(devices: Pick<Device, "assignment" | "inScope" | "runsFamilyFi" | "hostname" | "mac">[]) {
  const offline = devices.filter((device) => device.assignment === "quarantined" && device.inScope && !device.runsFamilyFi).sort(byDeviceName);
  if (offline.length === 0) return null;
  const computer = devices.find((device) => device.runsFamilyFi);
  const names = offline.map((device) => device.hostname ?? device.mac.toUpperCase());
  const listed = names.length <= 4 ? names.slice(0, -1).join(", ") + (names.length > 1 ? " and " : "") + names.at(-1) : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
  const one = offline.length === 1;
  return {
    title: "Turn on quarantine?",
    message:
      `${one ? "1 device isn’t" : `${offline.length} devices aren’t`} in a group yet, so ${one ? "it goes" : "they go"} offline as soon as quarantine is on: ${listed}.` +
      (computer ? (computer.hostname ? ` ${computer.hostname} runs FamilyFi and stays online.` : " The computer FamilyFi runs on stays online.") : ""),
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
export function deviceGroupLabel(device: Pick<Device, "hostname" | "mac">): string {
  return `Group for ${device.hostname ?? device.mac}`;
}

/**
 * What removing a device is called, and the confirmation every client asks. A device that is still
 * connected comes straight back unassigned; only with quarantine on does that leave it offline.
 */
export function deviceRemoveCopy(device: Pick<Device, "hostname" | "mac">, quarantineEnforced = false) {
  const name = device.hostname ?? "Unnamed device";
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
