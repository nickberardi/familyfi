/**
 * Which paired app runs on a device on the network, as Devices marks it: the FamilyFi app, either
 * Watch, FamilyFi Me on a child's phone or a TV, or Home Assistant (src/server/paired-network.ts). Shared by
 * every client.
 */
import { compareNames } from "@/i18n/format";
import { ENGLISH, type Words } from "@/i18n/words";
import { effectivePresence } from "./device-presence";
import { deviceKind, type DeviceKind } from "./display";
import type { Device } from "./types";

/** The paired apps FamilyFi ties to a device on the network. Agents and the app's controls are not. */
export const NETWORK_LINKED_CLIENTS = ["app", "app-watch", "me", "me-watch", "me-tv", "home-assistant"] as const;

export function isNetworkLinked(clientType: string): boolean {
  return (NETWORK_LINKED_CLIENTS as readonly string[]).includes(clientType);
}

/** Each paired app's name on Devices. */
const APP_NAME: Record<string, string> = {
  app: "FamilyFi app",
  "app-watch": "FamilyFi Watch",
  me: "FamilyFi Me",
  "me-watch": "FamilyFi Me Watch",
  "me-tv": "FamilyFi Me",
  "home-assistant": "Home Assistant",
};

/** The icon beside it. */
const APP_ICON: Record<string, "device-mobile" | "watch" | "television" | "house-line"> = {
  app: "device-mobile",
  "app-watch": "watch",
  me: "device-mobile",
  "me-watch": "watch",
  "me-tv": "television",
  "home-assistant": "house-line",
};

type Linked = NonNullable<Device["pairedApp"]>;

/** The mark under a device's name: "FamilyFi Me · Emma", "FamilyFi app · Nick", "Home Assistant". */
export function pairedAppMark(app: Pick<Linked, "clientType" | "person">): string {
  const name = APP_NAME[app.clientType] ?? "Paired app";
  return app.person ? `${name} · ${app.person}` : name;
}

export function pairedAppIcon(app: Pick<Linked, "clientType">) {
  return APP_ICON[app.clientType] ?? "device-mobile";
}

/** Whether Belongs to is locked: the device runs a person's (or a TV's) paired app and is in that group. */
export function pairedAppLocked(device: Pick<Device, "groupId" | "pairedApp">): boolean {
  return Boolean(device.pairedApp?.groupId && device.pairedApp.groupId === device.groupId);
}

/** What Devices says about a device that runs a person's paired app: its locked group and the ? that changes it. */
export const PAIRED_APP_COPY = {
  ownerLabel: (person: string, app: string) => `Belongs to ${person}, because ${app} on it is paired for ${person}`,
  ask: (person: string) => `Move this device out of ${person}’s group?`,
  title: (name: string, person: string) => `${name} belongs to ${person}`,
  body: (app: string, person: string) =>
    `${app} on this device is paired for ${person}, so FamilyFi keeps it in ${person}’s group, where ${person}’s rules reach it on home Wi-Fi.`,
  moveTo: "Move it anyway to",
  unassigned: "Unassigned devices are offline while quarantine is on, until they’re in a group.",
  notTheirs: (person: string) => `If this isn’t ${person}’s, choose Not theirs. FamilyFi stops matching it, and Checkup asks you to find the right one.`,
  cancel: "Cancel",
  notTheirsAction: "Not theirs",
  move: "Move it",
  saving: "Saving…",
} as const;

/** The same for FamilyFi Me on a TV, which is paired for a Things group, not a person. */
export const PAIRED_TV_COPY = {
  ...PAIRED_APP_COPY,
  ownerLabel: (group: string, _app: string) => `In ${group}, because FamilyFi Me on it is paired for ${group}`,
  ask: (group: string) => `Move this TV out of ${group}?`,
  title: (name: string, group: string) => `${name} stays in ${group}`,
  body: (_app: string, group: string) => `FamilyFi Me on this TV is paired for ${group}, so FamilyFi keeps it there, where ${group}’s rules and its asks for more time reach it.`,
  notTheirs: (_group: string) => `If FamilyFi Me isn’t on this one, choose Not this TV. FamilyFi stops matching it and finds the right one the next time FamilyFi Me opens.`,
  notTheirsAction: "Not this TV",
} as const;

/** The copy for a device's paired app: a TV's, or a person's. */
export function pairedAppCopy(clientType: string) {
  return clientType === "me-tv" ? PAIRED_TV_COPY : PAIRED_APP_COPY;
}

/** Phones and tablets lead the devices offered as a child's phone, then the rest, by name. */
const PHONE_KINDS: ReadonlySet<DeviceKind> = new Set(["phone", "tablet"]);

/**
 * The devices offered after pairing FamilyFi Me, when FamilyFi didn't see the phone on home Wi-Fi:
 * those online now in no group, phones and tablets first. Never the computer FamilyFi runs on, or a
 * device another paired app already runs on.
 */
