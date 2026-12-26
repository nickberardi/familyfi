import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { matchesDeviceSearch } from "@/lib/device-list";
import { meCandidates, meChooseCopy, meDeviceChoices, pairedAppCopy, pairedAppIcon, pairedAppLocked, pairedAppMark } from "@/lib/paired-app";
import type { Device } from "@/lib/types";

const NOW = new Date("2026-12-02T12:00:00Z");

function device(over: Partial<Device>): Device {
  return {
    mac: "02:00:00:00:00:01",
    hostname: null,
    ip: null,
    groupId: null,
    assignment: "quarantined",
    presence: "online",
    presenceCheckedAt: NOW.toISOString(),
    ...over,
  } as Device;
}

describe("paired apps on Devices", () => {
  it("names the app and who it is for", () => {
    expect(pairedAppMark({ clientType: "me", person: "Emma" }, ENGLISH)).toBe("FamilyFi Me · Emma");
    expect(pairedAppMark({ clientType: "me-watch", person: "Emma" }, ENGLISH)).toBe("FamilyFi Me Watch · Emma");
    expect(pairedAppMark({ clientType: "app", person: "Sam" }, ENGLISH)).toBe("FamilyFi app · Sam");
    expect(pairedAppMark({ clientType: "app-watch" }, ENGLISH)).toBe("FamilyFi Watch");
    expect(pairedAppMark({ clientType: "home-assistant" }, ENGLISH)).toBe("Home Assistant");
    expect(pairedAppMark({ clientType: "me-tv", person: "TV" }, ENGLISH)).toBe("FamilyFi Me · TV");
    expect(pairedAppIcon({ clientType: "me-tv" })).toBe("television");
  });

  it("says a TV stays in its Things group, in words for a TV rather than a person", () => {
    const copy = pairedAppCopy("me-tv", ENGLISH);
    expect(copy.title("Living Room Apple TV", "TV")).toBe("Living Room Apple TV stays in TV");
    expect(copy.ask("TV")).toBe("Move this TV out of TV?");
    expect(copy.notTheirsAction).toBe("Not this TV");
    expect(copy.moveTo).toBe(pairedAppCopy("me", ENGLISH).moveTo);
  });

  it("locks Belongs to only while the device is in its person's group", () => {
    const app = { id: "p", clientType: "me", displayName: "Emma's iPhone", groupId: "g-emma", person: "Emma" };
    expect(pairedAppLocked(device({ groupId: "g-emma", pairedApp: app }))).toBe(true);
    expect(pairedAppLocked(device({ groupId: "g-tv", pairedApp: app }))).toBe(false);
    expect(pairedAppLocked(device({ groupId: "g-ha", pairedApp: { id: "h", clientType: "home-assistant", displayName: "Home Assistant" } }))).toBe(false);
  });

  it("finds a device by the app it runs", () => {
    const phone = device({ hostname: "iPhone", pairedApp: { id: "p", clientType: "me", displayName: "x", person: "Emma" } });
    expect(matchesDeviceSearch(phone, "familyfi me", undefined, ENGLISH)).toBe(true);
    expect(matchesDeviceSearch(phone, "home assistant", undefined, ENGLISH)).toBe(false);
  });

  it("offers the devices on now in no group, phones first, never one another app runs on", () => {
    const list = meCandidates(
      [
        device({ mac: "a", hostname: "Living-Room-TV" }),
        device({ mac: "b", hostname: "Galaxy-S25" }),
        device({ mac: "c", hostname: "iPhone" }),
        device({ mac: "d", hostname: "iPhone-2", groupId: "g" }),
        device({ mac: "e", hostname: "iPhone-3", pairedApp: { id: "p", clientType: "app", displayName: "x" } }),
        device({ mac: "f", hostname: "iPhone-4", presence: "offline" }),
      ],
      NOW, ENGLISH,
    );
    expect(list.map((item) => item.mac)).toEqual(["b", "c", "a"]);
  });

  it("offers, from Checkup, the devices in the child's group first, on or off, then in no group, never another group's", () => {
    const list = meDeviceChoices(
      [
        device({ mac: "a", hostname: "Living-Room-TV" }),
        device({ mac: "b", hostname: "Galaxy-S25" }),
        device({ mac: "c", hostname: "iPad", groupId: "g-emma" }),
        device({ mac: "d", hostname: "iPhone-2", groupId: "g-tv" }),
        device({ mac: "e", hostname: "iPhone-3", groupId: "g-emma", pairedApp: { id: "p", clientType: "app", displayName: "x" } }),
        device({ mac: "f", hostname: "iPhone-4", groupId: "g-emma", presence: "offline" }),
        device({ mac: "g", hostname: "Server", runsFamilyFi: true }),
      ],
      "g-emma", ENGLISH,
    );
    // Offline devices are offered too: the phone may be away or asleep when the parent chooses it.
    expect(list.map((item) => item.mac)).toEqual(["c", "f", "b", "a"]);
    // Named as it was paired: it may be a tablet.
    expect(meChooseCopy("Emma’s iPad", "Emma", ENGLISH).title).toBe("Which device is Emma’s iPad?");
  });
});
