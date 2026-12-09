/**
 * Per-item lifts and asks (#598): a parent lifts one item of a filter rule for one group, for a
 * while, and the rest of the rule stays on; a child asks for one item; the first answer wins (core
 * case C14). Against the mock gateway, a lift for one group writes that group's own object alone.
 */

import { GroupKind, RuleKind, RuleMode } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as fileAskRoute } from "@/app/api/v1/groups/[id]/asks/route";
import { POST as declineRoute } from "@/app/api/v1/groups/[id]/asks/[askId]/decline/route";
import { POST as allowRoute } from "@/app/api/v1/groups/[id]/rules/[ruleId]/allow/route";
import { POST as disallowRoute } from "@/app/api/v1/groups/[id]/rules/[ruleId]/disallow/route";
import { POST as ruleAllowRoute } from "@/app/api/v1/rules/[id]/allow/route";
import { GET as listRulesRoute, POST as createRuleRoute } from "@/app/api/v1/rules/route";
import { PATCH as patchRuleRoute } from "@/app/api/v1/rules/[id]/route";
import type { FilterCatalogItem } from "@/lib/filter-rules";
import { groupDayOf } from "@/lib/child-day";
import type { Rule } from "@/lib/rules";
import type { Group } from "@/lib/types";
import { prisma } from "@/server/db";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { configureConnectedHousehold, resetDatabase, seedDevice } from "../helpers/db";
import { request, type SessionAuth } from "../helpers/http";
import { bearer, pairChildPhone, pairingAdminAuth } from "../helpers/pairing";
import { fixtureUnifiClient, policyMacs } from "../helpers/unifi-world";

// The catalog the server reads: the gateway's own, unless a test gives one with overlaps.
const catalogOverride = vi.hoisted(() => ({ value: undefined as FilterCatalogItem[] | null | undefined }));
vi.mock("@/server/filters/catalog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/filters/catalog")>();
  return {
    ...actual,
    filterCatalog: async () => (catalogOverride.value === undefined ? actual.filterCatalog() : { catalog: catalogOverride.value, filterSchedules: true }),
  };
});

const json = { "content-type": "application/json" };
const MINUTE = 60_000;
const KID = "02:00:00:00:00:41";
const TEEN = "02:00:00:00:00:42";
const CATALOG: FilterCatalogItem[] = [
  { key: "FAMILY", area: "parental", name: "Adult content", sensitive: true },
  { key: "GAMBLING", area: "parental", name: "Gambling", overlaps: ["ADVERTISEMENT"] },
  { key: "ADVERTISEMENT", area: "privacy", name: "Ads", overlaps: ["GAMBLING"] },
  { key: "MALWARE", area: "security", name: "Malware" },
];

