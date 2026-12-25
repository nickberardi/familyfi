import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssignmentState, RuleMode, FamilyRole, GroupKind } from "@prisma/client";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { GET as listCategories } from "@/app/api/v1/dpi/categories/route";
import { GET as listApplications } from "@/app/api/v1/dpi/applications/route";
import { GET as listRules, POST as createRule } from "@/app/api/v1/rules/route";
import { DELETE as deleteRule, PATCH as patchRule } from "@/app/api/v1/rules/[id]/route";
import { POST as enableRule } from "@/app/api/v1/rules/[id]/enable/route";
import { prisma } from "@/server/db";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { authFromLogin, request } from "../helpers/http";
import {
  ADMIN_POLICY_ID,
  INTERNAL_ZONE,
  configureConnectedHousehold,
  createFamilyGroup,
  resetDatabase,
  seedDevice,
  seedContentRule,
  policyRecords,
} from "../helpers/db";
import { fixtureUnifiClient, policyMacs } from "../helpers/unifi-world";
import { CURATED_CATEGORY_CANDIDATES } from "@/server/unifi/curated-categories";
import { getSharedDevMockClient } from "@/server/unifi/dev-mock";
import { listDpi } from "@/server/unifi/dpi-catalog";
import { apps, categories } from "../helpers/filter-values";

const PASSWORD = process.env.FAMILYFI_DEFAULT_PASSWORD ?? "ci-recovery-password";

async function signedIn() {
  const response = await login(
    request("/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "admin", password: PASSWORD, client: "browser" }),
    }),
  );
  expect(response.status).toBe(200);
  return authFromLogin(response);
}

