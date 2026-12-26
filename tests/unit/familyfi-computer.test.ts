import { AssignmentState, GroupKind, RuleKind, RuleMode, RuleScope } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { checkupCopy, runChecks, type CheckupInputs } from "@/lib/checkup";
import { familyfiCandidates, filterDevices, matchesDeviceSearch, quarantineTurnOnCopy } from "@/lib/device-list";
import { installedHostMac, policyNamesMac } from "@/server/familyfi-computer";
import { planPolicies } from "@/server/unifi/plan";
import { planRulePolicies, type PlanRule } from "@/server/unifi/plan-rules";

const FAMILYFI = "02:00:00:00:01:14";
const OTHER = "02:00:00:00:00:01";

const rule = (patch: Partial<PlanRule>): PlanRule => ({
  id: "r1",
  name: "Rule",
  useGeneratedName: false,
  kind: "internet",
  scope: RuleScope.group,
  groupIds: ["g1"],
  networkIds: [],
  targetIds: [],
  domains: [],
  enabled: true,
  paused: false,
  system: false,
  liftedGroupIds: [],
  liftedMacs: [],
  blockedMacs: [],
  mode: RuleMode.always,
  windows: [],
  ...patch,
});

describe("the computer FamilyFi runs on", () => {
  it("knows a policy on the gateway that still names it, which sync never keeps as it is", () => {
    const policy = (macAddresses: string[]) => ({ source: { zoneId: "z", trafficFilter: { type: "MAC_ADDRESS", macAddressFilter: { macAddresses } } } }) as never;
    expect(policyNamesMac(policy([OTHER, FAMILYFI.toUpperCase()]), FAMILYFI)).toBe(true);
    expect(policyNamesMac(policy([OTHER]), FAMILYFI)).toBe(false);
    expect(policyNamesMac(policy([FAMILYFI]), null)).toBe(false);
    expect(policyNamesMac(undefined, FAMILYFI)).toBe(false);
  });

  it("reads FAMILYFI_HOST_MAC in any common spelling, and ignores one that isn't a MAC address", () => {
    expect(installedHostMac({ FAMILYFI_HOST_MAC: "02-00-00-00-01-14" })).toBe(FAMILYFI);
    expect(installedHostMac({ FAMILYFI_HOST_MAC: " 02:00:00:00:01:14\n" })).toBe(FAMILYFI);
    expect(installedHostMac({ FAMILYFI_HOST_MAC: "" })).toBeNull();
    expect(installedHostMac({ FAMILYFI_HOST_MAC: "eth0" })).toBeNull();
    expect(installedHostMac({})).toBeNull();
  });

  it("is never quarantined, while every other unassigned device is", () => {
    const { policies } = planPolicies({
      installId: "default",
      destinationZoneId: "ext",
      groups: [],
      devices: [FAMILYFI, OTHER].map((mac) => ({ mac, assignment: AssignmentState.quarantined, groupId: null, zoneId: "zone-1", inScope: true })),
      quarantineEnforced: true,
      familyfiMac: FAMILYFI,
    });
    expect(policies.flatMap((policy) => policy.macAddresses)).toEqual([OTHER]);
  });

  it("is in no rule's policy, even when a group still holds it", () => {
    const { policies } = planRulePolicies({
      destinationZoneId: "ext",
      groups: [{ id: "g1", kind: GroupKind.things }],
      devices: [FAMILYFI, OTHER].map((mac) => ({ mac, assignment: AssignmentState.assigned, groupId: "g1", zoneId: "zone-1", inScope: true })),
      rules: [rule({}), rule({ id: "r2", kind: "category", targetIds: [4], mode: RuleMode.scheduled, windows: [{ id: "w1", position: 0, name: "Bedtime", days: [1], start: "21:00", end: "07:00" }] })],
      familyfiMac: FAMILYFI,
    });
    expect(policies.length).toBe(2);
    for (const policy of policies) expect(policy.macAddresses).toEqual([OTHER]);
  });

  it("leaves a rule with no other device without policies", () => {
    const { policies } = planRulePolicies({
      destinationZoneId: "ext",
      groups: [{ id: "g1", kind: GroupKind.things }],
      devices: [{ mac: FAMILYFI, assignment: AssignmentState.assigned, groupId: "g1", zoneId: "zone-1", inScope: true }],
      rules: [rule({})],
      familyfiMac: FAMILYFI,
    });
    expect(policies).toEqual([]);
  });

  it("is still covered by a rule on its whole network, which can't leave one device out", () => {
    const { policies } = planRulePolicies({
      destinationZoneId: "ext",
      groups: [],
      devices: [],
      networks: [{ id: "net-1", name: "Home", zoneId: "zone-1" }],
      rules: [rule({ kind: "category", targetIds: [4], scope: RuleScope.network, groupIds: [], networkIds: ["net-1"] })],
      familyfiMac: FAMILYFI,
    });
    expect(policies.map((policy) => policy.networkIds)).toEqual([["net-1"]]);
  });
});