export function meCandidates(devices: Device[], now: Date, words: Words = ENGLISH): Device[] {
  const byName = compareNames(words);
  const rank = (device: Device) => (PHONE_KINDS.has(deviceKind(device.hostname)) ? 0 : 1);
  const online = (device: Device) => ["online", "stale_online"].includes(effectivePresence(device, now));
  return devices
    .filter((device) => !device.groupId && !device.runsFamilyFi && !device.pairedApp && online(device))
    .sort((a, b) => rank(a) - rank(b) || byName(a.hostname ?? a.mac, b.hostname ?? b.mac));
}

/**
 * The devices offered when choosing, from Checkup, which device FamilyFi Me runs on: those in the
 * child's group or in no group, on or off (the phone may be away or asleep), the child's own first,
 * then phones and tablets, then by name. Never the computer FamilyFi runs on, or a device another
 * paired app already runs on.
 */
export function meDeviceChoices(devices: Device[], groupId: string, words: Words = ENGLISH): Device[] {
  const byName = compareNames(words);
  const rank = (device: Device) => (device.groupId === groupId ? 0 : 2) + (PHONE_KINDS.has(deviceKind(device.hostname)) ? 0 : 1);
  return devices
    .filter((device) => (!device.groupId || device.groupId === groupId) && !device.runsFamilyFi && !device.pairedApp)
    .sort((a, b) => rank(a) - rank(b) || byName(a.hostname ?? a.mac, b.hostname ?? b.mac));
}

/** While the sheet reads the FamilyFi Me that Checkup's link names, or when it couldn't. */
export const ME_CHOOSE_LOAD_COPY = {
  /** The sheet's title until it knows whose app it is. */
  title: "Which device is it?",
  loading: "Loading FamilyFi Me…",
  /** A link for an app that is gone, or another kind of app: Checkup has moved on. */
  nothing: "There’s nothing to choose for this FamilyFi Me now. Checkup has the latest.",
  close: "Done",
  failed: "Could not load FamilyFi Me.",
  tryAgain: "Try again",
} as const;

/** What the sheet over Devices says while choosing the device FamilyFi Me runs on, from Checkup's "Choose it on Devices". */
export function meChooseCopy(paired: string, person: string) {
  return {
    title: `Which device is ${paired}?`,
    body: `FamilyFi Me is set up on ${paired}, but FamilyFi doesn’t know which device on your network it is. Choose it so ${person}’s rules reach it on home Wi-Fi.`,
    inGroup: `In ${person}’s group`,
    noGroup: "In no group",
    noMatch: "No device here matches this search.",
    notListed: `Not listed? Open FamilyFi Me on ${paired} while it’s on home Wi-Fi, and FamilyFi finds it.`,
    none: `No device in ${person}’s group or in no group could be ${paired}. Open FamilyFi Me on it while it’s on home Wi-Fi, and FamilyFi finds it.`,
    /** The button: the device chosen is in the child's group already, or goes into it. */
    save: (inGroup: boolean) => (inGroup ? `This is ${paired}` : `Put it in ${person}`),
    saving: "Saving…",
    done: (device: string) => `FamilyFi keeps ${device} in ${person}’s group now, so ${person}’s rules reach it on home Wi-Fi.`,
    failed: "Could not save that. Try again.",
  } as const;
}

/** What the pairing sheet says after FamilyFi Me is paired, while it finds the phone on the network. */
export function meNetworkCopy(person: string) {
  return {
    looking: `Looking for ${person}’s phone on your network…`,
    found: (name: string) => `Found it on your network: ${name}.`,
    inGroup: `It’s in ${person}’s group, so ${person}’s rules reach it on home Wi-Fi.`,
    otherGroup: (group: string) => `It’s in ${group}, so ${person}’s rules don’t reach it on home Wi-Fi. Move it to ${person} on Devices.`,
    openDevices: "Open Devices",
    anotherGroup: "another group",
    privateTitle: "Private Wi-Fi address is on",
    privateBody: `The phone can change its address and slip out of ${person}’s rules. Turn it off on the phone, and FamilyFi follows it to its new address the next time FamilyFi Me checks in at home:`,
    choose: `Which of these is ${person}’s phone? FamilyFi blocks a phone on home Wi-Fi only once it’s in ${person}’s group. These are on now and in no group.`,
    chooseLabel: `${person}’s phone`,
    notListed: "It isn’t on this list",
    notSeen: `FamilyFi didn’t see the phone on home Wi-Fi. Connect it to home Wi-Fi and open FamilyFi Me, or choose it on Devices later. Until then, ${person}’s rules don’t reach it at home.`,
    putIn: `Put it in ${person}`,
    saving: "Saving…",
    later: "Later",
    failed: "Could not save that. Try again, or choose it on Devices later.",
  } as const;
}
