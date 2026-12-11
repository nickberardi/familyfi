/**
 * Filter rules (#571): a rule of kind `filter` keeps its selections as PluginValue rows, behind the
 * filter-rules flag. It makes no firewall policy; the filter plugin keeps it.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AssignmentState, FamilyRole, GroupKind } from "@prisma/client";
import { prisma } from "@/server/db";
import { deleteGroup, updateGroup } from "@/server/groups";
import { ruleFilterValues } from "@/server/plugin-values";
import { FILTER_PLUGIN } from "@/server/plugins/filter/active";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { deleteRule, switchRule, updateRule } from "@/server/rule-lifts";
import { createRule, getRule, RuleCreateBody } from "@/server/rules";
import { planRule, RulePlanBody } from "@/server/rule-plan";
import { INTERNAL_ZONE, configureConnectedHousehold, resetDatabase, seedDevice } from "../helpers/db";
import { refusal } from "../helpers/refusal";
import { adminSession } from "../helpers/session";
import { fixtureUnifiClient } from "../helpers/unifi-world";

const MAC = "02:00:00:00:00:01";

let session: Awaited<ReturnType<typeof adminSession>>;

async function child(name = "Child") {
  const group = await prisma().group.create({ data: { kind: GroupKind.family, name, familyRole: FamilyRole.child } });
  await seedDevice({ mac: MAC, groupId: group.id, zoneId: INTERNAL_ZONE, assignment: AssignmentState.assigned });
  return group;
}

const create = (body: object) => createRule(RuleCreateBody.parse(body));

function filterBody(groupId: string, over: object = {}) {
  return { name: "Safe searching", kind: "filter", groupIds: [groupId], mode: "always", filterValues: { SAFE_SEARCH: true, FAMILY: true }, ...over };
}

describe("filter rules", () => {
  let client: ReturnType<typeof fixtureUnifiClient>;

  beforeEach(async () => {
    process.env.FAMILYFI_FLAGS = "filter-rules";
    await resetDatabase();
    await configureConnectedHousehold();
    client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    session = await adminSession();
  });

  afterEach(() => {
    delete process.env.FAMILYFI_FLAGS;
    setReconcileClientForTests(undefined);
  });

  it("a filter rule is created with its values, and reads them back with no targetIds", async () => {
    const group = await child();
    const { rule } = await create(filterBody(group.id));
    const expected = { SAFE_SEARCH: true, FAMILY: true };
    expect(rule).toMatchObject({ kind: "filter", filterValues: expected });
    expect(rule).not.toHaveProperty("targetIds");
    expect(rule).not.toHaveProperty("domains");
    const read = await getRule(rule.id);
    expect(read.filterValues).toEqual(expected);
    expect(read).not.toHaveProperty("targetIds");
  });

  it("a rule of another kind has no filterValues, and is refused if it sets one", async () => {
    const group = await child();
    const { rule } = await create({ name: "Bedtime", kind: "internet", groupIds: [group.id], mode: "always" });
    expect(rule).not.toHaveProperty("filterValues");
    expect(await refusal(create({ name: "Video", kind: "category", targetIds: [4], groupIds: [group.id], mode: "always", filterValues: { SAFE_SEARCH: true } }))).toEqual([400, "invalid_filter"]);
    expect(await refusal(updateRule(session, rule.id, { filterValues: { SAFE_SEARCH: true } }))).toEqual([400, "invalid_filter"]);
  });

  it("a filter rule on a whole network, or with nothing turned on, is refused", async () => {
    const group = await child();
    expect(await refusal(create({ ...filterBody(group.id), groupIds: undefined, scope: "network", networkIds: ["net-1"] }))).toEqual([400, "invalid_scope"]);
    expect(await refusal(create(filterBody(group.id, { filterValues: { SAFE_SEARCH: false, SITES: [] } })))).toEqual([400, "invalid_filter"]);
    expect(await refusal(create(filterBody(group.id, { filterValues: {} })))).toEqual([400, "invalid_filter"]);
  });

  it("with the flag off, a new filter rule is refused, and a saved one still switches off and on", async () => {
    const group = await child();
    const { rule } = await create(filterBody(group.id));
    delete process.env.FAMILYFI_FLAGS;
    expect(await refusal(create(filterBody(group.id)))).toEqual([400, "invalid_filter"]);
    expect(await refusal(updateRule(session, rule.id, { filterValues: { FAMILY: true } }))).toEqual([400, "invalid_filter"]);
    await switchRule(session, rule.id, false);
    expect((await getRule(rule.id)).enabled).toBe(false);
    await switchRule(session, rule.id, true);
    const read = await getRule(rule.id);
    expect(read.enabled).toBe(true);
    expect(read.filterValues).toEqual({ SAFE_SEARCH: true, FAMILY: true });
  });

  it("a PATCH without filterValues keeps them", async () => {
    const group = await child();
    const { rule } = await create(filterBody(group.id));
    const { rule: renamed } = await updateRule(session, rule.id, { name: "Searching" });
    expect(renamed).toMatchObject({ name: "Searching", filterValues: { SAFE_SEARCH: true, FAMILY: true } });
  });

  it("deleting a filter rule removes its selections", async () => {
    const group = await child();
    const { rule } = await create(filterBody(group.id));
    await deleteRule(rule.id);
    expect((await ruleFilterValues(FILTER_PLUGIN, [rule.id])).get(rule.id)).toEqual({});
    expect(await prisma().pluginValue.count()).toBe(0);
  });

  it("deleting the only group a filter rule covers removes the rule and its selections", async () => {
    const group = await child();
    const other = await prisma().group.create({ data: { kind: GroupKind.family, name: "Other", familyRole: FamilyRole.child } });
    const { rule: only } = await create(filterBody(group.id));
    const { rule: shared } = await create(filterBody(group.id, { name: "Shared", groupIds: [group.id, other.id] }));
    await deleteGroup(group.id);
    expect(await prisma().rule.findUnique({ where: { id: only.id } })).toBeNull();
    const values = await ruleFilterValues(FILTER_PLUGIN, [only.id, shared.id]);
    expect(values.get(only.id)).toEqual({});
    expect(values.get(shared.id)).toEqual({ SAFE_SEARCH: true, FAMILY: true });
  });

  it("a filter rule can't be a group's Block button default", async () => {
    const group = await child();
    const { rule } = await create(filterBody(group.id));
    expect(await refusal(updateGroup(group.id, { blockButtonRuleId: rule.id }))).toEqual([400, "invalid_block_button_rule"]);
  });

  it("a filter rule makes no firewall policy", async () => {
    const group = await child();
    const { rule } = await create(filterBody(group.id));
    expect(await runReconcileOnce()).toBe(true);
    expect(client.state.policies.filter((policy) => policy.name.includes("Safe searching"))).toEqual([]);
    expect(await prisma().rulePolicy.count({ where: { ruleId: rule.id } })).toBe(0);
  });

  it("Safe Search without basic filtering is refused with the plugin's message", async () => {
    const group = await child();
    const error = await create(filterBody(group.id, { filterValues: { SAFE_SEARCH: true } })).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ status: 400, code: "invalid_filter", message: "UniFi Network needs basic filtering on to use Safe Search." });
  });

  it("a value for an item the plugin doesn't offer is refused", async () => {
    const group = await child();
    expect(await refusal(create(filterBody(group.id, { filterValues: { FAMILY: true, SITES: ["a.example.com"] } })))).toEqual([400, "invalid_filter"]);
  });

  it("a value equal to the item's default is not stored", async () => {
    const group = await child();
    const { rule } = await create(filterBody(group.id, { filterValues: { FAMILY: true, SAFE_SEARCH: false } }));
    expect(rule.filterValues).toEqual({ FAMILY: true });
    expect(await prisma().pluginValue.count()).toBe(1);
  });

  const plan = (body: object) => planRule(RulePlanBody.parse(body));

  it("the plan names the offer, a problem that needs basic filtering, and no entries", async () => {
    const group = await child();
    const result = await plan({ name: "Safe searching", groupIds: [group.id], mode: "always", filterValues: { SAFE_SEARCH: true } });
    expect(result.offer.name).toBe("UniFi Network");
    expect(result.offer.items.map((item) => [item.id, item.value])).toEqual([["FAMILY", false], ["SAFE_SEARCH", true]]);
    expect(result.problems).toEqual([{ field: "SAFE_SEARCH", message: "UniFi Network needs basic filtering on to use Safe Search.", needs: ["FAMILY"] }]);
    expect(result.entries).toEqual([]);
  });

  it("the plan of a valid new rule has one new entry for its groups", async () => {
    const group = await child();
    const result = await plan({ name: "Safe searching", groupIds: [group.id], mode: "always", filterValues: { SAFE_SEARCH: true, FAMILY: true } });
    expect(result.problems).toEqual([]);
    expect(result.entries).toEqual([
      { name: "FamilyFi Safe searching", change: "new", kind: "Website filter", impact: { mode: "groups", groupIds: [group.id] } },
    ]);
  });

  it("the plan of a saved rule that is in sync has no entries", async () => {
    const group = await child();
    const { rule } = await create(filterBody(group.id));
    expect(await runReconcileOnce()).toBe(true);
    const result = await plan({ id: rule.id, name: rule.name, groupIds: [group.id], mode: "always", filterValues: { SAFE_SEARCH: true, FAMILY: true } });
    expect(result.entries).toEqual([]);
  });

  it("the plan answers 404 with the flag off", async () => {
    const group = await child();
    delete process.env.FAMILYFI_FLAGS;
    expect(await refusal(plan({ name: "Safe searching", groupIds: [group.id], mode: "always", filterValues: { FAMILY: true } }))).toEqual([404, "not_found"]);
  });
});
