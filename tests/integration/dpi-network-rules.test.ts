import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GroupKind, RuleKind, RuleMode, RuleScope } from "@prisma/client";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { GET as listRules, POST as createRule } from "@/app/api/v1/rules/route";
import { DELETE as deleteRule, PATCH as patchRule } from "@/app/api/v1/rules/[id]/route";
import { POST as turnOnRule } from "@/app/api/v1/rules/[id]/on/route";
import { PUT as putUnifiSettings } from "@/app/api/v1/settings/unifi/route";
import { prisma } from "@/server/db";
import { pruneNetworkScopedRulesForScope } from "@/server/network-rules";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { authFromLogin, request } from "../helpers/http";
import {
  INTERNAL_NETWORK,
  INTERNAL_ZONE,
  IOT_NETWORK,
  configureConnectedHousehold,
  resetDatabase,
} from "../helpers/db";
import { fixtureUnifiClient } from "../helpers/unifi-world";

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

async function withMockKey() {
  await prisma().household.update({
    where: { id: "default" },
    data: {
      unifiKeyCiphertext: Buffer.from("x"),
      unifiKeyIv: Buffer.from("y"),
      unifiKeyAuthTag: Buffer.from("z"),
      unifiKeyLastFour: "mock",
    },
  });
  process.env.FAMILYFI_MODE = "dev";
}

