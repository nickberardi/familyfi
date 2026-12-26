/**
 * The Devices list every client shows: its filters, what a search matches, the groups a device can
 * be put in, and the list's copy.
 */
import { listText } from "@/i18n/format";
import { ENGLISH, type PlainKey, type Words } from "@/i18n/words";
import { byDeviceName, byNewestDevice, deviceName, knownDeviceName } from "./device-assign";
import { effectivePresence } from "./device-presence";
import { deviceKind, type DeviceKind } from "./display";
import { pairedAppMark } from "./paired-app";
import type { Device, Group } from "./types";

/** The filters in order, each with the entry for its label (`deviceFilterLabel`). */
export const DEVICE_FILTERS = [
  { id: "all", label: "devices.filterAll" },
  { id: "assigned", label: "devices.filterAssigned" },
  { id: "loose", label: "devices.unassigned" },
] as const satisfies readonly { id: string; label: PlainKey }[];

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
export function filterDevices(devices: Device[], groups: Group[], filter: DeviceFilterId, query: string, words: Words = ENGLISH): Device[] {
  const q = query.trim().toLowerCase();
  return devices
    .filter((device) => {
      if (filter === "assigned") return device.assignment === "assigned";
      if (filter === "loose") return device.assignment === "quarantined" && !device.runsFamilyFi;
      return true;
    })
    .filter((device) => !q || matchesDeviceSearch(device, q, deviceOwner(device, groups)?.name ?? words.t("devices.unassigned")))
    // The computer FamilyFi runs on leads, so its mark is the first thing on the list.
    .sort((a, b) => Number(Boolean(b.runsFamilyFi)) - Number(Boolean(a.runsFamilyFi)) || (filter === "loose" ? byNewestDevice(a, b, words) : byDeviceName(a, b, words)));
}

/** Kinds that never run FamilyFi, left out of the computers offered for it. */
const NOT_A_COMPUTER: ReadonlySet<DeviceKind> = new Set(["tv", "phone", "tablet", "watch", "speaker", "printer", "console", "network"]);

/**
 * The computers offered as the one FamilyFi runs on: the one chosen now, then each device online now
 * that isn't a phone, TV, speaker or the like, by name.
 */
