import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import {
  deviceBulkCopy,
  DEVICE_FILTERS,
  deviceJoinedLabel,
  deviceJoinedLine,
  deviceSuggestions,
  deviceFilterLabel,
  deviceGroupOptions,
  deviceOwner,
  deviceRemoveCopy,
  filterDevices,
  quarantineTitle,
  unassignedBadgeCount,
  unassignedCount,
} from "@/lib/device-list";
import type { Device, Group } from "@/lib/types";

const device = (over: Partial<Device>) =>
  ({ mac: "02:00:00:00:00:01", hostname: null, ip: null, groupId: null, assignment: "quarantined", inScope: true, networkId: null, ...over }) as Device;
const group = (over: Partial<Group>) => ({ id: "g1", name: "A child", kind: "family", ...over }) as Group;

const groups = [group({ id: "g1", name: "A child" }), group({ id: "g2", name: "Cameras", kind: "things" }), group({ id: "g3", name: "An adult" })];
const devices = [
  device({ mac: "02:00:00:00:00:03", hostname: "tablet", groupId: "g1", assignment: "assigned", ip: "10.0.30.7" }),
  device({ mac: "02:00:00:00:00:02", hostname: "camera", groupId: "g2", assignment: "assigned" }),
  device({ mac: "02:00:00:00:00:01" }),
  device({ mac: "02:00:00:00:00:04", hostname: "printer", inScope: false }),
];

describe("the Devices list", () => {
  it("filters by assignment and sorts by name, then MAC", () => {
    expect(filterDevices(devices, groups, "all", "", ENGLISH).map((item) => item.mac)).toEqual([
      "02:00:00:00:00:01",
      "02:00:00:00:00:02",
      "02:00:00:00:00:04",
      "02:00:00:00:00:03",
    ]);
    expect(filterDevices(devices, groups, "assigned", "", ENGLISH).map((item) => item.hostname)).toEqual(["camera", "tablet"]);
    expect(filterDevices(devices, groups, "loose", "", ENGLISH).map((item) => item.mac)).toEqual(["02:00:00:00:00:01", "02:00:00:00:00:04"]);
  });

  it("searches the name, MAC, IP and group, ignoring case and spaces around the query", () => {
    expect(filterDevices(devices, groups, "all", " TAB ", ENGLISH).map((item) => item.hostname)).toEqual(["tablet"]);
    expect(filterDevices(devices, groups, "all", "00:02", ENGLISH).map((item) => item.hostname)).toEqual(["camera"]);
    expect(filterDevices(devices, groups, "all", "10.0.30", ENGLISH).map((item) => item.hostname)).toEqual(["tablet"]);
    expect(filterDevices(devices, groups, "all", "cameras", ENGLISH).map((item) => item.hostname)).toEqual(["camera"]);
    expect(filterDevices(devices, groups, "assigned", "unassigned", ENGLISH)).toEqual([]);
    expect(filterDevices(devices, groups, "all", "unassigned", ENGLISH)).toHaveLength(2);
  });

  it("finds a device's group", () => {
    expect(deviceOwner(devices[0]!, groups)?.name).toBe("A child");
    expect(deviceOwner(devices[2]!, groups)).toBeNull();
  });

  it("counts every Unassigned device in the filter, but only managed ones in the badge", () => {
    expect(unassignedCount(devices)).toBe(2);
    expect(unassignedBadgeCount(devices)).toBe(1);
    const loose = DEVICE_FILTERS.find((item) => item.id === "loose")!;
    expect(deviceFilterLabel(loose, devices, ENGLISH)).toBe("Unassigned · 2");
    expect(deviceFilterLabel(loose, [], ENGLISH)).toBe("Unassigned");
    expect(deviceFilterLabel(DEVICE_FILTERS[0], devices, ENGLISH)).toBe("Everything");
  });

  it("offers Unassigned, then family groups, then things groups", () => {
    expect(deviceGroupOptions(groups, ENGLISH)).toEqual([
      { value: "", label: "Unassigned" },
      { value: "g1", label: "A child" },
      { value: "g3", label: "An adult" },
      { value: "g2", label: "Cameras (group)" },
    ]);
  });

  it("names quarantine's state, warning when it is off", () => {
    expect(quarantineTitle(true, undefined, ENGLISH)).toBe("Quarantine unassigned devices");
    expect(quarantineTitle(false, undefined, ENGLISH)).toMatch(/^Quarantine is off/);
    expect(quarantineTitle(true, true, ENGLISH)).toMatch(/^Quarantine is paused/);
  });

  it("names a device's removal by its name and MAC", () => {
    expect(deviceRemoveCopy(device({ hostname: "tablet", mac: "02:00:00:00:00:0a" }), undefined, ENGLISH).label).toBe("Delete tablet (02:00:00:00:00:0A)");
    expect(deviceRemoveCopy(device({}), undefined, ENGLISH).title).toBe("Remove Unnamed device?");
    // Only quarantine keeps a returning device offline, so only then is that said.
    expect(deviceRemoveCopy(device({}), undefined, ENGLISH).message).toBe("FamilyFi forgets this device.");
    expect(deviceRemoveCopy(device({}), true, ENGLISH).message).toBe(
      "FamilyFi forgets this device. While it’s connected, it comes back unassigned and stays offline until you assign it.",
    );
  });
});

