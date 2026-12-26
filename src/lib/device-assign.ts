/**
 * Putting devices in a group, as every client offers it: how a device is named, sorted and placed,
 * and what a group with none is told.
 */
import { compareNames } from "@/i18n/format";
import { ENGLISH, type Words } from "@/i18n/words";
import type { Device, Group } from "./types";

/** The name a device goes by: the one given in FamilyFi, else UniFi's, else null. Its kind is guessed from it. */
export function knownDeviceName(device: Pick<Device, "hostname" | "name">): string | null {
  return device.name ?? device.hostname;
}

/** A device's name in a list: the one given in FamilyFi, else UniFi's, or "Unnamed device". */
export function deviceName(device: Pick<Device, "hostname" | "name">, words: Words = ENGLISH): string {
  return knownDeviceName(device) ?? words.t("devices.unnamed");
}

/** Devices by name, then MAC, as every device list sorts them. */
export function byDeviceName(a: Pick<Device, "hostname" | "name" | "mac">, b: Pick<Device, "hostname" | "name" | "mac">, words: Words = ENGLISH): number {
  return compareNames(words)(knownDeviceName(a) ?? a.mac, knownDeviceName(b) ?? b.mac);
}

/** The newest first, by when FamilyFi first saw them; devices an older server sent without one last, by name. */
export function byNewestDevice(
  a: Pick<Device, "hostname" | "name" | "mac" | "firstSeenAt">,
  b: Pick<Device, "hostname" | "name" | "mac" | "firstSeenAt">,
  words: Words = ENGLISH,
): number {
  const seen = (device: Pick<Device, "firstSeenAt">) => (device.firstSeenAt ? Date.parse(device.firstSeenAt) : Number.NEGATIVE_INFINITY);
  return seen(b) - seen(a) || byDeviceName(a, b, words);
}

/** The network a device is on, by name and VLAN. */
export function networkLabel(device: Device, networks: { id: string; name: string; vlanId: number }[], words: Words = ENGLISH) {
  const match = networks.find((network) => network.id === device.networkId);
  if (match) return words.t("devices.networkVlan", { network: match.name, vlan: match.vlanId });
  if (!device.inScope) return words.t("devices.networkUnmanaged");
  return device.networkId ?? words.t("devices.networkUnknown");
}

/**
 * The group a Devices link (`?assign=<group>`) asked devices for, when it still has none: only then
 * is it told it needs one. Every group's "Assign devices" link uses the same parameter.
 */
export function groupNeedingDevices(groups: Group[], devices: Pick<Device, "groupId">[], assign: string | null | undefined): Group | null {
  const group = groups.find((item) => item.id === assign);
  return group && !devices.some((device) => device.groupId === group.id) ? group : null;
}

/** What a group with no devices is told on the Devices list, opened with `?assign=<group>`. */
export function assignDevicesCopy({ name }: Pick<Group, "name">, { t }: Words = ENGLISH) {
  return {
    needsTitle: t("devices.needsTitle", { name }),
    needsBody: t("devices.needsBody", { name }),
  } as const;
}
