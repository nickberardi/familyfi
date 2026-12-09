/**
 * Editor refusal cases (issue 618, step 2): run once per mock setup profile. Each profile says which
 * refusals the rule editor must show for its setup; core's declared limits (`setupLimits`) must give
 * exactly those, and the mock must hold, and enforce, the connection entries its profile declares.
 */

import assert from "node:assert/strict";
import { ruleRefusals } from "@/lib/rule-limits";
import { setupLimits } from "../../plugins/limits";
import type { ConnectionEntry } from "../../plugins/interface";
import { connectionTarget, MockNetworkBlocking } from "../plugins/mock/network-blocking";
import { mockDeclarations, profileSetup, type MockProfile } from "../plugins/mock/profiles";

export type RefusalCase = { id: string; title: string; run(profile: MockProfile): Promise<void> };

const DEVICE = { id: "device-1", mac: "02:00:00:00:00:31", ip: "192.0.2.31", networkId: "network-home" };
const REASON = { code: "rule_saved" as const, serviceText: "FamilyFi: test", changeId: "change-1" };

function connection(kind: ConnectionEntry["kind"], value?: string): ConnectionEntry {
  return {
    key: `entry:${kind}`,
    ruleId: "rule-1",
    name: "Test block",
    target: { kind: "device", device: { id: DEVICE.id, mac: DEVICE.mac } },
    state: "on",
    schedule: { kind: "always" },
    reason: REASON,
    kind,
    ...(value ? { value } : {}),
    effect: "block",
  };
}

const VALUES: Record<ConnectionEntry["kind"], string | undefined> = { everything: undefined, address: "198.51.100.7", country: "XX", port: "53" };

export const REFUSAL_CASES: RefusalCase[] = [
  {
    id: "R1",
    title: "the setup's limits refuse exactly the profile's expected refusals",
    async run(profile) {
      const refused = setupLimits(profileSetup(profile))
        .filter((limit) => limit.refusal)
        .map((limit) => ({ capability: limit.capability, subject: limit.subject, code: limit.refusal!.code }));
      assert.deepEqual(refused, profile.expectedRefusals);
    },
  },
  {
    id: "R2",
    title: "a rule is refused only by the profile's refusals",
    async run(profile) {
      const limits = setupLimits(profileSetup(profile));
      const codes = (rule: Parameters<typeof ruleRefusals>[0]) => ruleRefusals(rule, limits).map((refusal) => refusal.code);
      const expects = (capability: string, subject: string) => profile.expectedRefusals.some((item) => item.capability === capability && item.subject === subject);
      const filterByNetwork = codes({ kind: "filter", scope: "network", picks: ["FAMILY"], sitesDeny: [], sitesAllow: [], builtIn: null });
      assert.equal(filterByNetwork.length > 0, expects("content_filtering", "target:network") || expects("content_filtering", "entry:catalog:block"));
      const internet = codes({ kind: "internet", scope: "group", builtIn: null });
      assert.equal(internet.length > 0, profile.expectedRefusals.some((item) => item.capability === "network_blocking" && item.subject.startsWith("entry:")));
    },
  },
  {
    id: "R3",
    title: "the mock's network blocking holds what it declares, refuses the rest, and enforces it after the apply time",
    async run(profile) {
      const declaration = mockDeclarations(profile).network_blocking;
      if (!declaration) return;
      let now = new Date("2027-01-12T17:00:00Z");
      const blocker = new MockNetworkBlocking(declaration, { now: () => now });
      for (const kind of ["everything", "address", "country", "port"] as const) {
        const { policies, refused } = blocker.plan([connection(kind, VALUES[kind])]);
        assert.equal(policies.length, declaration.entryKinds.includes(kind) ? 1 : 0, kind);
        assert.equal(refused.length, declaration.entryKinds.includes(kind) ? 0 : 1, kind);
      }
      const target = connectionTarget("address", VALUES.address);
      const object = await blocker.create(blocker.plan([connection("address", VALUES.address)]).policies[0]!);
      assert.equal(await blocker.reachable(DEVICE, target, now), true, "not before the apply time");
      now = new Date(now.getTime() + declaration.typicalApplySeconds * 1000);
      assert.equal(await blocker.reachable(DEVICE, target, now), false, "blocked once applied");
      assert.equal(await blocker.reachable(DEVICE, connectionTarget("port", "53"), now), true, "only that address");
      assert.equal(await blocker.reachable({ ...DEVICE, id: "other", mac: "02:00:00:00:00:32", ip: "192.0.2.32" }, target, now), true, "only that device");
      await blocker.remove(object.id, REASON);
      assert.equal(await blocker.reachable(DEVICE, target, now), true, "open again once removed");
    },
  },
  {
    id: "R4",
    title: "a window is held only by a provider that declares schedules",
    async run(profile) {
      const declaration = mockDeclarations(profile).network_blocking;
      if (!declaration) return;
      const blocker = new MockNetworkBlocking(declaration);
      const windowed = { ...connection("everything"), schedule: { kind: "window" as const, days: [1], start: "21:00", end: "07:00", timezone: "America/New_York" } };
      const { policies, refused } = blocker.plan([windowed]);
      assert.equal(policies.length, declaration.schedules ? 1 : 0);
      assert.equal(refused.length, declaration.schedules ? 0 : 1);
    },
  },
];
