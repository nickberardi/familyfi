import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { assignDevicesCopy, byDeviceName, groupNeedingDevices, deviceName, networkLabel } from "@/lib/device-assign";
import type { Device, Group } from "@/lib/types";

const device = (over: Partial<Device>) => ({ mac: "02:00:00:00:00:01", hostname: null, assignment: "quarantined", inScope: true, networkId: null, ...over }) as Device;

describe("device assignment", () => {
  it("sorts devices by name, then MAC", () => {
    const list = [
      device({ mac: "02:00:00:00:00:03", hostname: "tablet" }),
      device({ mac: "02:00:00:00:00:01" }),
      device({ mac: "02:00:00:00:00:04", hostname: "laptop" }),
    ].sort((a, b) => byDeviceName(a, b, ENGLISH));
    expect(list.map((item) => item.mac)).toEqual(["02:00:00:00:00:01", "02:00:00:00:00:04", "02:00:00:00:00:03"]);
    expect(deviceName(list[0]!, ENGLISH)).toBe("Unnamed device");
  });

  it("tells a group it needs devices only while it has none", () => {
    const groups = [{ id: "tv", name: "TV" }, { id: "cassie", name: "Cassie" }] as Group[];
    const devices = [device({ groupId: "tv", assignment: "assigned" }), device({ mac: "02:00:00:00:00:02", groupId: null })];
    expect(groupNeedingDevices(groups, devices, "tv")).toBeNull();
    expect(groupNeedingDevices(groups, devices, "cassie")?.name).toBe("Cassie");
    expect(groupNeedingDevices(groups, devices, "gone")).toBeNull();
    expect(groupNeedingDevices(groups, devices, null)).toBeNull();
  });

  it("names a device's network", () => {
    const networks = [{ id: "n1", name: "Kids", vlanId: 30 }];
    expect(networkLabel(device({ networkId: "n1" }), networks, ENGLISH)).toBe("Kids (VLAN 30)");
    expect(networkLabel(device({ inScope: false }), networks, ENGLISH)).toBe("On a network FamilyFi doesn’t manage");
    expect(networkLabel(device({}), networks, ENGLISH)).toBe("Unknown network");
  });

  it("tells a group with no devices why it needs one", () => {
    expect(assignDevicesCopy({ name: "A child" }, ENGLISH)).toMatchObject({
      needsTitle: "A child needs devices",
      needsBody: "A child has no assigned devices, so its rules can’t apply yet. Assign an unassigned device below.",
    });
  });
});
