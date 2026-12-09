/**
 * Pause in core (issue 618, PR4) changes no gateway object: `tests/fixtures/pause-core-plans.json` is
 * what origin/main's planners planned for every pause state before core took them over (a group's
 * pause, its break and its end, a rule pause, a rule lift for one group and for all, quarantine on and
 * paused). The same plan means the first sync pass after the upgrade writes nothing.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { AssignmentState, RuleKind } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { planPolicies } from "@/server/unifi/plan";
import { planRulePolicies, rulePolicyWrite } from "@/server/unifi/plan-rules";
import { V1_RULES, V1_TOPOLOGY } from "../fixtures/v1-rule-plans-input";

const FIXTURE = path.resolve(__dirname, "../fixtures/pause-core-plans.json");
const [category] = V1_RULES;
const pauseRule = { ...category!, kind: RuleKind.internet, targetIds: [], system: true };
const RULES = [
  ...V1_RULES,
  { ...pauseRule, id: "pause-g1", name: "Paused", groupIds: ["g1"] },
  { ...pauseRule, id: "pause-g2", name: "On a break", groupIds: ["g2"], paused: true },
  { ...pauseRule, id: "pause-ended", name: "Not paused", enabled: false },
  { ...category!, id: "lift-all", name: "Lifted for all", liftedGroupIds: ["g1", "g2"] },
  { ...category!, id: "internet", name: "Bedtime", kind: RuleKind.internet, targetIds: [], liftedGroupIds: ["g1"] },
];
const devices = [...V1_TOPOLOGY.devices, { mac: "02:00:00:00:00:03", assignment: AssignmentState.quarantined, groupId: null, zoneId: "zone-1", inScope: true }];

function plan(): unknown {
  const rules = planRulePolicies({ ...V1_TOPOLOGY, rules: RULES });
  const quarantine = (quarantineEnforced: boolean) =>
    planPolicies({ installId: "h", destinationZoneId: "ext", zoneNames: V1_TOPOLOGY.zoneNames, groups: V1_TOPOLOGY.groups, devices, quarantineEnforced }).policies;
  return JSON.parse(
    JSON.stringify({
      rules: rules.policies.map((p) => ({ key: p.key, write: rulePolicyWrite(p) })),
      retain: [...rules.retainRuleIds].sort(),
      orphan: [...rules.orphanRuleIds].sort(),
      quarantineOn: quarantine(true),
      quarantinePaused: quarantine(false),
    }),
  );
}

describe("pause in core", () => {
  it("plans every pause state to the same gateway objects as before", () => {
    expect(plan()).toEqual(JSON.parse(readFileSync(FIXTURE, "utf8")));
  });
});
