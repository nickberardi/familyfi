/**
 * v1 rules (category, app and website kinds) plan exactly the gateway objects they did before filter
 * rules: `tests/fixtures/v1-rule-plans.json` is what origin/main's `planRulePolicies` planned for these
 * rules, recorded before filter rules landed.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { planRulePolicies, rulePolicyWrite } from "@/server/unifi/plan-rules";
import { V1_RULES, V1_TOPOLOGY } from "../fixtures/v1-rule-plans-input";

const recorded = JSON.parse(readFileSync(path.resolve(__dirname, "../fixtures/v1-rule-plans.json"), "utf8")) as unknown;

describe("v1 rules", () => {
  it("plan the same gateway objects as before filter rules", () => {
    const planned = planRulePolicies({ ...V1_TOPOLOGY, rules: V1_RULES });
    const now = { policies: planned.policies.map((p) => ({ key: p.key, write: rulePolicyWrite(p) })), retain: [...planned.retainRuleIds].sort(), orphan: [...planned.orphanRuleIds].sort() };
    expect(JSON.parse(JSON.stringify(now))).toEqual(recorded);
  });

  it("and a filter rule holding the same picks plans its first part under the same keys", () => {
    const [category] = V1_RULES;
    const v2 = { ...category!, kind: "filter" as const, targetIds: [], picks: ["slot:video", "slot:gaming", "dpi:31"] };
    const before = planRulePolicies({ ...V1_TOPOLOGY, rules: [category!] }).policies.map((p) => ({ key: p.key, write: rulePolicyWrite(p) }));
    const after = planRulePolicies({ ...V1_TOPOLOGY, rules: [v2] }).policies.map((p) => ({ key: p.key, write: rulePolicyWrite(p) }));
    expect(after).toEqual(before);
  });
});
