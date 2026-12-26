import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { createWords, type Words } from "@/i18n/words";
import { assignDevicesCopy, deviceName, networkLabel } from "@/lib/device-assign";
import { deviceHeaderActions, deviceStatus, endsInS } from "@/lib/device-actions";
import { applyDeviceSheet, deviceSheet, runDeviceHeaderAction } from "@/lib/device-block-writes";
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
import { cardNoteLine, deviceKindLabel } from "@/lib/display";
import type { GroupPauseSheetTarget } from "@/lib/group-pause-sheet";
import type { HouseholdStore, MutateOptions } from "@/lib/household-store";
import type { Rule } from "@/lib/rules";
import type { Device, DeviceOverride, Group } from "@/lib/types";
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

describe("one device's block in words", () => {
  const NY = "America/New_York"; // 2 PM
  const nick = { accountId: "a1", name: "Nick" };
  const OFF = { active: false, until: null, by: null };
  const FOUR = "2026-07-29T20:00:00.000Z";
  const group = (name: string, more: Partial<Group> = {}): Group => ({ id: "g1", kind: "family", name, monogram: null, familyRole: "child", deviceCount: 3, suspension: OFF, allowance: OFF, internetRuleIds: [], dohOverrideUrl: null, access: "available", ...more });
  const video = () =>
    ({ id: "r1", name: "Video", kind: "filter", scope: "group", groupIds: ["g1"], enabled: true, pause: OFF, groupPauses: [], mode: "always", windows: [], useGeneratedName: false, policyNames: [], builtIn: null }) as unknown as Rule;
  const row = (ruleId: string, kind: DeviceOverride["kind"]): DeviceOverride => ({ ruleId, kind, until: FOUR, by: nick });
  const ipad = (...overrides: DeviceOverride[]) => device({ name: ODD, groupId: "g1", assignment: "assigned", ...(overrides.length ? { overrides } : {}) });
  const paused = { suspension: { active: true, until: FOUR, by: nick } };
  const block: DeviceOverride = row("internet", "block");
  const targets: GroupPauseSheetTarget[] = (["pause", "extend"] as const).flatMap((mode) => [{ kind: "block", mode }, { kind: "unblock", mode }, { kind: "rule", ruleIds: ["r1"], name: "Video", mode, wording: "unblock" }] as GroupPauseSheetTarget[]);

  /** What each write's notice and its button say. */
  function recorder() {
    const said: string[] = [];
    const mutate = (async (_run: unknown, { feedback }: MutateOptions = {}) => {
      if (feedback) said.push(feedback.notice!, ...(feedback.action ? [feedback.action.label] : []));
    }) as unknown as HouseholdStore["mutate"];
    return { said, mutate };
  }

  it("says each note whole, for a name and for one that ends in s", () => {
    const onBreak: Partial<Group> = { suspension: { active: false, until: null, by: nick, resumesAt: FOUR }, allowance: { active: true, until: FOUR, by: nick } };
    const now: Rule = { ...video(), mode: "scheduled", windows: [{ id: "w1", name: "", days: [0, 1, 2, 3, 4, 5, 6], start: "13:00", end: "17:00" }] };
    const notes = (name: string, whose: string) => {
      const note = (one: Device, more: Partial<Group> = {}, rules: Rule[] = []) => deviceStatus(one, group(name, more), rules, NY, NOW, ENGLISH).note;
      expect([
        note(ipad(), { deviceCount: 1 }),
        note(ipad(block)),
        note(ipad(), paused),
        note(ipad(row("internet", "allow")), paused),
        note(ipad(), onBreak),
        note(ipad(), {}, [now]),
        note(ipad(row("r1", "pause")), {}, [video()]),
        note(ipad()),
      ]).toEqual([
        `Follows ${whose} rules`,
        `Only this device. The rest of ${whose} devices aren’t blocked`,
        `Blocked with the rest of ${whose} devices`,
        `The rest of ${whose} devices are still blocked`,
        `Unblocked with the rest of ${whose} devices`,
        `Limited with the rest of ${whose} devices`,
        `Only this device. The rest of ${whose} devices still follow every rule`,
        `Not blocked. Follows ${whose} rules`,
      ]);
    };
    notes("Cassie", "Cassie’s");
    notes("Games", "Games’");
    notes(ODD, `${ODD}’s`);
    expect(["Cassie", "Games", "CHRIS", ""].map(endsInS)).toEqual([false, true, true, false]);
  });

  it("says when its group's block ends, and that the rest stay", () => {
    for (const [name, whose] of [["Cassie", "Cassie’s"], ["Games", "Games’"]] as const) {
      const sheet = deviceSheet(ipad(), group(name, paused), [], { kind: "unblock", mode: "pause" }, NY, NOW, null, ENGLISH);
      expect(sheet.title).toBe(`Unblock ${ODD}?`);
      expect(sheet.options[0]!.note).toBe(`when ${whose} block ends`);
      expect(sheet.body).toBe(`Only this device is unblocked. The rest of ${whose} devices stay as they are. For… and Until… lift every rule for it for that time, except ones that always block a category, app or website.`);
    }
  });

  it("counts the devices that differ from their group", () => {
    const three = [ipad(block), ...["02", "03"].map((end) => ({ ...ipad(row("internet", "allow")), mac: `02:00:00:00:00:${end}` }))];
    const line = (devices: Device[], deviceCount = devices.length) => cardNoteLine(group("Cassie", { deviceCount, ...paused }), [], devices, NOW, (one) => (one.mac.endsWith("01") ? "blocked" : "unblocked"), ENGLISH);
    expect([line(three.slice(1)), line(three.slice(1, 2))]).toEqual(["2 devices, 2 unblocked", "1 device, 1 unblocked"]);
    const apart = (deviceCount: number) => cardNoteLine(group("Cassie", { deviceCount }), [], three, NOW, (one) => (one.mac.endsWith("01") ? "blocked" : "unblocked"), ENGLISH);
    expect([apart(1), apart(3)]).toEqual(["1 device, 1 blocked, 2 unblocked", "3 devices, 1 blocked, 2 unblocked"]);
  });

  it("takes every word of its button, sheets and notices from the language files", async () => {
    const all = async (words: Words) => {
      const { said, mutate } = recorder();
      for (const more of [{}, paused, { kind: "things" as const }]) {
        for (const one of [ipad(), ipad(block), ipad(row("internet", "allow")), ipad(row("r1", "pause"))]) {
          const of = group("Games", more);
          const { action, more: chevron, menu } = deviceHeaderActions(one, of, [video()], NY, NOW, words);
          said.push(deviceStatus(one, of, [video()], NY, NOW, words).note, ...[action, chevron, ...menu].flatMap((item) => (item ? [item.label] : [])));
          for (const target of targets) {
            const sheet = deviceSheet(one, of, [video()], target, NY, NOW, { kind: "for", minutes: 90 }, words);
            said.push(sheet.title, sheet.body, ...sheet.choices.flatMap((choice) => [choice.label, choice.note]));
            for (const option of sheet.options) await applyDeviceSheet(mutate, one, of, target, option.request, NY, NOW, words);
          }
        }
      }
      await runDeviceHeaderAction(mutate, ipad(row("r1", "pause")), "resumeRule", "r1", "Video", NOW, words);
      return said.filter(Boolean);
    };
    const [marked, english] = [await all(MARKED), await all(ENGLISH)];
    expect(marked.map(unmarked)).toEqual(english);
    expect(marked.map(outsideMarks).filter((rest) => /[a-z]/i.test(rest))).toEqual([]);
  });
});