describe("Phase 3 network-scoped DPI", () => {
  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold({
      manageAllNetworks: false,
      managedNetworkIds: [INTERNAL_NETWORK],
    });
    await withMockKey();
  });

  afterEach(() => {
    setReconcileClientForTests(undefined);
  });

  it("requires auth for network-scoped rule create", async () => {
    expect(
      (
        await createRule(
          request("/api/v1/rules", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              name: "Video",
              kind: "category",
              scope: "network",
              networkIds: [INTERNAL_NETWORK],
              targetIds: [4],
              mode: "always",
            }),
          }),
        )
      ).status,
    ).toBe(401);
  });

  it("rejects unmanaged network ids and empty managed list", async () => {
    const auth = await signedIn();
    const unmanaged = await createRule(
      request("/api/v1/rules", {
        method: "POST",
        auth,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Video",
          kind: "category",
          scope: "network",
          networkIds: [IOT_NETWORK],
          targetIds: [4],
          mode: "always",
        }),
      }),
    );
    expect(unmanaged.status).toBe(400);
    const body = (await unmanaged.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe("unmanaged_network");

    await prisma().household.update({
      where: { id: "default" },
      data: { unifiManageAllNetworks: false, unifiManagedNetworkIds: [] },
    });
    const empty = await createRule(
      request("/api/v1/rules", {
        method: "POST",
        auth,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Video",
          kind: "category",
          scope: "network",
          networkIds: [INTERNAL_NETWORK],
          targetIds: [4],
          mode: "always",
        }),
      }),
    );
    expect(empty.status).toBe(409);
    expect(((await empty.json()) as { error?: { code?: string } }).error?.code).toBe("empty_managed_networks");
  });

  it("reconcile CUD asserts NETWORK source body; update/delete work", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    const auth = await signedIn();

    const created = await createRule(
      request("/api/v1/rules", {
        method: "POST",
        auth,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Video",
          kind: "category",
          scope: "network",
          networkIds: [INTERNAL_NETWORK],
          targetIds: [4],
          mode: "always",
        }),
      }),
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      rule: { id: string; scope: string; networkIds: string[]; groupIds: string[] };
    };
    expect(createdBody.rule.scope).toBe("network");
    expect(createdBody.rule).not.toHaveProperty("groupIds");
    expect(createdBody.rule.networkIds).toEqual([INTERNAL_NETWORK]);

    expect(await runReconcileOnce()).toBe(true);
    const createCall = client.calls.find(
      (call) =>
        call.method === "POST" &&
        (call.body as { source?: { trafficFilter?: { type?: string } } })?.source?.trafficFilter?.type === "NETWORK",
    );
    expect(createCall).toBeTruthy();
    const createBody = createCall!.body as {
      enabled: boolean;
      source: {
        zoneId: string;
        trafficFilter: { type: string; networkFilter: { matchOpposite: boolean; networkIds: string[] } };
      };
      destination: {
        trafficFilter: { type: string; applicationCategoryFilter: { applicationCategoryIds: number[] } };
      };
      schedule?: unknown;
    };
    expect(createBody.source.trafficFilter.type).toBe("NETWORK");
    expect(createBody.source.trafficFilter.networkFilter.matchOpposite).toBe(false);
    expect(createBody.source.trafficFilter.networkFilter.networkIds).toEqual([INTERNAL_NETWORK]);
    expect(createBody.source.zoneId).toBe(INTERNAL_ZONE);
    expect(createBody.destination.trafficFilter.type).toBe("APPLICATION_CATEGORY");
    expect(createBody.destination.trafficFilter.applicationCategoryFilter.applicationCategoryIds).toEqual([4]);
    expect(createBody.schedule).toBeUndefined();

    const ownership = await prisma().rulePolicy.findFirst({ where: { ruleId: createdBody.rule.id } });
    expect(ownership?.unifiPolicyId).toBeTruthy();

    const patched = await patchRule(
      request(`/api/v1/rules/${createdBody.rule.id}`, {
        method: "PATCH",
        auth,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetIds: [24] }),
      }),
      { params: Promise.resolve({ id: createdBody.rule.id }) },
    );
    expect(patched.status).toBe(200);

    const deleted = await deleteRule(
      request(`/api/v1/rules/${createdBody.rule.id}`, { method: "DELETE", auth }),
      { params: Promise.resolve({ id: createdBody.rule.id }) },
    );
    expect(deleted.status).toBe(200);
    expect(await prisma().rule.count({ where: { id: { notIn: ["quarantine", "protections", "countries"] } } })).toBe(0);
  });

  it("Settings descope prunes network ids and deletes orphan rules (no silent desired-state orphan)", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);

    await prisma().household.update({
      where: { id: "default" },
      data: {
        unifiManageAllNetworks: false,
        unifiManagedNetworkIds: [INTERNAL_NETWORK, IOT_NETWORK],
      },
    });

    const rule = await prisma().rule.create({
      data: {
        name: "Network rule",
        kind: RuleKind.category,
        scope: RuleScope.network,
        networkIds: [INTERNAL_NETWORK, IOT_NETWORK],
        targetIds: [8],
        enabled: true,
        mode: RuleMode.always,
      },
    });
    const orphanOnly = await prisma().rule.create({
      data: {
        name: "Network rule",
        kind: RuleKind.app,
        scope: RuleScope.network,
        networkIds: [IOT_NETWORK],
        targetIds: [10001],
        enabled: true,
        mode: RuleMode.always,
      },
    });

    // Simulate Settings narrowing managed list to INTERNAL only.
    const scope = { manageAllNetworks: false, managedNetworkIds: [INTERNAL_NETWORK] };
    await prisma().household.update({
      where: { id: "default" },
      data: {
        unifiManageAllNetworks: false,
        unifiManagedNetworkIds: [INTERNAL_NETWORK],
      },
    });
    const result = await pruneNetworkScopedRulesForScope(scope);
    expect(result.pruned).toBe(1);
    expect(result.deleted).toBe(1);

    const kept = await prisma().rule.findUnique({ where: { id: rule.id } });
    expect(kept?.networkIds).toEqual([INTERNAL_NETWORK]);
    expect(await prisma().rule.findUnique({ where: { id: orphanOnly.id } })).toBeNull();

    // Also assert Settings PUT path invokes prune (via saveManagedNetworks).
    const auth = await signedIn();
    await prisma().rule.create({
      data: {
        name: "Network rule",
        kind: RuleKind.category,
        scope: RuleScope.network,
        networkIds: [INTERNAL_NETWORK],
        targetIds: [4],
        enabled: true,
        mode: RuleMode.always,
      },
    });
    const put = await putUnifiSettings(
      request("/api/v1/settings/unifi", {
        method: "PUT",
        auth,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ manageAllNetworks: false, managedNetworkIds: [] }),
      }),
    );
    expect(put.status).toBe(200);
    expect(await prisma().rule.count({ where: { scope: RuleScope.network } })).toBe(0);
  });

  it("lists network rules alongside group rules", async () => {
    const auth = await signedIn();
    await prisma().rule.create({
      data: {
        name: "Network rule",
        kind: RuleKind.category,
        scope: RuleScope.network,
        networkIds: [INTERNAL_NETWORK],
        targetIds: [4],
        enabled: true,
        mode: RuleMode.always,
      },
    });
    const listed = await listRules(request("/api/v1/rules", { auth }));
    expect(listed.status).toBe(200);
    const body = (await listed.json()) as { rules: { scope: string; networkIds: string[] }[] };
    expect(body.rules.some((r) => r.scope === "network" && r.networkIds.includes(INTERNAL_NETWORK))).toBe(true);
  });

  describe("Lock DNS and Block countries", () => {
    async function patch(auth: Awaited<ReturnType<typeof signedIn>>, id: string, body: object) {
      return patchRule(
        request(`/api/v1/rules/${id}`, { method: "PATCH", auth, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
        { params: Promise.resolve({ id }) },
      );
    }
    type Body = { rule: { scope: string; groupIds: string[]; networkIds: string[]; enabled: boolean }; error?: { code: string } };
    const sources = (client: ReturnType<typeof fixtureUnifiClient>, prefix: string) =>
      client.state.policies
        .filter((policy) => policy.name.startsWith(prefix))
        .map((policy) => policy.source.trafficFilter as { type: string; networkFilter?: { networkIds: string[] } });

    it("apply to whole networks like any rule, with the network as each policy's source", async () => {
      const client = fixtureUnifiClient();
      setReconcileClientForTests(client);
      const auth = await signedIn();
      const emma = await prisma().group.create({ data: { kind: GroupKind.family, name: "Emma", monogram: "E" } });

      const dns = await patch(auth, "protections", { scope: "network", networkIds: [INTERNAL_NETWORK], picks: ["workarounds"] });
      expect(dns.status).toBe(200);
      const onNetworks = ((await dns.json()) as Body).rule;
      expect(onNetworks).toMatchObject({ scope: "network", networkIds: [INTERNAL_NETWORK], enabled: true });
      expect(onNetworks).not.toHaveProperty("groupIds");
      // Naming only networks takes that scope, as an app that sends only groups takes them back.
      const countries = await patch(auth, "countries", { networkIds: [INTERNAL_NETWORK], enabled: true });
      const countriesOnNetworks = ((await countries.json()) as Body).rule;
      expect(countriesOnNetworks).toMatchObject({ scope: "network", networkIds: [INTERNAL_NETWORK] });
      expect(countriesOnNetworks).not.toHaveProperty("groupIds");

      expect(await runReconcileOnce()).toBe(true);
      const lockDns = sources(client, "FamilyFi Block workarounds");
      expect(lockDns).toHaveLength(4);
      expect(lockDns.every((filter) => filter.type === "NETWORK" && filter.networkFilter?.networkIds.join() === INTERNAL_NETWORK)).toBe(true);
      expect(sources(client, "FamilyFi Block countries")).toEqual([{ type: "NETWORK", networkFilter: { matchOpposite: false, networkIds: [INTERNAL_NETWORK] } }]);

      // Only managed networks, as for any rule.
      expect(((await (await patch(auth, "protections", { networkIds: [IOT_NETWORK] })).json()) as Body).error?.code).toBe("unmanaged_network");
      // Sending groups too leaves the rule on networks, so the networks are still checked.
      const both = await patch(auth, "protections", { groupIds: [emma.id], networkIds: [IOT_NETWORK] });
      expect(((await both.json()) as Body).error?.code).toBe("unmanaged_network");
      expect(((await (await patch(auth, "countries", { scope: "network", networkIds: [] })).json()) as Body).error?.code).toBe("invalid_networks");

      // Back to people and things with none picked, Household protections covers everyone.
      const back = (await (await patch(auth, "protections", { scope: "group" })).json()) as Body;
      expect(back.rule).toMatchObject({ scope: "group", groupIds: [] });
      expect(back.rule).not.toHaveProperty("networkIds");
      const countriesBack = ((await (await patch(auth, "countries", { groupIds: [emma.id] })).json()) as Body).rule;
      expect(countriesBack).toMatchObject({ scope: "group" });
      expect(countriesBack).not.toHaveProperty("networkIds");
    });

    it("leave the household's own DNS alone on whole networks, and keep their networks when switched on", async () => {
      const client = fixtureUnifiClient();
      setReconcileClientForTests(client);
      for (const network of client.state.networks) {
        network.ipv4Configuration!.dhcpConfiguration = { mode: "SERVER", dnsServerIpAddressesOverride: ["1.1.1.3"] };
      }
      const auth = await signedIn();
      await patch(auth, "protections", { scope: "network", networkIds: [INTERNAL_NETWORK], picks: ["workarounds"] });
      // Turned on while it holds a pick, it keeps its networks.
      const on = await turnOnRule(request("/api/v1/rules/protections/on", { method: "POST", auth }), { params: Promise.resolve({ id: "protections" }) });
      const switchedOn = ((await on.json()) as Body).rule;
      expect(switchedOn).toMatchObject({ enabled: true, scope: "network", networkIds: [INTERNAL_NETWORK] });
      expect(switchedOn).not.toHaveProperty("groupIds");
      expect(await runReconcileOnce()).toBe(true);
      const ports = client.state.policies.find((policy) => policy.name === "FamilyFi Block workarounds")!;
      expect(ports.destination.trafficFilter).toMatchObject({
        type: "IP_ADDRESS",
        ipAddressFilter: { matchOpposite: true, items: [{ type: "IP_ADDRESS", value: "1.1.1.3" }] },
      });
    });

    it("go back to people and things, off, when Settings stops managing their networks", async () => {
      const auth = await signedIn();
      await patch(auth, "countries", { scope: "network", networkIds: [INTERNAL_NETWORK], enabled: true });
      await patch(auth, "protections", { scope: "network", networkIds: [INTERNAL_NETWORK], picks: ["workarounds"] });
      const result = await pruneNetworkScopedRulesForScope({ manageAllNetworks: false, managedNetworkIds: [IOT_NETWORK] });
      expect(result).toEqual({ pruned: 2, deleted: 0 });
      const kept = await prisma().rule.findUniqueOrThrow({ where: { id: "countries" } });
      expect([kept.scope, kept.networkIds, kept.enabled]).toEqual([RuleScope.group, [], false]);
      // Household protections stays on networks, covering none: back on groups it would cover everyone.
      const protections = await prisma().rule.findUniqueOrThrow({ where: { id: "protections" } });
      expect([protections.scope, protections.networkIds, protections.picks]).toEqual([RuleScope.network, [], ["workarounds"]]);
    });

    it("leave every other rule with the scope it was made with", async () => {
      const auth = await signedIn();
      const rule = await prisma().rule.create({
        data: { name: "Network rule", kind: RuleKind.category, scope: RuleScope.network, networkIds: [INTERNAL_NETWORK], targetIds: [4], enabled: true, mode: RuleMode.always },
      });
      const response = await patch(auth, rule.id, { scope: "group", groupIds: [] });
      expect([response.status, ((await response.json()) as Body).error?.code]).toEqual([400, "invalid_request"]);
      expect((await patch(auth, rule.id, { scope: "network", targetIds: [8] })).status).toBe(200);
    });
  });
});
