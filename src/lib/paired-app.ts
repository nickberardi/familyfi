/**
 * Which paired app runs on a device on the network, as Devices marks it: the FamilyFi app, either
 * Watch, FamilyFi Me on a child's phone or a TV, or Home Assistant (src/server/paired-network.ts). Shared by
 * every client.
 */
import { compareNames } from "@/i18n/format";
import type { PlainKey, Words } from "@/i18n/words";
import { effectivePresence } from "./device-presence";
import { deviceKind, type DeviceKind } from "./display";
import type { Device } from "./types";

/** The paired apps FamilyFi ties to a device on the network. Agents and the app's controls are not. */
export const NETWORK_LINKED_CLIENTS = ["app", "app-watch", "me", "me-watch", "me-tv", "home-assistant"] as const;

export function isNetworkLinked(clientType: string): boolean {
  return (NETWORK_LINKED_CLIENTS as readonly string[]).includes(clientType);
}

/** Each paired app's name on Devices. */
const APP_NAME = new Map<string, PlainKey>([
  ["app", "connect.appFamilyFi"],
  ["app-watch", "connect.appFamilyFiWatch"],
  ["me", "connect.familyfiMe"],
  ["me-watch", "connect.appMeWatch"],
  ["me-tv", "connect.familyfiMe"],
  ["home-assistant", "connect.appHomeAssistant"],
]);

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
export function pairedAppMark(app: Pick<Linked, "clientType" | "person">, { t }: Words): string {
  const name = t(APP_NAME.get(app.clientType) ?? "connect.appOther");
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
function personAppCopy({ t }: Words) {
  return {
    ownerLabel: (person: string, app: string) => t("connect.ownerLabel", { person, app }),
    ask: (person: string) => t("connect.ownerAsk", { person }),
    title: (name: string, person: string) => t("connect.ownerTitle", { name, person }),
    body: (app: string, person: string) => t("connect.ownerBody", { app, person }),
    moveTo: t("connect.ownerMoveTo"),
    unassigned: t("connect.ownerUnassigned"),
    notTheirs: (person: string) => t("connect.ownerNotTheirsNote", { person }),
    cancel: t("connect.cancel"),
    notTheirsAction: t("connect.ownerNotTheirs"),
    move: t("connect.ownerMove"),
    saving: t("connect.saving"),
  };
}

/** The same for FamilyFi Me on a TV, which is paired for a Things group, not a person. */
function tvAppCopy(words: Words): ReturnType<typeof personAppCopy> {
  const { t } = words;
  return {
    ...personAppCopy(words),
    ownerLabel: (group) => t("connect.tvOwnerLabel", { group }),
    ask: (group) => t("connect.tvOwnerAsk", { group }),
    title: (name, group) => t("connect.tvOwnerTitle", { name, group }),
    body: (_app, group) => t("connect.tvOwnerBody", { group }),
    notTheirs: () => t("connect.tvOwnerNotThisNote"),
    notTheirsAction: t("connect.tvOwnerNotThis"),
  };
}

/** The copy for a device's paired app: a TV's, or a person's. */
export function pairedAppCopy(clientType: string, words: Words) {
  return clientType === "me-tv" ? tvAppCopy(words) : personAppCopy(words);
}

/** Phones and tablets lead the devices offered as a child's phone, then the rest, by name. */
const PHONE_KINDS: ReadonlySet<DeviceKind> = new Set(["phone", "tablet"]);

/**
 * The devices offered after pairing FamilyFi Me, when FamilyFi didn't see the phone on home Wi-Fi:
 * those online now in no group, phones and tablets first. Never the computer FamilyFi runs on, or a
 * device another paired app already runs on.
 */
export function meCandidates(devices: Device[], now: Date, words: Words): Device[] {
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
export function meDeviceChoices(devices: Device[], groupId: string, words: Words): Device[] {
  const byName = compareNames(words);
  const rank = (device: Device) => (device.groupId === groupId ? 0 : 2) + (PHONE_KINDS.has(deviceKind(device.hostname)) ? 0 : 1);
  return devices
    .filter((device) => (!device.groupId || device.groupId === groupId) && !device.runsFamilyFi && !device.pairedApp)
    .sort((a, b) => rank(a) - rank(b) || byName(a.hostname ?? a.mac, b.hostname ?? b.mac));
}

/** While the sheet reads the FamilyFi Me that Checkup's link names, or when it couldn't. */
export function meChooseLoadCopy({ t }: Words) {
  return {
    /** The sheet's title until it knows whose app it is. */
    title: t("connect.meChooseLoadTitle"),
    loading: t("connect.meChooseLoading"),
    /** A link for an app that is gone, or another kind of app: Checkup has moved on. */
    nothing: t("connect.meChooseNothing"),
    close: t("connect.done"),
    failed: t("connect.meChooseLoadFailed"),
    tryAgain: t("connect.tryAgain"),
  } as const;
}

/** What the sheet over Devices says while choosing the device FamilyFi Me runs on, from Checkup's "Choose it on Devices". */
export function meChooseCopy(paired: string, person: string, { t }: Words) {
  return {
    title: t("connect.meChooseTitle", { device: paired }),
    body: t("connect.meChooseBody", { device: paired, person }),
    inGroup: t("connect.meChooseInGroup", { person }),
    noGroup: t("connect.meChooseNoGroup"),
    noMatch: t("connect.meChooseNoMatch"),
    notListed: t("connect.meChooseNotListed", { device: paired }),
    none: t("connect.meChooseNone", { device: paired, person }),
    /** The button: the device chosen is in the child's group already, or goes into it. */
    save: (inGroup: boolean) => (inGroup ? t("connect.meChooseThisIs", { device: paired }) : t("connect.mePutIn", { person })),
    saving: t("connect.saving"),
    done: (device: string) => t("connect.meChooseDone", { device, person }),
    failed: t("connect.meChooseFailed"),
  } as const;
}

/** What the pairing sheet says after FamilyFi Me is paired, while it finds the phone on the network. `person` is null when their name isn't known. */
export function meNetworkCopy(person: string | null, { t }: Words) {
  if (person === null) return meNetworkUnnamedCopy(t);
  return {
    looking: t("connect.meNetworkLooking", { person }),
    found: (name: string) => t("connect.meNetworkFound", { name }),
    inGroup: t("connect.meNetworkInGroup", { person }),
    /** `group` is null when its name isn't known. */
    otherGroup: (group: string | null) => (group === null ? t("connect.meNetworkUnknownGroup", { person }) : t("connect.meNetworkOtherGroup", { group, person })),
    openDevices: t("connect.openDevices"),
    privateTitle: t("connect.meNetworkPrivateTitle"),
    privateBody: t("connect.meNetworkPrivate", { person }),
    choose: t("connect.meNetworkChoose", { person }),
    chooseLabel: t("connect.meNetworkChooseLabel", { person }),
    notListed: t("connect.meNetworkNotListed"),
    notSeen: t("connect.meNetworkNotSeen", { person }),
    putIn: t("connect.mePutIn", { person }),
    saving: t("connect.saving"),
    later: t("connect.later"),
    failed: t("connect.meNetworkFailed"),
  } as const;
}

function meNetworkUnnamedCopy(t: Words["t"]) {
  return {
    looking: t("connect.meNetworkLookingUnnamed"),
    found: (name: string) => t("connect.meNetworkFound", { name }),
    inGroup: t("connect.meNetworkInGroupUnnamed"),
    /** `group` is null when its name isn't known. */
    otherGroup: (group: string | null) => (group === null ? t("connect.meNetworkUnknownGroupUnnamed") : t("connect.meNetworkOtherGroupUnnamed", { group })),
    openDevices: t("connect.openDevices"),
    privateTitle: t("connect.meNetworkPrivateTitle"),
    privateBody: t("connect.meNetworkPrivateUnnamed"),
    choose: t("connect.meNetworkChooseUnnamed"),
    chooseLabel: t("connect.meNetworkChooseLabelUnnamed"),
    notListed: t("connect.meNetworkNotListed"),
    notSeen: t("connect.meNetworkNotSeenUnnamed"),
    putIn: t("connect.mePutInUnnamed"),
    saving: t("connect.saving"),
    later: t("connect.later"),
    failed: t("connect.meNetworkFailed"),
  } as const;
}