export function familyfiCandidates(devices: Device[], now: Date, words: Words = ENGLISH): Device[] {
  const online = devices.filter((device) => {
    const presence = effectivePresence(device, now);
    return (presence === "online" || presence === "stale_online") && !NOT_A_COMPUTER.has(deviceKind(knownDeviceName(device)));
  });
  const current = devices.find((device) => device.runsFamilyFi);
  return [...(current ? [current] : []), ...online.filter((device) => device !== current).sort((a, b) => byDeviceName(a, b, words))];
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
export function quarantineTurnOnCopy(devices: Pick<Device, "assignment" | "inScope" | "runsFamilyFi" | "hostname" | "name" | "mac">[], words: Words = ENGLISH) {
  const { t } = words;
  const offline = devices
    .filter((device) => device.assignment === "quarantined" && device.inScope && !device.runsFamilyFi)
    .sort((a, b) => byDeviceName(a, b, words));
  const count = offline.length;
  if (count === 0) return null;
  const computer = devices.find((device) => device.runsFamilyFi);
  const computerName = computer && knownDeviceName(computer);
  const names = offline.map((device) => knownDeviceName(device) ?? device.mac.toUpperCase());
  const listed = listText(count <= 4 ? names : [...names.slice(0, 3), t("time.listMore", { count: count - 3 })], words);
  const stays = computerName ? t("devices.quarantineAskComputer", { device: computerName }) : t("devices.quarantineAskComputerUnnamed");
  return {
    title: t("devices.quarantineAskTitle"),
    message: [t("devices.quarantineAskBody", { count, devices: listed }), ...(computer ? [stays] : [])].join(" "),
    confirmLabel: t("devices.quarantineAskConfirm", { count }),
    destructive: true,
  } as const;
}

/** A device's MAC and IP, to follow its presence on a narrow line: " · 02:00:…:0A · 10.0.0.7". */
export function deviceAddressSuffix(device: Pick<Device, "mac" | "ip">): string {
  return ` · ${device.mac.toUpperCase()}${device.ip ? ` · ${device.ip}` : ""}`;
}

/** The filter's label, with the Unassigned count when there are any. */
export function deviceFilterLabel(filter: (typeof DEVICE_FILTERS)[number], devices: Pick<Device, "assignment">[], { t }: Words = ENGLISH): string {
  const count = filter.id === "loose" ? unassignedCount(devices) : 0;
  return count ? `${t(filter.label)} · ${count}` : t(filter.label);
}

/** Where a device can go: Unassigned, then each family group, then each things group marked "(group)". */
export function deviceGroupOptions(groups: Pick<Group, "id" | "name" | "kind">[], { t }: Words = ENGLISH): { value: string; label: string }[] {
  return [
    { value: "", label: t("devices.unassigned") },
    ...groups.filter((group) => group.kind === "family").map((group) => ({ value: group.id, label: group.name })),
    ...groups.filter((group) => group.kind === "things").map((group) => ({ value: group.id, label: t("devices.groupOption", { name: group.name }) })),
  ];
}

/** The quarantine switch's title: the state quarantine is in, warning when it is off or paused. */
export function quarantineTitle(enforced: boolean, paused = false, { t }: Words = ENGLISH): string {
  if (enforced && paused) return t("devices.quarantineTitlePaused");
  return enforced ? t("devices.quarantineTitle") : t("devices.quarantineTitleOff");
}

/** What the Devices list and a device's page say. */
export function devicesCopy({ t }: Words = ENGLISH) {
  return {
    title: t("devices.listTitle"),
    subtitle: t("devices.listSubtitle"),
    detailSubtitle: t("devices.detailSubtitle"),
    noDevices: t("devices.listEmpty"),
    noMatch: t("devices.listNoMatch"),
    search: t("devices.listSearch"),
    quarantineLabel: t("devices.quarantineTitle"),
    quarantineBody: t("devices.quarantineBody"),
    quarantineOn: t("devices.quarantineOn"),
    quarantineOff: t("devices.quarantineOff"),
    quarantineResume: t("devices.quarantineResume"),
    loading: t("devices.listLoading"),
    detailLoading: t("devices.detailLoading"),
    detailUnavailable: t("devices.detailUnavailable"),
    detailNotFound: t("devices.detailNotFound"),
    detailNotFoundTitle: t("devices.detailNotFoundTitle"),
    /** A device page's subtitle under its name: "Phone · Nick", "Phone · Unassigned". */
    detailSub: (kind: string, group: string | null | undefined) => `${kind} · ${group ?? t("devices.unassigned")}`,
    detailNotFoundLine: t("devices.detailNotFoundLine"),
    detailDone: t("devices.done"),
    /** A device's own name in FamilyFi, on its page. */
    nameLabel: t("devices.nameLabel"),
    nameSave: t("devices.nameSave"),
    nameSaving: t("devices.saving"),
    nameFailed: t("devices.nameFailed"),
    nameNote: (unifiName: string | null) =>
      `${unifiName ? t("devices.nameUnifi", { name: unifiName }) : t("devices.nameUnifiNone")} ${t("devices.nameNote")}`,
  } as const;
}

/** What Devices says about the computer FamilyFi runs on, on its row, its ? and its notice. */
export function familyfiComputerCopy({ t }: Words = ENGLISH) {
  const why = t("devices.computerWhy");
  return {
    tag: t("devices.computerTag"),
    neverBlocked: t("devices.computerNeverBlocked"),
    owner: t("devices.computerOwner"),
    ownerLabel: t("devices.computerOwnerLabel"),
    ask: t("devices.computerAsk"),
    askBody: {
      install: `${why} ${t("devices.computerFromInstall")}`,
      address: `${why} ${t("devices.computerFromAddress")}`,
      chosen: `${why} ${t("devices.computerFromYou")}`,
    },
    facts: {
      device: t("devices.columnDevice"),
      address: t("devices.columnAddress"),
      hardware: t("devices.columnHardware"),
      connected: t("devices.computerConnected"),
    },
    yes: t("devices.computerYes"),
    no: t("devices.computerNo"),
    chooseTitle: t("devices.computerChooseTitle"),
    chooseBody: t("devices.computerChooseBody"),
    chosenNow: t("devices.computerChosenNow"),
    notListed: t("devices.computerNotListed"),
    notListedLine: t("devices.computerNotListedLine"),
    goesBack: (name: string) => t("devices.computerGoesBack", { device: name }),
    cancel: t("devices.computerCancel"),
    pick: (name: string) => t("devices.computerPick", { device: name }),
    pickNone: t("devices.computerPickNone"),
    saving: t("devices.saving"),
    noticeTitle: t("devices.computerNoticeTitle"),
    noticeBody: (name: string, group: string | undefined) =>
      group ? t("devices.computerNoticeMoved", { device: name, group }) : t("devices.computerNotice", { device: name }),
    check: t("devices.computerCheck"),
    unknown: t("devices.computerUnknown"),
    chooseIt: t("devices.computerChoose"),
    noMatch: t("devices.computerNoMatch"),
  } as const;
}

/** What a device's group control is called: its group "for" the device. */
export function deviceGroupLabel(device: Pick<Device, "hostname" | "name" | "mac">, { t }: Words = ENGLISH): string {
  return t("devices.groupFor", { device: knownDeviceName(device) ?? device.mac });
}

/**
 * What removing a device is called, and the confirmation every client asks. A device that is still
 * connected comes straight back unassigned; only with quarantine on does that leave it offline.
 */
export function deviceRemoveCopy(device: Pick<Device, "hostname" | "name" | "mac">, quarantineEnforced = false, words: Words = ENGLISH) {
  const { t } = words;
  const name = deviceName(device, words);
  return {
    label: t("devices.removeLabel", { device: name, mac: device.mac.toUpperCase() }),
    action: t("devices.removeAction"),
    title: t("devices.removeTitle", { device: name }),
    message: quarantineEnforced ? t("devices.removeBodyQuarantine") : t("devices.removeBody"),
    confirm: t("devices.removeConfirm"),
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
export function deviceSuggestions(devices: Device[], groups: Pick<Group, "id" | "name" | "kind">[], words: Words): DeviceSuggestion[] {
  const ordered = [...groups.filter((group) => group.kind === "family"), ...groups.filter((group) => group.kind === "things")];
  const groupWords = ordered.map((group) => ({ group, inName: nameWords(group.name) }));
  const byGroup = new Map<string, Device[]>();
  for (const device of devices) {
    if (device.assignment !== "quarantined" || device.runsFamilyFi) continue;
    const name = knownDeviceName(device);
    if (!name) continue;
    const deviceWords = nameWords(name);
    const [match, ...others] = groupWords.filter((item) => nameHasGroup(deviceWords, item.inName));
    if (!match || others.length) continue;
    const id = match.group.id;
    byGroup.set(id, [...(byGroup.get(id) ?? []), device]);
  }
  return ordered
    .filter((group) => byGroup.has(group.id))
    .map((group) => ({ group, devices: [...byGroup.get(group.id)!].sort((a, b) => byNewestDevice(a, b, words)) }));
}

/** "Joined 4 minutes ago", from when FamilyFi first saw the device; null when an older server didn't say. */
export function deviceJoinedLabel(device: Pick<Device, "firstSeenAt">, now: Date, { t }: Words = ENGLISH): string | null {
  if (!device.firstSeenAt) return null;
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(device.firstSeenAt)) / 60_000));
  if (minutes < 1) return t("devices.joinedNow");
  if (minutes < 60) return t("devices.joinedMinutes", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("devices.joinedHours", { count: hours });
  const days = Math.floor(hours / 24);
  return days === 1 ? t("devices.joinedYesterday") : t("devices.joinedDays", { count: days });
}

/** An Unassigned row's extra line: when it joined and who made it, "Joined 4 minutes ago · Apple". */
export function deviceJoinedLine(device: Pick<Device, "firstSeenAt" | "manufacturer">, now: Date, words: Words = ENGLISH): string | null {
  const parts = [deviceJoinedLabel(device, now, words), device.manufacturer].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** What the suggestions and putting several devices in a group say, on every client. */
export function deviceBulkCopy({ t }: Words = ENGLISH) {
  return {
    /** "Looks like Emma’s · 2 devices" for a person, "Looks like the TV group · 1 device" for things. */
    suggestionTitle: ({ name, kind }: Pick<Group, "name" | "kind">, count: number) =>
      `${kind === "family" ? t("devices.suggestPerson", { name }) : t("devices.suggestGroup", { name })} · ${t("devices.count", { count })}`,
    suggestionBody: ({ name }: Pick<Group, "name">, count: number) => t("devices.suggestBody", { name, count }),
    suggestionNot: t("devices.suggestNot"),
    /** "Put 3 in Emma"; with none chosen, "Put 3 in a group". */
    put: (count: number, group: Pick<Group, "name"> | null | undefined) =>
      group ? t("devices.bulkPut", { count, group: group.name }) : t("devices.bulkPutNoGroup", { count }),
    putPrompt: t("devices.bulkPutPrompt"),
    /** The apps' group menu in Select mode: its label, naming the group an Assign devices link opened the page with. */
    putMenu: (group?: Pick<Group, "name"> | null) => (group ? t("devices.bulkPutMenuGroup", { group: group.name }) : t("devices.bulkPutMenu")),
    choose: t("devices.bulkChoose"),
    selected: (count: number) => t("devices.bulkSelected", { count }),
    select: t("devices.bulkSelect"),
    selectAll: t("devices.bulkSelectAll"),
    deselectAll: t("devices.bulkDeselectAll"),
    done: t("devices.done"),
    clear: t("devices.bulkClear"),
    menuTitle: (count: number) => t("devices.bulkMenuTitle", { count }),
    checkLabel: (name: string) => t("devices.bulkCheck", { device: name }),
    notice: (count: number, group: Pick<Group, "name">) => t("devices.bulkNotice", { count, group: group.name }),
    failed: (done: number, count: number, group: Pick<Group, "name">) => t("devices.bulkFailed", { done, count, group: group.name }),
  } as const;
}