describe("putting many devices in a group", () => {
  const family = [group({ id: "emma", name: "Emma" }), group({ id: "leo", name: "Leo" }), group({ id: "jose", name: "Jose" }), group({ id: "rene", name: "René" }), group({ id: "tv", name: "TV", kind: "things" }), group({ id: "room", name: "Living Room", kind: "things" })];
  const loose = (mac: string, hostname: string | null, over: Partial<Device> = {}) => device({ mac, hostname, ...over });

  it("suggests a group whose name is a whole word of the device's name, ignoring case, dashes and a trailing 's", () => {
    const list = [
      loose("02:00:00:00:00:01", "Emmas-iPhone", { firstSeenAt: "2026-12-02T09:00:00Z" }),
      loose("02:00:00:00:00:02", "iPad (Emma)", { firstSeenAt: "2026-12-02T10:00:00Z" }),
      loose("02:00:00:00:00:03", "Emma’s MacBook Air", { firstSeenAt: "2026-12-01T10:00:00Z" }),
      loose("02:00:00:00:00:04", "Emmanuel-PC"),
      loose("02:00:00:00:00:05", "LEO_CHROMEBOOK"),
      loose("02:00:00:00:00:06", "Living-Room-TV"),
      loose("02:00:00:00:00:07", "Den TV"),
      loose("02:00:00:00:00:08", null),
      loose("02:00:00:00:00:09", "José-iPad"),
      loose("02:00:00:00:00:0a", "Ren-PC"),
    ];
    const suggestions = deviceSuggestions(list, family, ENGLISH);
    expect(suggestions.map((item) => [item.group.id, item.devices.map((entry) => entry.mac.slice(-2))])).toEqual([
      // Newest first.
      ["emma", ["02", "01", "03"]],
      ["leo", ["05"]],
      ["jose", ["09"]],
      ["tv", ["07"]],
    ]);
  });

  it("leaves out a device named for two groups, an assigned device, a renamed one by its old name, and the computer FamilyFi runs on", () => {
    const list = [
      loose("02:00:00:00:00:01", "Emma and Leo tablet"),
      loose("02:00:00:00:00:02", "Emma-iPhone", { assignment: "assigned", groupId: "emma" }),
      loose("02:00:00:00:00:03", "Emma-laptop", { runsFamilyFi: true }),
      loose("02:00:00:00:00:04", "Emma-phone", { name: "Kitchen iPad" }),
      loose("02:00:00:00:00:05", null, { name: "Leo’s Switch" }),
    ];
    expect(deviceSuggestions(list, family, ENGLISH).map((item) => [item.group.id, item.devices.map((entry) => entry.mac.slice(-2))])).toEqual([["leo", ["05"]]]);
  });

  it("lists Unassigned newest first, and every other filter by name", () => {
    const list = [
      loose("02:00:00:00:00:01", "alpha", { firstSeenAt: "2026-12-01T10:00:00Z" }),
      loose("02:00:00:00:00:02", "bravo", { firstSeenAt: "2026-12-02T10:00:00Z" }),
      loose("02:00:00:00:00:03", "charlie"),
    ];
    expect(filterDevices(list, family, "loose", "", ENGLISH).map((item) => item.hostname)).toEqual(["bravo", "alpha", "charlie"]);
    expect(filterDevices(list, family, "all", "", ENGLISH).map((item) => item.hostname)).toEqual(["alpha", "bravo", "charlie"]);
  });

  it("searches and names a device by the name given in FamilyFi, and UniFi's too", () => {
    const named = loose("02:00:00:00:00:01", "Unnamed-7F", { name: "Leo’s iPad" });
    expect(filterDevices([named], family, "all", "leo’s", ENGLISH).length).toBe(1);
    expect(filterDevices([named], family, "all", "7f", ENGLISH).length).toBe(1);
    expect(deviceRemoveCopy(named, undefined, ENGLISH).title).toBe("Remove Leo’s iPad?");
  });

  it("says when a device joined, and who made it", () => {
    const now = new Date("2026-12-02T12:00:00Z");
    const at = (minutes: number) => ({ firstSeenAt: new Date(now.getTime() - minutes * 60_000).toISOString() });
    expect(deviceJoinedLabel(at(0), now, ENGLISH)).toBe("Joined just now");
    expect(deviceJoinedLabel(at(1), now, ENGLISH)).toBe("Joined 1 minute ago");
    expect(deviceJoinedLabel(at(4), now, ENGLISH)).toBe("Joined 4 minutes ago");
    expect(deviceJoinedLabel(at(60), now, ENGLISH)).toBe("Joined 1 hour ago");
    expect(deviceJoinedLabel(at(60 * 30), now, ENGLISH)).toBe("Joined yesterday");
    expect(deviceJoinedLabel(at(60 * 24 * 3), now, ENGLISH)).toBe("Joined 3 days ago");
    expect(deviceJoinedLabel({}, now, ENGLISH)).toBeNull();
    expect(deviceJoinedLine({ ...at(4), manufacturer: "Apple" }, now, ENGLISH)).toBe("Joined 4 minutes ago · Apple");
    expect(deviceJoinedLine({ manufacturer: null }, now, ENGLISH)).toBeNull();
  });

  it("words a suggestion for a person and for things", () => {
    expect(deviceBulkCopy(ENGLISH).suggestionTitle({ name: "Emma", kind: "family" }, 3)).toBe("Looks like Emma’s · 3 devices");
    expect(deviceBulkCopy(ENGLISH).suggestionTitle({ name: "TV", kind: "things" }, 1)).toBe("Looks like the TV group · 1 device");
    expect(deviceBulkCopy(ENGLISH).suggestionBody({ name: "TV" }, 1)).toBe("Its name has “TV” in it.");
    expect(deviceBulkCopy(ENGLISH).put(2, { name: "Leo" })).toBe("Put 2 in Leo");
    expect(deviceBulkCopy(ENGLISH).put(2, null)).toBe("Put 2 in a group");
  });
});
