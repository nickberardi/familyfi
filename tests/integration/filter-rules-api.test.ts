/**
 * Filter rules (#571): a rule of kind `filter` keeps its selections as PluginValue rows, and the
 * filter plugin keeps what it makes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssignmentState, FamilyRole, GroupKind } from "@prisma/client";
import { prisma } from "@/server/db";
import { deleteGroup, updateGroup } from "@/server/groups";
import { ruleFilterValues } from "@/server/plugin-values";
import { UNIFI_PLUGIN as FILTER_PLUGIN } from "@/server/plugins/filter/unifi";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { deleteRule, switchRule, updateRule } from "@/server/rule-lifts";
import { createRule, getRule, RuleCreateBody, RuleUpdateBody } from "@/server/rules";
import { planRule, RulePlanBody } from "@/server/rule-plan";
import { INTERNAL_NETWORK, INTERNAL_ZONE, configureConnectedHousehold, resetDatabase, seedDevice } from "../helpers/db";
import { inLanguage } from "../helpers/language";
import { refusal } from "../helpers/refusal";
import { adminSession } from "../helpers/session";
import { fixtureUnifiClient } from "../helpers/unifi-world";
import { apps, categories, websites } from "../helpers/filter-values";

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
    await resetDatabase();
    await configureConnectedHousehold();
    client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    session = await adminSession();
  });

  afterEach(() => {
    setReconcileClientForTests(undefined);
    vi.unstubAllEnvs();
  });

  it("a filter rule is created with its values, and reads them back and nothing else says what it blocks", async () => {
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
    expect(await refusal(create({ name: "Video", kind: "internet", groupIds: [group.id], mode: "always", filterValues: { SAFE_SEARCH: true } }))).toEqual([400, "invalid_filter"]);
    expect(await refusal(updateRule(session, rule.id, { filterValues: { SAFE_SEARCH: true } }))).toEqual([400, "invalid_filter"]);
  });

  it("a rule on a network can be a Filter rule and can’t turn on Basic filtering", async () => {
    await configureConnectedHousehold({ manageAllNetworks: false, managedNetworkIds: [INTERNAL_NETWORK] });
    const onNetwork = { name: "Network", kind: "filter", scope: "network", networkIds: [INTERNAL_NETWORK], mode: "always" };
    expect(await refusal(create({ ...onNetwork, filterValues: { SAFE_SEARCH: true, FAMILY: true } }))).toEqual([400, "invalid_filter"]);
    expect(await refusal(create({ ...onNetwork, filterValues: { DPI_CATEGORY_4: true, FAMILY: true } }))).toEqual([400, "invalid_filter"]);
    const { rule } = await create({ ...onNetwork, filterValues: { DPI_CATEGORY_4: true, BLOCKED_WEBSITES: ["one.example"] } });
    expect(rule).toMatchObject({ kind: "filter", scope: "network", networkIds: [INTERNAL_NETWORK] });
    const result = await plan({ name: "Network", groupIds: [], scope: "network", networkIds: [INTERNAL_NETWORK], mode: "always", filterValues: { FAMILY: true } });
    expect(result.problems).toEqual([{ field: "impact", message: "UniFi Network can’t use basic filtering, Block ads or Safe Search on a whole network." }]);
  });

  it("a rule of categories, apps or websites is a filter rule, its websites kept by name", async () => {
    const group = await child();
    const made = async (name: string, filterValues: object) => (await create({ name, kind: "filter", filterValues, groupIds: [group.id], mode: "always" })).rule;
    expect(await made("Video", categories(24, 4))).toMatchObject({ kind: "filter", filterValues: { DPI_CATEGORY_4: true, DPI_CATEGORY_24: true } });
    expect(await made("Apps", apps(20001))).toMatchObject({ kind: "filter", filterValues: { DPI_APP_20001: true } });
    expect(await made("Sites", websites("https://One.example/path"))).toMatchObject({ kind: "filter", filterValues: { BLOCKED_WEBSITES: ["one.example"] } });
  });

  it("takes no kind, target or domain from before 3.0", () => {
    const body = { name: "Video", groupIds: ["g"], mode: "always" };
    for (const kind of ["category", "app", "domain"]) expect(RuleCreateBody.safeParse({ ...body, kind }).success, kind).toBe(false);
    for (const old of [{ targetIds: [4] }, { domains: ["one.example"] }]) {
      expect(RuleCreateBody.safeParse({ ...body, kind: "filter", filterValues: categories(4), ...old }).success).toBe(false);
      expect(RuleUpdateBody.safeParse(old).success).toBe(false);
    }
  });

  it("a change to a rule's values replaces them all, and can mix kinds", async () => {
    const group = await child();
    const { rule } = await create({ name: "Video", kind: "filter", filterValues: categories(4), groupIds: [group.id], mode: "always" });
    expect((await updateRule(session, rule.id, { filterValues: categories(8, 24) })).rule.filterValues).toEqual(categories(8, 24));
    const mixed = { DPI_CATEGORY_4: true, DPI_APP_20001: true, BLOCKED_WEBSITES: ["one.example"] };
    expect((await updateRule(session, rule.id, { filterValues: mixed })).rule).toMatchObject({ kind: "filter", filterValues: mixed });
    expect((await updateRule(session, rule.id, { filterValues: apps(20001) })).rule.filterValues).toEqual(apps(20001));
  });

  it("the plan's offer lists what a search finds, 30 at most, and always what the draft has on", async () => {
    const group = await child();
    client.state.dpiApplications.push(...Array.from({ length: 40 }, (_, index) => ({ id: 30000 + index, name: `Bulk app ${index}` })));
    const draft = { name: "Apps", groupIds: [group.id], mode: "always", filterValues: { DPI_APP_30039: true, DPI_APP_99999: true } };
    const ids = (items: { id: string }[]) => items.map((item) => item.id);
    const quiet = await plan(draft);
    // No search: the fixed items, and the two the draft has on, one of them unknown to the gateway.
    expect(ids(quiet.offer.items)).toEqual(["FAMILY", "SAFE_SEARCH", "ADVERTISEMENT", "DPI_CATEGORY_4", "DPI_CATEGORY_24", "DPI_CATEGORY_8", "DPI_CATEGORY_11", "DPI_CATEGORY_0", "BLOCKED_WEBSITES", "WEBSITES_CONTENT_FILTER", "DPI_APP_30039", "DPI_APP_99999"]);
    expect(quiet.offer.items.find((item) => item.id === "DPI_APP_30039")).toMatchObject({ name: "Bulk app 39", value: true, section: "apps" });
    expect(quiet.offer.items.find((item) => item.id === "DPI_APP_99999")).toMatchObject({ name: "App 99999", value: true });
    const found = await plan({ ...draft, search: "  BULK APP " });
    const matches = found.offer.items.filter((item) => item.name.startsWith("Bulk app") && item.value === false);
    expect(matches).toHaveLength(30);
    expect(ids(found.offer.items)).toContain("DPI_APP_30039");
    expect((await plan({ ...draft, search: "no such thing" })).offer.items).toHaveLength(quiet.offer.items.length);
  });

  it("finds UniFi's Adult category by the name the reader sees, or by UniFi's", async () => {
    // German is still a draft, offered outside production.
    vi.stubEnv("FAMILYFI_MODE", "test");
    client.state.dpiCategories.push({ id: 22, name: "Adult" }, { id: 40, name: "Rotary clubs" });
    const draft = { name: "Sites", groupIds: [(await child()).id], mode: "always" as const, filterValues: {} };
    const search = async (typed: string, language: string) =>
      (await inLanguage(language, () => planRule({ ...draft, search: typed }))).offer.items.filter((item) => ["DPI_CATEGORY_22", "DPI_CATEGORY_40"].includes(item.id)).map((item) => item.name);
    expect(await search("EROT", "de")).toEqual(["Erotik"]);
    expect(await search("adult", "de")).toEqual(["Erotik"]);
    expect(await search("rot", "de")).toEqual(["Erotik", "Rotary clubs"]);
    expect(await search("adult", "en")).toEqual(["Adult"]);
    expect(await search("erot", "en")).toEqual([]);
  });

  it("a filter rule with nothing turned on is refused", async () => {
    const group = await child();
    expect(await refusal(create(filterBody(group.id, { filterValues: { SAFE_SEARCH: false, SITES: [] } })))).toEqual([400, "invalid_filter"]);
    expect(await refusal(create(filterBody(group.id, { filterValues: {} })))).toEqual([400, "invalid_filter"]);
  });

  it("a saved filter rule switches off and on, and keeps its values", async () => {
    const group = await child();
    const { rule } = await create(filterBody(group.id));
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

  const plan = (body: object) => inLanguage("en", () => planRule(RulePlanBody.parse(body)));

  it("the plan names the offer, a problem that needs basic filtering, and no entries", async () => {
    const group = await child();
    const result = await plan({ name: "Safe searching", groupIds: [group.id], mode: "always", filterValues: { SAFE_SEARCH: true } });
    expect(result.offer.name).toBe("UniFi Network");
    expect(result.offer.items.slice(0, 2).map((item) => [item.id, item.value])).toEqual([["FAMILY", false], ["SAFE_SEARCH", true]]);
    expect(result.problems).toEqual([{ field: "SAFE_SEARCH", message: "UniFi Network needs basic filtering on to use Safe Search.", needs: ["FAMILY", "ADVERTISEMENT"] }]);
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

  it("Safe Search with Block ads saves, reads back as a Filter rule, and syncs ADVERTISEMENT to UniFi Network", async () => {
    const group = await child();
    const values = { ADVERTISEMENT: true, SAFE_SEARCH: true };
    const result = await plan({ name: "Safe searching", groupIds: [group.id], mode: "always", filterValues: values });
    expect(result.problems).toEqual([]);
    expect(result.entries).toEqual([{ name: "FamilyFi Safe searching", change: "new", kind: "Website filter", impact: { mode: "groups", groupIds: [group.id] } }]);
    const { rule } = await create(filterBody(group.id, { filterValues: values }));
    expect(rule).toMatchObject({ kind: "filter", filterValues: values });
    expect((await getRule(rule.id)).kind).toBe("filter");
    expect(await runReconcileOnce()).toBe(true);
    expect(client.state.contentFilters).toEqual([
      expect.objectContaining({ name: "FamilyFi Safe searching", client_macs: [MAC], categories: ["ADVERTISEMENT"], safe_search: ["GOOGLE", "BING", "YOUTUBE"] }),
    ]);
  });

  it("the content filtering switch left on with no websites is not kept beside a category", async () => {
    const group = await child();
    const { rule } = await create(filterBody(group.id, { name: "Video", filterValues: { DPI_CATEGORY_4: true, WEBSITES_CONTENT_FILTER: true } }));
    expect(rule).toMatchObject({ kind: "filter", filterValues: categories(4) });
  });

  it("websites put in the content filter sync as its block list, with no firewall policy", async () => {
    const group = await child();
    const values = { FAMILY: true, BLOCKED_WEBSITES: ["one.example"], WEBSITES_CONTENT_FILTER: true };
    const { rule } = await create(filterBody(group.id, { name: "Sites", filterValues: values }));
    expect(rule).toMatchObject({ kind: "filter", filterValues: values });
    expect(await runReconcileOnce()).toBe(true);
    expect(client.state.contentFilters).toEqual([expect.objectContaining({ name: "FamilyFi Sites", categories: ["FAMILY"], block_list: ["one.example"] })]);
    expect(client.state.policies.filter((policy) => policy.name.includes("Sites"))).toEqual([]);
    const error = await create(filterBody(group.id, { name: "Bare", filterValues: { BLOCKED_WEBSITES: ["two.example"], WEBSITES_CONTENT_FILTER: true } })).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ status: 400, code: "invalid_filter", message: "UniFi Network needs basic filtering on to block websites." });
  });
});