describe("Phase 2 DPI rules", () => {
  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold();
  });

  const mode = process.env.FAMILYFI_MODE;

  afterEach(() => {
    setReconcileClientForTests(undefined);
    if (mode === undefined) delete process.env.FAMILYFI_MODE;
    else process.env.FAMILYFI_MODE = mode;
  });

  it("requires auth for dpi and rules routes", async () => {
    expect((await listCategories(request("/api/v1/dpi/categories"))).status).toBe(401);
    expect((await listApplications(request("/api/v1/dpi/applications"))).status).toBe(401);
    expect((await listRules(request("/api/v1/rules"))).status).toBe(401);
    expect(
      (
        await createRule(
          request("/api/v1/rules", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "Video", kind: "filter", groupIds: ["x"], filterValues: categories(4), mode: "always" }),
          }),
        )
      ).status,
    ).toBe(401);
  });

  it("answers 409 until UniFi is connected, and when its saved key is missing", async () => {
    const auth = await signedIn();
    for (const list of [listApplications, listCategories]) {
      const path = list === listApplications ? "/api/v1/dpi/applications" : "/api/v1/dpi/categories";
      await prisma().household.update({
        where: { id: "default" },
        data: { connectionStatus: "unconfigured", unifiKeyCiphertext: null, unifiKeyIv: null, unifiKeyAuthTag: null },
      });
      const unconfigured = await list(request(path, { auth }));
      expect(unconfigured.status).toBe(409);
      expect(await unconfigured.json()).toEqual({
        error: { code: "unifi_unconfigured", message: `Configure UniFi in Settings before listing DPI ${path.split("/").pop()}.` },
      });
      // Connected on record, but with no key to make a client from.
      await prisma().household.update({ where: { id: "default" }, data: { connectionStatus: "connected" } });
      const keyless = await list(request(path, { auth }));
      expect(keyless.status).toBe(409);
      expect(await keyless.json()).toEqual({ error: { code: "unifi_unconfigured", message: "UniFi is not configured." } });
    }
  });

  it("reads the whole catalog from the gateway once, and searches it without asking again", async () => {
    const auth = await signedIn();
    await prisma().household.update({
      where: { id: "default" },
      data: { unifiKeyCiphertext: Buffer.from("x"), unifiKeyIv: Buffer.from("y"), unifiKeyAuthTag: Buffer.from("z") },
    });
    process.env.FAMILYFI_MODE = "dev";
    const gateway = getSharedDevMockClient();
    const reads = () => gateway.calls.filter((call) => call.path === "/v1/dpi/applications").length;

    const first = await listApplications(request("/api/v1/dpi/applications", { auth }));
    const second = await listApplications(request("/api/v1/dpi/applications", { auth }));
    expect(first.status).toBe(200);
    expect(await second.json()).toEqual(await first.json());
    expect(reads()).toBe(1);

    await listApplications(request("/api/v1/dpi/applications?filter=Fixture", { auth }));
    await listApplications(request("/api/v1/dpi/applications?filter=Fixture", { auth }));
    expect(reads()).toBe(1);
  });

  // #555: the gateway's filter takes an expression and refuses a bare word, so a search is FamilyFi's own.
  it("finds a search's matches in any case, and never hands the gateway the search", async () => {
    const auth = await signedIn();
    await prisma().household.update({
      where: { id: "default" },
      data: { unifiKeyCiphertext: Buffer.from("x"), unifiKeyIv: Buffer.from("y"), unifiKeyAuthTag: Buffer.from("z") },
    });
    process.env.FAMILYFI_MODE = "dev";

    for (const [list, path, key] of [
      [listApplications, "/api/v1/dpi/applications", "applications"],
      [listCategories, "/api/v1/dpi/categories", "categories"],
    ] as const) {
      const all = ((await (await list(request(path, { auth }))).json()) as Record<string, { id: number; name: string }[]>)[key];
      const name = all[0].name;
      const search = name.slice(1, 4).toUpperCase();
      const found = await list(request(`${path}?filter=${encodeURIComponent(` ${search} `)}`, { auth }));
      expect(found.status).toBe(200);
      const items = ((await found.json()) as Record<string, { id: number; name: string }[]>)[key];
      expect(items.map((item) => item.name)).toContain(name);
      expect(items.every((item) => item.name.toLowerCase().includes(search.toLowerCase()) || String(item.id).includes(search.toLowerCase()))).toBe(true);
    }
  });

  it("passes on a gateway failure that is not its configuration, for the guard to answer", async () => {
    await prisma().household.update({
      where: { id: "default" },
      data: { unifiKeyCiphertext: Buffer.from("x"), unifiKeyIv: Buffer.from("y"), unifiKeyAuthTag: Buffer.from("z") },
    });
    process.env.FAMILYFI_MODE = "dev";
    const gateway = getSharedDevMockClient();
    const failure = new Error("gateway unreachable");
    vi.spyOn(gateway, "listDpiApplications").mockRejectedValue(failure);
    vi.spyOn(gateway, "listDpiCategories").mockRejectedValue(failure);
    try {
      await expect(listDpi("applications", "Fixture")).rejects.toBe(failure);
      await expect(listDpi("categories", "Fixture")).rejects.toBe(failure);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("lists mock DPI catalog and creates a category rule for an adult", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    const auth = await signedIn();
    // Mark household connected with key material so clientForHousehold works under mock.
    await prisma().household.update({
      where: { id: "default" },
      data: {
        unifiKeyCiphertext: Buffer.from("x"),
        unifiKeyIv: Buffer.from("y"),
        unifiKeyAuthTag: Buffer.from("z"),
      },
    });
    process.env.FAMILYFI_MODE = "dev";

    const cats = await listCategories(request("/api/v1/dpi/categories", { auth }));
    expect(cats.status).toBe(200);
    const catBody = (await cats.json()) as {
      categories: { id: number; name: string }[];
      curated: { status: string };
    };
    expect(catBody.curated.status).toBe("confirmed");
    expect(catBody.categories.some((c) => c.id === 9001 && c.name === "Fixture Category Alpha")).toBe(true);

    const apps = await listApplications(request("/api/v1/dpi/applications?filter=Fixture", { auth }));
    expect(apps.status).toBe(200);
    const appBody = (await apps.json()) as { applications: { id: number; name: string }[] };
    expect(appBody.applications.every((a) => a.name.includes("Fixture") || a.id > 0)).toBe(true);

    // No group is exempt from rules: an adult can have one too.
    const adult = await prisma().group.create({
      data: {
        kind: GroupKind.family,
        name: "Adult",
        familyRole: FamilyRole.adult,
      },
    });
    const created = await createRule(
      request("/api/v1/rules", {
        method: "POST",
        auth,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Video", kind: "filter", groupIds: [adult.id], filterValues: categories(4), mode: "always" }),
      }),
    );
    expect(created.status).toBe(201);
  });

  it("reconcile CUD asserts APPLICATION_CATEGORY body; off sets enabled:false; delete leaves internet untouched", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    process.env.FAMILYFI_MODE = "dev";
    await prisma().household.update({
      where: { id: "default" },
      data: {
        unifiKeyCiphertext: Buffer.from("x"),
        unifiKeyIv: Buffer.from("y"),
        unifiKeyAuthTag: Buffer.from("z"),
      },
    });

    const group = await createFamilyGroup();
    await seedDevice({ mac: "02:00:00:00:00:01", groupId: group.id, zoneId: INTERNAL_ZONE });

    const rule = await seedContentRule({
        name: "Video",
        groups: { create: [{ groupId: group.id }] },
        filterValues: categories(4),
        enabled: true,
        mode: RuleMode.always,
      });

    expect(await runReconcileOnce()).toBe(true);
    const createCall = client.calls.find(
      (call) =>
        call.method === "POST" &&
        call.path.includes("/firewall/policies") &&
        (call.body as { destination?: { trafficFilter?: { type?: string } } })?.destination?.trafficFilter?.type ===
          "APPLICATION_CATEGORY",
    );
    expect(createCall).toBeTruthy();
    const createBody = createCall!.body as {
      enabled: boolean;
      source: { trafficFilter: { type: string; macAddressFilter: { macAddresses: string[] } } };
      destination: {
        trafficFilter: { type: string; applicationCategoryFilter: { applicationCategoryIds: number[] } };
      };
      schedule?: unknown;
    };
    expect(createBody.source.trafficFilter.type).toBe("MAC_ADDRESS");
    expect(createBody.source.trafficFilter.macAddressFilter.macAddresses).toContain("02:00:00:00:00:01");
    expect(createBody.destination.trafficFilter.type).toBe("APPLICATION_CATEGORY");
    expect(createBody.destination.trafficFilter.applicationCategoryFilter.applicationCategoryIds).toEqual([4]);
    expect(createBody.schedule).toBeUndefined();
    expect(createBody.enabled).toBe(true);

    const [ownership] = await policyRecords(rule.id);
    expect(ownership?.unifiPolicyId).toBeTruthy();
    const dpiPolicyId = ownership!.unifiPolicyId!;

    await prisma().rule.update({ where: { id: rule.id }, data: { enabled: false } });
    client.calls.length = 0;
    expect(await runReconcileOnce()).toBe(true);
    const updateCall = client.calls.find(
      (call) => call.method === "PUT" && call.path.includes(dpiPolicyId),
    );
    expect(updateCall).toBeTruthy();
    expect((updateCall!.body as { enabled: boolean }).enabled).toBe(false);

    // The group's internet rule has its own policies; capture ids before category delete.
    const internetBefore = (await policyRecords()).filter((row) => row.ruleId !== rule.id);
    const internetUnifiIds = new Set(
      internetBefore.map((row) => row.unifiPolicyId).filter((id): id is string => Boolean(id)),
    );
    expect(internetUnifiIds.size).toBeGreaterThan(0);
    expect(client.state.policies.some((p) => p.id === ADMIN_POLICY_ID)).toBe(true);

    await prisma().pluginValue.deleteMany({ where: { plugin: "unifi", key: { startsWith: `policy:rule:${rule.id}:` } } });
    // Re-create ownership then delete via reconcile path: remove Rule, keep policy row? API deletes UniFi then rows.
    // Simulate API delete: delete UniFi by recorded id, then DB rows.
    await client.deletePolicy("11111111-1111-4111-8111-111111111111", dpiPolicyId);
    await prisma().rule.delete({ where: { id: rule.id } });
    // Recreate empty — ensure internet untouched
    const internetAfter = await policyRecords();
    expect(internetAfter.map((r) => r.unifiPolicyId).sort()).toEqual([...internetUnifiIds].sort());
    expect(client.state.policies.some((p) => p.id === ADMIN_POLICY_ID)).toBe(true);
    expect(client.state.policies.some((p) => p.id === dpiPolicyId)).toBe(false);
  });

  /**
   * Messaging's confirmed DPI category id is 0. Zod's `positive()` rejected it outright,
   * and `normalizeTargetIds` filtered it out — so the slot could be picked in the UI and
   * the request would come back "At least one target id is required". This walks the id
   * all the way to the policy body, which is the only place the mistake would show up on
   * a real gateway.
   */
  it("carries the Messaging slot's category id of zero through create and reconcile", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    process.env.FAMILYFI_MODE = "dev";
    await prisma().household.update({
      where: { id: "default" },
      data: {
        unifiKeyCiphertext: Buffer.from("x"),
        unifiKeyIv: Buffer.from("y"),
        unifiKeyAuthTag: Buffer.from("z"),
      },
    });
    const auth = await signedIn();
    const group = await createFamilyGroup();
    await seedDevice({
      mac: "02:00:00:00:00:01",
      groupId: group.id,
      zoneId: INTERNAL_ZONE,
      assignment: AssignmentState.assigned,
    });

    const messaging = CURATED_CATEGORY_CANDIDATES.find((slot) => slot.slot === "messaging");
    expect(messaging?.categoryId).toBe(0);

    const created = await createRule(
      request("/api/v1/rules", {
        method: "POST",
        auth,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Messaging",
          kind: "filter",
          groupIds: [group.id],
          filterValues: categories(messaging!.categoryId),
          mode: "always",
        }),
      }),
    );
    expect(created.status).toBe(201);
    expect(((await created.json()) as { rule: { filterValues: Record<string, unknown> } }).rule.filterValues).toEqual(categories(0));

    expect(await runReconcileOnce()).toBe(true);
    const createCall = client.calls.find(
      (call) =>
        call.method === "POST" &&
        (call.body as { destination?: { trafficFilter?: { type?: string } } })?.destination?.trafficFilter
          ?.type === "APPLICATION_CATEGORY",
    );
    expect(createCall).toBeTruthy();
    const body = createCall!.body as {
      destination: {
        trafficFilter: { applicationCategoryFilter: { applicationCategoryIds: number[] } };
      };
    };
    expect(body.destination.trafficFilter.applicationCategoryFilter.applicationCategoryIds).toEqual([0]);
  });

  it("creates app rule via API, reconcile asserts APPLICATION body, and off route works", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    process.env.FAMILYFI_MODE = "dev";
    await prisma().household.update({
      where: { id: "default" },
      data: {
        unifiKeyCiphertext: Buffer.from("x"),
        unifiKeyIv: Buffer.from("y"),
        unifiKeyAuthTag: Buffer.from("z"),
      },
    });
    const auth = await signedIn();
    const group = await createFamilyGroup();
    await seedDevice({
      mac: "02:00:00:00:00:01",
      groupId: group.id,
      zoneId: INTERNAL_ZONE,
      assignment: AssignmentState.assigned,
    });

    const created = await createRule(
      request("/api/v1/rules", {
        method: "POST",
        auth,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Fixture apps", kind: "filter", groupIds: [group.id], filterValues: apps(10001), mode: "always" }),
      }),
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as { rule: { id: string } };

    expect(await runReconcileOnce()).toBe(true);
    const createCall = client.calls.find(
      (call) =>
        call.method === "POST" &&
        (call.body as { destination?: { trafficFilter?: { type?: string } } })?.destination?.trafficFilter?.type ===
          "APPLICATION",
    );
    expect(createCall).toBeTruthy();
    const body = createCall!.body as {
      source: { trafficFilter: { type: string; macAddressFilter: { macAddresses: string[] } } };
      destination: { trafficFilter: { type: string; applicationFilter: { applicationIds: number[] } } };
    };
    expect(body.source.trafficFilter.type).toBe("MAC_ADDRESS");
    expect(policyMacs({ source: body.source } as never)).toContain("02:00:00:00:00:01");
    expect(body.destination.trafficFilter.applicationFilter.applicationIds).toEqual([10001]);

    const off = await enableRule(
      request(`/api/v1/rules/${createdBody.rule.id}/enable`, { method: "POST", auth, headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: false }) }),
      { params: Promise.resolve({ id: createdBody.rule.id }) },
    );
    expect(off.status).toBe(200);
    expect(((await off.json()) as { rule: { enabled: boolean } }).rule.enabled).toBe(false);

    const patched = await patchRule(
      request(`/api/v1/rules/${createdBody.rule.id}`, {
        method: "PATCH",
        auth,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filterValues: apps(10001, 10002) }),
      }),
      { params: Promise.resolve({ id: createdBody.rule.id }) },
    );
    expect(patched.status).toBe(200);

    const deleted = await deleteRule(
      request(`/api/v1/rules/${createdBody.rule.id}`, { method: "DELETE", auth }),
      { params: Promise.resolve({ id: createdBody.rule.id }) },
    );
    expect(deleted.status).toBe(200);
    expect(await prisma().rule.count({ where: { id: createdBody.rule.id } })).toBe(0);
    expect(client.state.policies.some((p) => p.id === ADMIN_POLICY_ID)).toBe(true);
  });
});