describe("Checkup: a rule covers the computer FamilyFi runs on", () => {
  const inputs = (patch: Partial<CheckupInputs>): CheckupInputs => ({
    devices: [],
    networks: [
      { id: "net-1", name: "Home", managed: true, mdnsForwardingEnabled: true, dnsServers: [], clientCount: 3 },
      { id: "net-2", name: "Guest", managed: true, mdnsForwardingEnabled: true, dnsServers: [], clientCount: 1 },
    ],
    wifis: [],
    unrecordedPolicies: [],
    drift: [],
    updateTag: "latest",
    ...patch,
  });
  const computer = { mac: FAMILYFI, name: "Raspberry Pi", networkId: "net-1" };

  it("names each rule on its network, and only those", () => {
    const run = runChecks(
      inputs({
        familyfiComputer: computer,
        networkRules: [
          { id: "countries", name: "Block countries", networkIds: ["net-1"] },
          { id: "guest", name: "Guest apps", networkIds: ["net-2"] },
        ],
      }),
    );
    const found = run.findings.filter((finding) => finding.check === "familyfi_computer");
    expect(found).toEqual([
      {
        key: "familyfi_computer:countries",
        check: "familyfi_computer",
        details: { devices: [{ mac: FAMILYFI, name: "Raspberry Pi" }], rules: [{ id: "countries", name: "Block countries" }], networks: [{ id: "net-1", name: "Home" }] },
        subject: `${FAMILYFI};net-1`,
      },
    ]);
    const copy = checkupCopy({ check: "familyfi_computer", details: found[0]!.details }, ENGLISH);
    expect(copy.title).toBe("A rule covers the computer FamilyFi runs on");
    expect(copy.seen).toBe("Block countries covers everything on Home, including Raspberry Pi.");
    expect(copy.show).toEqual({ label: "Edit Block countries", href: "/rules/countries" });
  });

  it("passes when no rule covers its network, or FamilyFi doesn't know it", () => {
    expect(runChecks(inputs({ familyfiComputer: computer, networkRules: [{ id: "guest", name: "Guest apps", networkIds: ["net-2"] }] })).passed).toContain("familyfi_computer");
    expect(runChecks(inputs({ familyfiComputer: null, networkRules: [{ id: "countries", name: "Block countries", networkIds: ["net-1"] }] })).passed).toContain("familyfi_computer");
  });
});

describe("Devices and the computer FamilyFi runs on", () => {
  const device = (mac: string, patch: Record<string, unknown> = {}) =>
    ({ mac, hostname: null, ip: null, assignment: "quarantined", inScope: true, groupId: null, online: true, ...patch }) as never;

  it("asks before quarantine takes unassigned devices offline, naming them and the computer that stays online", () => {
    const copy = quarantineTurnOnCopy([device(OTHER, { hostname: "Old laptop" }), device(FAMILYFI, { hostname: "raspberrypi", runsFamilyFi: true })], ENGLISH);
    expect(copy).toMatchObject({ title: "Turn on quarantine?", confirmLabel: "Turn on, take 1 offline", destructive: true });
    expect(copy?.message).toContain("Old laptop");
    expect(copy?.message).toContain("raspberrypi runs FamilyFi and stays online.");
    // Cancel is a plain back-out, labelled Cancel.
    expect(copy).not.toHaveProperty("cancelLabel");
  });

  it("searches the chooser the way Devices does: name, MAC or IP", () => {
    const nas = { hostname: "Synology NAS", mac: "02:00:00:00:01:15", ip: "192.0.2.38" };
    for (const query of ["synology", " NAS ", "01:15", "192.0.2.38", ""]) expect(matchesDeviceSearch(nas, query, undefined, ENGLISH)).toBe(true);
    expect(matchesDeviceSearch(nas, "imac", undefined, ENGLISH)).toBe(false);
    expect(matchesDeviceSearch(nas, "servers", "Servers", ENGLISH)).toBe(true);
  });

  it("doesn't ask when quarantine would take nothing offline", () => {
    expect(quarantineTurnOnCopy([device(FAMILYFI, { runsFamilyFi: true })], ENGLISH)).toBeNull();
  });

  it("never lists it as Unassigned", () => {
    const listed = filterDevices([device(OTHER), device(FAMILYFI, { runsFamilyFi: true })], [], "loose", "", ENGLISH);
    expect(listed.map((item: { mac: string }) => item.mac)).toEqual([OTHER]);
  });

  it("offers the computer chosen now first, then other computers that are on, never a phone or one that is off", () => {
    const now = new Date("2026-12-02T12:00:00Z");
    const on = { presence: "online", presenceCheckedAt: "2026-12-02T11:59:30Z" };
    const off = { presence: "offline", presenceCheckedAt: "2026-12-02T11:59:30Z" };
    const listed = familyfiCandidates(
      [
        device("02:00:00:00:00:02", { ...on, hostname: "synology-nas" }),
        device("02:00:00:00:00:03", { ...on, hostname: "Nick's iPhone" }),
        device("02:00:00:00:00:04", { ...off, hostname: "old-desktop" }),
        device(FAMILYFI, { ...on, hostname: "raspberrypi", runsFamilyFi: true }),
      ],
      now, ENGLISH,
    );
    expect(listed.map((item) => item.mac)).toEqual([FAMILYFI, "02:00:00:00:00:02"]);
  });
});
