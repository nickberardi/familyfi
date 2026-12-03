import type { HouseArea } from "@/lib/house-area";
import type { Rule } from "@/lib/rules";
import type { HouseholdSetup } from "@/lib/setup-step-ids";
import type { Account, Device, Group, UnifiSettings } from "@/lib/types";

export type HouseholdLists = {
  groups: Group[];
  devices: Device[];
};

export type HouseholdPublic = {
  displayName?: string;
  timezone: string;
  revision: number;
  quarantineEnforced: boolean;
  quarantineObservedEnabled: boolean | null;
  quarantinePolicyCount: number;
  /** Phone alerts through the push relay; servers before API 1.4.0 leave it out. */
  alertsRelay?: boolean;
  /** Devices finding this home through FamilyFi's lookup service; servers before it leave it out. */
  routeLookup?: boolean;
  /** How long a child's ask waits for an answer, and how long after Not now before they can ask again; servers before asks leave them out. */
  askTimeoutMinutes?: number;
  askWaitMinutes?: number;
  /** How long before a block FamilyFi Me's heads-up comes, and how early they can ask; 0 is off. Servers before API 2.1.0 leave it out. */
  askAheadMinutes?: number;
  /** The house's area, for telling which of a family's houses a phone is at; null until set. Older servers, and devices other than a browser or the full app, leave it out. */
  area?: HouseArea | null;
  /** The house's Wi-Fi names, read from its gateway; left out like `area`. */
  wifiNames?: string[];
  /** Where the UniFi console's map puts the house, offered to fill `area` in; left out where FamilyFi couldn't read it, and like `area`. */
  consoleArea?: HouseArea;
  /** The computer FamilyFi runs on; left out until FamilyFi knows anything about it, and by older servers. */
  familyfiComputer?: FamilyfiComputer;
  /** The UniFi console's own time zone, offered beside `timezone` in Settings; left out where FamilyFi couldn't read it. */
  consoleTimezone?: string;
  /** Setup's steps and where each stands; left out for agents, in the demo, and by older servers. */
  setup?: HouseholdSetup;
};

/**
 * The computer FamilyFi runs on, and how FamilyFi knows it: recorded at install, found from the
 * address FamilyFi is opened at, or chosen by an administrator (`mac` null: it isn't a device
 * FamilyFi sees). `notice` is there until Devices' note about it is read.
 */
export type FamilyfiComputer = {
  mac: string | null;
  source: "install" | "address" | "chosen";
  notice?: { movedFromGroup?: string };
};

export type MutationPayload = {
  change?: { changeId: string; revision?: number };
  group?: Group;
  device?: Device;
  household?: HouseholdPublic;
  account?: Account;
  unifi?: UnifiSettings;
  rule?: Rule;
  /** Several rules a write changed together, such as a group's unblock. */
  rules?: Rule[];
  removedGroupId?: string;
  removedRuleId?: string;
};

export function upsertGroup(groups: Group[], group: Group): Group[] {
  const index = groups.findIndex((item) => item.id === group.id);
  if (index === -1) return [...groups, group];
  const next = groups.slice();
  next[index] = group;
  return next;
}

export function upsertDevice(devices: Device[], device: Device): Device[] {
  const index = devices.findIndex((item) => item.mac === device.mac);
  if (index === -1) return [...devices, device];
  const next = devices.slice();
  next[index] = device;
  return next;
}

function shiftDeviceCount(
  groups: Group[],
  fromId: string | null,
  toId: string | null,
): Group[] {
  if (fromId === toId) return groups;
  return groups.map((group) => {
    let count = group.deviceCount;
    if (fromId && group.id === fromId) count = Math.max(0, count - 1);
    if (toId && group.id === toId) count += 1;
    return count === group.deviceCount
      ? group
      : { ...group, deviceCount: count };
  });
}

export function assignDeviceLocally(
  state: HouseholdLists,
  mac: string,
  groupId: string | null,
): HouseholdLists {
  const current = state.devices.find((device) => device.mac === mac);
  const previousGroupId = current?.groupId ?? null;
  const devices = state.devices.map((device) =>
    device.mac === mac
      ? {
          ...device,
          groupId,
          assignment: groupId
            ? ("assigned" as const)
            : ("quarantined" as const),
        }
      : device,
  );
  return {
    groups: shiftDeviceCount(state.groups, previousGroupId, groupId),
    devices,
  };
}

/** The computer FamilyFi runs on, marked at once: out of its group, and the one before it back to Unassigned. */
export function markFamilyfiComputerLocally(state: HouseholdLists, mac: string | null): HouseholdLists {
  let groups = state.groups;
  const devices = state.devices.map((device) => {
    if (device.mac !== mac) {
      if (!device.runsFamilyFi) return device;
      const rest: Device = { ...device };
      delete rest.runsFamilyFi;
      return rest;
    }
    groups = shiftDeviceCount(groups, device.groupId, null);
    return { ...device, groupId: null, assignment: "quarantined" as const, runsFamilyFi: true as const };
  });
  return { groups, devices };
}

/** A device's name in FamilyFi, changed at once; null goes back to UniFi's. */
export function renameDeviceLocally(state: HouseholdLists, mac: string, name: string | null): HouseholdLists {
  return {
    ...state,
    devices: state.devices.map((device) => {
      if (device.mac !== mac) return device;
      const next = { ...device };
      delete next.name;
      return name ? { ...next, name } : next;
    }),
  };
}

export function removeDeviceLocally(
  state: HouseholdLists,
  mac: string,
): HouseholdLists {
  const current = state.devices.find((device) => device.mac === mac);
  if (!current) return state;
  return {
    groups: shiftDeviceCount(state.groups, current.groupId, null),
    devices: state.devices.filter((device) => device.mac !== mac),
  };
}

export function removeGroupLocally(
  state: HouseholdLists,
  groupId: string,
): HouseholdLists {
  return {
    groups: state.groups.filter((group) => group.id !== groupId),
    devices: state.devices.map((device) =>
      device.groupId === groupId
        ? { ...device, groupId: null, assignment: "quarantined" }
        : device,
    ),
  };
}

export function asMutationPayload(value: unknown): MutationPayload {
  if (!value || typeof value !== "object") return {};
  return value as MutationPayload;
}

export function applyMutationResult(
  state: HouseholdLists,
  result: MutationPayload,
): HouseholdLists {
  let next = state;
  if (result.removedGroupId)
    next = removeGroupLocally(next, result.removedGroupId);
  if (result.device) {
    const device = result.device;
    const previous = next.devices.find((item) => item.mac === device.mac);
    next = {
      groups: shiftDeviceCount(
        next.groups,
        previous?.groupId ?? null,
        device.groupId,
      ),
      devices: upsertDevice(next.devices, device),
    };
  }
  if (result.group)
    next = { ...next, groups: upsertGroup(next.groups, result.group) };
  return next;
}

/** The household's time zone, or New York's before the household has loaded. */
export function householdTimezone(
  household: Pick<HouseholdPublic, "timezone"> | null,
): string {
  return household?.timezone ?? "America/New_York";
}