function post(path: string, auth: SessionAuth, body?: unknown) {
  return request(path, { method: "POST", auth, headers: json, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

const ruleParams = (id: string, ruleId: string) => ({ params: Promise.resolve({ id, ruleId }) });

function allow(auth: SessionAuth, groupId: string, ruleId: string, body: unknown) {
  return allowRoute(post(`/api/v1/groups/${groupId}/rules/${ruleId}/allow`, auth, body), ruleParams(groupId, ruleId));
}

function disallow(auth: SessionAuth, groupId: string, ruleId: string, body?: unknown) {
  return disallowRoute(post(`/api/v1/groups/${groupId}/rules/${ruleId}/disallow`, auth, body), ruleParams(groupId, ruleId));
}

function ask(auth: SessionAuth, groupId: string, body: unknown) {
  return fileAskRoute(post(`/api/v1/groups/${groupId}/asks`, auth, body), { params: Promise.resolve({ id: groupId }) });
}

function decline(auth: SessionAuth, groupId: string, askId: string) {
  return declineRoute(post(`/api/v1/groups/${groupId}/asks/${askId}/decline`, auth), { params: Promise.resolve({ id: groupId, askId }) });
}

async function error(response: Response) {
  return ((await response.json()) as { error: { code: string; message: string; overlaps?: unknown; answer?: unknown } }).error;
}

async function filterRule(groupIds: string[], data: { picks?: string[]; sitesDeny?: string[]; askable?: string[]; mode?: RuleMode } = {}) {
  return prisma().rule.create({
    data: {
      name: "No games",
      kind: RuleKind.filter,
      mode: data.mode ?? RuleMode.always,
      picks: data.picks ?? ["dpi:8", "app:5", "GAMBLING"],
      sitesDeny: data.sitesDeny ?? [],
      askable: data.askable ?? [],
      groups: { create: groupIds.map((groupId) => ({ groupId })) },
    },
  });
}

describe("per-item lifts on the mock gateway", () => {
  let admin: SessionAuth;

  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold();
    catalogOverride.value = undefined;
    admin = await pairingAdminAuth();
  });

  afterEach(() => {
    setReconcileClientForTests(undefined);
  });

  async function household() {
    const client = fixtureUnifiClient();
    client.state.contentCategories = ["FAMILY", "GAMBLING", "ADVERTISEMENT"];
    setReconcileClientForTests(client);
    const kid = await prisma().group.create({ data: { kind: GroupKind.family, name: "Kid" } });
    const teen = await prisma().group.create({ data: { kind: GroupKind.family, name: "Teen" } });
    await seedDevice({ mac: KID, groupId: kid.id });
    await seedDevice({ mac: TEEN, groupId: teen.id });
    const rule = await filterRule([kid.id, teen.id], { picks: ["dpi:8", "app:5"] });
    await runReconcileOnce();
    const objects = async () => {
      const rows = await prisma().rulePolicy.findMany({ where: { ruleId: rule.id } });
      return new Map(rows.map((row) => [`${row.windowKey}|${row.groupKey}`, JSON.stringify(client.state.policies.find((policy) => policy.id === row.unifiPolicyId) ?? client.state.contentPolicies.find((policy) => policy._id === row.unifiPolicyId) ?? row.unifiPolicyId)]));
    };
    return { client, kid, teen, rule, objects };
  }

  it("lifts one item for one group, leaving every other item and the other group's objects as they were", async () => {
    const { client, kid, teen, rule, objects } = await household();
    const before = await objects();
    expect([...before.keys()].filter((key) => key.endsWith(kid.id)).sort()).toEqual(["always+apps|" + kid.id, "always|" + kid.id].sort());

    const lifted = await allow(admin, kid.id, rule.id, { item: "dpi:8", until: new Date(Date.now() + 30 * MINUTE).toISOString() });
    expect(lifted.status).toBe(200);
    const body = (await lifted.json()) as { rule: Rule };
    expect(body.rule.itemLifts).toEqual([{ groupId: kid.id, item: "dpi:8", until: expect.any(String), appliesAt: expect.any(String), by: { accountId: expect.any(String), name: expect.any(String) } }]);
    expect(Date.parse(body.rule.itemLifts![0]!.appliesAt)).toBeGreaterThan(Date.now());
    await runReconcileOnce();

    const after = await objects();
    // The kid's category object goes; their apps object, and every teen object, stay as they were.
    expect(after.has("always|" + kid.id)).toBe(false);
    for (const key of ["always+apps|" + kid.id, "always|" + teen.id, "always+apps|" + teen.id]) {
      expect(after.get(key)).toBe(before.get(key));
    }
    const kidMacs = client.state.policies.filter((policy) => policyMacs(policy).includes(KID));
    expect(kidMacs.length).toBeGreaterThan(0);

    // The lift ends on its own once its time is up, and the item blocks again.
    await prisma().ruleItemLift.updateMany({ where: { ruleId: rule.id }, data: { until: new Date(Date.now() - MINUTE) } });
    await runReconcileOnce();
    expect(await prisma().ruleItemLift.count()).toBe(0);
    expect((await objects()).has("always|" + kid.id)).toBe(true);
  });

  it("ends one item's lift with disallow, and a lift until disallowed", async () => {
    const { kid, rule } = await household();
    expect((await allow(admin, kid.id, rule.id, { item: "app:5" })).status).toBe(200);
    expect(await prisma().ruleItemLift.findMany()).toEqual([expect.objectContaining({ itemKey: "app:5", until: null })]);
    expect((await disallow(admin, kid.id, rule.id, { item: "app:5" })).status).toBe(200);
    expect(await prisma().ruleItemLift.count()).toBe(0);
  });
});

describe("per-item lifts and asks", () => {
  let admin: SessionAuth;
  let child: SessionAuth;
  let emma: { id: string };

  beforeEach(async () => {
    await resetDatabase();
    await prisma().household.update({ where: { id: "default" }, data: { timezone: "UTC" } });
    catalogOverride.value = CATALOG;
    admin = await pairingAdminAuth();
    emma = await prisma().group.create({ data: { kind: GroupKind.family, name: "Emma" } });
    child = bearer((await pairChildPhone(admin, emma.id)).token);
  });

  it("refuses an item lift on a v1 rule, an item the rule doesn't block, a rule that's off, and a past time", async () => {
    const v1 = await prisma().rule.create({ data: { name: "Games", kind: RuleKind.category, mode: RuleMode.always, targetIds: [8], groups: { create: { groupId: emma.id } } } });
    expect(await error(await allow(admin, emma.id, v1.id, { item: "dpi:8" }))).toMatchObject({ code: "invalid_request" });
    const rule = await filterRule([emma.id]);
    expect(await error(await allow(admin, emma.id, rule.id, { item: "dpi:9" }))).toMatchObject({ code: "invalid_request" });
    expect(await error(await allow(admin, emma.id, rule.id, { item: "dpi:8", until: new Date(Date.now() - MINUTE).toISOString() }))).toMatchObject({ code: "invalid_request" });
    expect(await error(await disallow(admin, emma.id, rule.id, { item: 5 }))).toMatchObject({ code: "invalid_request" });
    expect(await error(await allow(admin, emma.id, "internet", { item: "dpi:8", askId: undefined, overlaps: "keep", until: null }))).toMatchObject({ code: expect.any(String) });
    expect(await error(await allow(admin, emma.id, rule.id, { overlaps: "keep" }))).toMatchObject({ code: "invalid_request" });
    const other = await prisma().group.create({ data: { kind: GroupKind.family, name: "Other" } });
    expect((await allow(admin, other.id, rule.id, { item: "dpi:8" })).status).toBe(404);
    expect((await allow(admin, emma.id, "missing", { item: "dpi:8" })).status).toBe(404);
    // A rule-wide verb takes no item.
    expect(await error(await ruleAllowRoute(post(`/api/v1/rules/${rule.id}/allow`, admin, { item: "dpi:8" }), { params: Promise.resolve({ id: rule.id }) }))).toMatchObject({ code: "invalid_request" });
    await prisma().rule.update({ where: { id: rule.id }, data: { enabled: false } });
    expect(await error(await allow(admin, emma.id, rule.id, { item: "dpi:8" }))).toMatchObject({ code: "rule_off" });
  });

  it("names items that share sites before lifting, and lifts both or one as the parent chooses", async () => {
    const rule = await filterRule([emma.id], { picks: ["GAMBLING", "ADVERTISEMENT"] });
    const first = await allow(admin, emma.id, rule.id, { item: "GAMBLING" });
    expect(first.status).toBe(409);
    const refused = await error(first);
    expect(refused).toMatchObject({ code: "item_overlaps", overlaps: [{ item: "ADVERTISEMENT", text: expect.stringContaining("share some websites") }] });
    expect(await prisma().ruleItemLift.count()).toBe(0);
    expect((await allow(admin, emma.id, rule.id, { item: "GAMBLING", overlaps: "keep" })).status).toBe(200);
    expect((await prisma().ruleItemLift.findMany()).map((lift) => lift.itemKey)).toEqual(["GAMBLING"]);
    expect((await allow(admin, emma.id, rule.id, { item: "GAMBLING", overlaps: "lift" })).status).toBe(200);
    expect((await prisma().ruleItemLift.findMany()).map((lift) => lift.itemKey).sort()).toEqual(["ADVERTISEMENT", "GAMBLING"]);
    // With no catalog to read, nothing can be named, so the lift goes ahead.
    catalogOverride.value = null;
    await prisma().ruleItemLift.deleteMany();
    expect((await allow(admin, emma.id, rule.id, { item: "GAMBLING" })).status).toBe(200);
  });

  it("starts adult content and Security items with asking off, keeps a kept item's setting, and drops a removed item's lifts", async () => {
    const created = await createRuleRoute(
      post("/api/v1/rules", admin, { name: "Filter", kind: "filter", mode: "always", groupIds: [emma.id], picks: ["FAMILY", "GAMBLING", "MALWARE", "app:5"], sitesDeny: ["example.com"] }),
    );
    expect(created.status).toBe(201);
    const rule = ((await created.json()) as { rule: Rule }).rule;
    expect(rule.askable).toEqual(["GAMBLING", "app:5", "site:example.com"]);
    await allow(admin, emma.id, rule.id, { item: "app:5" });
    const patch = (body: unknown) => patchRuleRoute(request(`/api/v1/rules/${rule.id}`, { method: "PATCH", auth: admin, headers: json, body: JSON.stringify(body) }), { params: Promise.resolve({ id: rule.id }) });
    // Turned off by the parent, it stays off through an edit; a new item starts at its default.
    expect((await patch({ askable: ["app:5", "nope"] })).status).toBe(200);
    const edited = ((await (await patch({ picks: ["FAMILY", "app:5", "app:6"] })).json()) as { rule: Rule }).rule;
    expect(edited.askable).toEqual(["app:5", "app:6"]);
    expect(await prisma().ruleItemLift.count()).toBe(1);
    await patch({ picks: ["FAMILY", "app:6"] });
    expect(await prisma().ruleItemLift.count()).toBe(0);
    // With no catalog, a new item starts off.
    catalogOverride.value = null;
    expect(((await (await patch({ picks: ["FAMILY", "app:6", "app:7"] })).json()) as { rule: Rule }).rule.askable).toEqual(["app:6"]);
  });

  it("lets a child ask for one item, never one whose asking is off, and a parent's yes lifts that item (C3)", async () => {
    const rule = await filterRule([emma.id], { picks: ["FAMILY", "GAMBLING"], sitesDeny: ["example.com"], askable: ["GAMBLING", "site:example.com"] });
    expect(await error(await ask(child, emma.id, { about: "rule", ruleId: rule.id, minutes: 30, item: "FAMILY" }))).toMatchObject({ code: "not_askable" });
    expect((await ask(child, emma.id, { about: "rule", ruleId: rule.id, minutes: 30, item: "MALWARE" })).status).toBe(404);
    // An always-on rule: asking for one item is allowed, as a whole-rule ask is not.
    expect(await error(await ask(child, emma.id, { about: "rule", ruleId: rule.id, minutes: 30 }))).toMatchObject({ code: "always_on" });
    const filed = await ask(child, emma.id, { about: "rule", ruleId: rule.id, minutes: 30, item: "GAMBLING" });
    expect(filed.status).toBe(200);
    const waiting = ((await filed.json()) as { group: Group }).group.ask!;
    expect(waiting).toMatchObject({ about: "rule", ruleId: rule.id, state: "waiting" });
    const listed = ((await (await listRulesRoute(request("/api/v1/rules", { auth: admin }))).json()) as { rules: Rule[] }).rules;
    expect(listed.find((item) => item.id === rule.id)!.itemAsks).toEqual([{ askId: waiting.id, groupId: emma.id, item: "GAMBLING" }]);

    const yes = await allow(admin, emma.id, rule.id, { askId: waiting.id, overlaps: "keep" });
    expect(yes.status).toBe(200);
    const lift = await prisma().ruleItemLift.findFirstOrThrow();
    expect(lift.itemKey).toBe("GAMBLING");
    expect(Math.abs(lift.until!.getTime() - (Date.now() + 30 * MINUTE))).toBeLessThan(MINUTE);
    // Lifted already: nothing to ask for.
    expect(await error(await ask(child, emma.id, { about: "rule", ruleId: rule.id, minutes: 30, item: "GAMBLING" }))).toMatchObject({ code: "not_blocked" });
  });

  it("answers with something different: a parent's own time, or another item of the rule", async () => {
    const rule = await filterRule([emma.id], { picks: ["GAMBLING", "app:5"], askable: ["GAMBLING", "app:5"] });
    const waiting = ((await (await ask(child, emma.id, { about: "rule", ruleId: rule.id, minutes: 30, item: "app:5" })).json()) as { group: Group }).group.ask!;
    const until = new Date(Date.now() + 90 * MINUTE).toISOString();
    expect((await allow(admin, emma.id, rule.id, { askId: waiting.id, item: "GAMBLING", until, overlaps: "keep" })).status).toBe(200);
    expect(await prisma().ruleItemLift.findMany()).toEqual([expect.objectContaining({ itemKey: "GAMBLING", until: new Date(until) })]);
  });

  it("C14: the first answer to an ask wins, and the second parent sees it", async () => {
    const rule = await filterRule([emma.id], { picks: ["GAMBLING"], askable: ["GAMBLING"] });
    const first = ((await (await ask(child, emma.id, { about: "rule", ruleId: rule.id, minutes: 30, item: "GAMBLING" })).json()) as { group: Group }).group.ask!;
    // Two parents at once: one says yes, the other no. One wins; the other gets 409 with the answer that stood.
    const [yes, no] = await Promise.all([allow(admin, emma.id, rule.id, { askId: first.id, overlaps: "keep" }), decline(admin, emma.id, first.id)]);
    const statuses = [yes.status, no.status].sort();
    expect(statuses).toEqual([200, 409]);
    const loser = yes.status === 409 ? yes : no;
    const closed = await error(loser);
    expect(closed).toMatchObject({ code: "ask_closed", answer: { state: yes.status === 200 ? "yes" : "no", by: { name: expect.any(String) }, at: expect.any(String) } });
    expect(closed.message).toMatch(/already answered (yes|no)/);
    // A whole-rule ask's yes takes no item.
    const day = await prisma().rule.create({
      data: { name: "Homework", kind: RuleKind.internet, mode: RuleMode.scheduled, groups: { create: { groupId: emma.id } }, windows: { create: [{ position: 0, name: "", days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "23:59" }] } },
    });
    await prisma().ask.updateMany({ data: { state: "ended" } });
    const whole = ((await (await ask(child, emma.id, { about: "rule", ruleId: day.id, minutes: 30 })).json()) as { group: Group }).group.ask!;
    expect(await error(await allow(admin, emma.id, day.id, { askId: whole.id, item: "x" }))).toMatchObject({ code: "invalid_request" });
  });

  it("shows a child every filter rule, always-on included, with neutral names for what they can't ask for", async () => {
    const rule = await filterRule([emma.id], { picks: ["FAMILY", "MALWARE", "GAMBLING", "app:5"], askable: ["GAMBLING"] });
    await prisma().ruleItemLift.create({ data: { ruleId: rule.id, groupId: emma.id, itemKey: "GAMBLING", until: new Date(Date.now() + 30 * MINUTE), byName: "Parent" } });
    await prisma().ruleItemLift.create({ data: { ruleId: rule.id, groupId: emma.id, itemKey: "FAMILY", until: null, byName: "Parent" } });
    const response = await listRulesRoute(request("/api/v1/rules", { auth: child }));
    const rules = ((await response.json()) as { rules: Rule[] }).rules;
    const seen = rules.find((item) => item.id === rule.id)!;
    expect(seen.picks).toEqual(["GAMBLING"]);
    expect(seen.items).toEqual([
      { item: "GAMBLING", name: "Gambling", askable: true },
      { name: "Adult content", askable: false },
      { name: "Safety", askable: false },
      { name: "Always on", askable: false },
    ]);
    expect(seen.itemLifts).toEqual([expect.objectContaining({ item: "GAMBLING" })]);
    expect(JSON.stringify(seen)).not.toContain("MALWARE");
    const group = { id: emma.id, name: "Emma", suspension: { active: false, until: null, by: null }, allowance: { active: false, until: null, by: null } } as unknown as Group;
    const day = groupDayOf(group, rules, "UTC", new Date());
    expect(day.filters).toEqual([
      expect.objectContaining({ ruleId: rule.id, mode: "always", items: expect.arrayContaining([expect.objectContaining({ item: "GAMBLING", allowed: { by: "Parent", until: expect.any(String) } })]) }),
    ]);
  });
});
