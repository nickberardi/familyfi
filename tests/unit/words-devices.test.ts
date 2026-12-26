import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { createWords, type Words } from "@/i18n/words";
import { assignDevicesCopy, deviceName, networkLabel } from "@/lib/device-assign";
import { deviceDetail } from "@/lib/device-detail";
import {
  DEVICE_FILTERS,
  deviceBulkCopy,
  deviceFilterLabel,
  deviceGroupLabel,
  deviceGroupOptions,
  deviceJoinedLine,
  deviceRemoveCopy,
  devicesCopy,
  deviceSuggestions,
  familyfiCandidates,
  familyfiComputerCopy,
  filterDevices,
  quarantineTitle,
  quarantineTurnOnCopy,
} from "@/lib/device-list";
import { presenceSummary } from "@/lib/device-presence";
import { deviceKindLabel } from "@/lib/display";
import type { Device } from "@/lib/types";
import { tableFor } from "@/i18n/tables";
import { MARKED, outsideMarks, strings, unmarked } from "../helpers/marked-words";

const NOW = new Date("2026-07-29T18:00:00.000Z");
const ODD = "{{count}} & 50%";

function device(overrides: Partial<Device> = {}): Device {
  return {
    mac: "02:00:00:00:00:01",
    ip: "192.0.2.10",
    hostname: "iPad",
    name: null,
    assignment: "quarantined",
    inScope: true,
    groupId: null,
    presence: "online",
    presenceCheckedAt: "2026-07-29T17:59:30.000Z",
    lastSeenAt: "2026-07-29T17:59:30.000Z",
    firstSeenAt: "2026-07-29T17:50:00.000Z",
    connectionType: "WIRELESS",
    manufacturer: null,
    ...overrides,
  } as Device;
}

/** Everything a list of copy says, its functions called with `...args`. */
const said = (copy: object, ...args: unknown[]) => strings(Object.values(copy).map((item) => (typeof item === "function" ? item(...args) : item)));

describe("devices in words", () => {
  it("counts no devices, one and two", () => {
    const joined = [1, 2].map((minutes) => deviceJoinedLine(device({ firstSeenAt: new Date(NOW.getTime() - minutes * 60_000).toISOString() }), NOW, ENGLISH));
    expect(joined).toEqual(["Joined 1 minute ago", "Joined 2 minutes ago"]);
    expect([0, 1, 2].map((count) => ENGLISH.t("devices.count", { count }))).toEqual(["0 devices", "1 device", "2 devices"]);
    expect([0, 1, 2].map((count) => deviceBulkCopy(ENGLISH).menuTitle(count))).toEqual(["Put 0 devices in", "Put 1 device in", "Put 2 devices in"]);
  });

  it("asks about one device going offline and two", () => {
    const two = [device({ name: "iPad" }), device({ name: "Kindle", mac: "02:00:00:00:00:02" })];
    expect(quarantineTurnOnCopy([], ENGLISH)).toBeNull();
    expect(quarantineTurnOnCopy(two.slice(0, 1), ENGLISH)?.message).toContain("1 device isn’t in a group yet, so it goes offline as soon as quarantine is on: iPad.");
    expect(quarantineTurnOnCopy(two, ENGLISH)?.message).toContain("2 devices aren’t in a group yet, so they go offline as soon as quarantine is on: ");
  });

  it("shows a name as it was typed, whatever is in it", () => {
    expect(deviceName(device({ name: ODD }), ENGLISH)).toBe(ODD);
    expect(deviceGroupLabel(device({ name: ODD }), ENGLISH)).toBe(`Group for ${ODD}`);
    expect(deviceRemoveCopy(device({ name: ODD }), undefined, ENGLISH).title).toBe(`Remove ${ODD}?`);
    expect(deviceBulkCopy(ENGLISH).put(2, { name: ODD })).toBe(`Put 2 in ${ODD}`);
    expect(assignDevicesCopy({ name: ODD }, ENGLISH).needsTitle).toBe(`${ODD} needs devices`);
    expect(deviceGroupOptions([{ id: "g", name: ODD, kind: "things" }], ENGLISH).at(-1)?.label).toBe(`${ODD} (group)`);
  });

  it("sorts and searches in the language given", () => {
    const table = tableFor("en");
    const swedish = createWords("sv", { ...table, devices: { ...table.devices, unassigned: "Fri" } });
    const list = [device({ hostname: "Zoe’s Mac" }), device({ hostname: "Östen", mac: "02:00:00:00:00:02" })];
    const names = (words = ENGLISH, query = "") => filterDevices(list, [], "all", query, words).map((item) => item.hostname);
    expect(names()).toEqual(["Östen", "Zoe’s Mac"]);
    expect(names(swedish)).toEqual(["Zoe’s Mac", "Östen"]);
    expect(names(ENGLISH, "unassigned")).toHaveLength(2);
    expect(names(swedish, "fri")).toHaveLength(2);
    expect(names(swedish, "unassigned")).toHaveLength(0);
    const loose = [device({ name: "Emma Zebra" }), device({ name: "Emma Östen", mac: "02:00:00:00:00:02" })];
    const suggested = (words: Words) => deviceSuggestions(loose, [{ id: "g", name: "Emma", kind: "family" }], words).map((item) => item.devices.map((each) => each.name));
    expect(suggested(ENGLISH)).toEqual([["Emma Östen", "Emma Zebra"]]);
    expect(suggested(swedish)).toEqual([["Emma Zebra", "Emma Östen"]]);
    expect(familyfiCandidates(list, NOW, swedish).map((item) => item.hostname)).toEqual(familyfiCandidates(list, NOW, ENGLISH).map((item) => item.hostname).reverse());
  });

  it("takes every word from the language files", () => {
    const network = { id: "n", name: "Kids", vlanId: 30 };
    const group = { id: "g", name: "Emma", kind: "family" as const };
    const all = (words = ENGLISH) => [
      ...DEVICE_FILTERS.map((filter) => deviceFilterLabel(filter, [device()], words)),
      ...said(devicesCopy(words), ""),
      ...said(familyfiComputerCopy(words), "iPad", "Emma"),
      ...strings([deviceBulkCopy(words).suggestionTitle(group, 2), deviceBulkCopy(words).suggestionBody(group, 2), deviceBulkCopy(words).put(1, null), deviceBulkCopy(words).selectAll]),
      ...[quarantineTitle(true, false, words), quarantineTitle(true, true, words), quarantineTitle(false, false, words)],
      ...strings(quarantineTurnOnCopy([device(), device({ hostname: null, runsFamilyFi: true, mac: "02:00:00:00:00:03" })], words)),
      ...strings({ ...deviceRemoveCopy(device(), true, words) }),
      ...[deviceKindLabel("iPad", words), deviceKindLabel("LG TV", words), networkLabel(device({ inScope: false }), [network], words)],
      ...(["online", "offline", "unknown"] as const).map((presence) => presenceSummary(device({ presence }), "America/New_York", NOW, words)),
      ...deviceDetail(device(), null, [network], "America/New_York", NOW, words).sections.flatMap((section) => [section.title, ...section.rows.map((row) => row.label)]),
    ];
    const marked = all(MARKED);
    expect(marked.map(unmarked)).toEqual(all());
    // What is left is punctuation, and the count beside a filter.
    expect(marked.map(outsideMarks).filter((rest) => /[a-z]/i.test(rest))).toEqual([]);
  });
});
