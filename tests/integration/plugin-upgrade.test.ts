/**
 * The merge gate for moving category, app and website rules into the filter plugin: a household
 * set up by the code before the move must sync afterwards without one gateway write. Each
 * `shape-*.json` describes a household with no names in it. Its `.recorded.json` holds what that
 * code left on the gateway and in the records, written once with `UPDATE_PLUGIN_UPGRADE=1` and
 * never again.
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChangeStatus, GroupKind, RuleKind, RuleMode, RuleScope, UpstreamSource } from "@prisma/client";
import { prisma } from "@/server/db";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import type { MockUnifiClient } from "@/server/unifi/mock";
import { ensureUpstreamCategories } from "@/server/upstream-seed";
import { INTERNAL_NETWORK, INTERNAL_ZONE, IOT_NETWORK, IOT_ZONE, configureConnectedHousehold, resetDatabase, seedDevice } from "../helpers/db";
import { fixtureUnifiClient } from "../helpers/unifi-world";

const FOLDER = path.join(__dirname, "..", "fixtures", "plugin-upgrade");
const RECORDING = process.env.UPDATE_PLUGIN_UPGRADE === "1";

type Shape = {
  groups: { id: string; kind: "family" | "things" }[];
  devices: { mac: string; groupId: string; zone: 1 | 2 | null }[];
  /** How many websites each curated category's Categories list blocks. */
  categoryWebsites: Record<string, number>;
  rules: {
    id: string; name: string; useGeneratedName: boolean; kind: "category" | "app" | "domain" | "internet";
    scope: "group" | "network"; enabled: boolean; paused: boolean;
    groupIds: string[]; liftedGroupIds: string[]; networks: 0 | 1;
    targetIds: number[]; domains: string[]; mode: "always" | "scheduled";
    windows: { id: string; name: string; days: number[]; start: string; end: string }[];
  }[];
};

type Recorded = {
  policies: MockUnifiClient["state"]["policies"];
  ordering: MockUnifiClient["state"]["ordering"];
  rules: unknown[];
  rulePolicies: Record<string, unknown>[];
  policyOperations: Record<string, unknown>[];
};

const shapes = readdirSync(FOLDER).filter((file) => /^shape-\d+\.json$/.test(file)).sort();
const recordedPath = (file: string) => path.join(FOLDER, file.replace(/\.json$/, ".recorded.json"));

/** Stored dates come back from JSON as text. */
function withDates<T extends Record<string, unknown>>(row: T): T {
  const dated = { ...row } as Record<string, unknown>;
  for (const key of ["createdAt", "updatedAt", "driftSeenAt"]) {
    if (typeof dated[key] === "string") dated[key] = new Date(dated[key] as string);
  }
  for (const key of ["gatewayDrift", "payload"]) if (dated[key] === null) delete dated[key];
  return dated as T;
}

async function seed(shape: Shape) {
  await ensureUpstreamCategories();
  let site = 0;
  for (const [slug, count] of Object.entries(shape.categoryWebsites)) {
    const category = await prisma().upstreamCategory.findUniqueOrThrow({ where: { slug } });
    for (let index = 0; index < count; index += 1) {
      await prisma().upstreamDomain.create({
        data: { categoryId: category.id, domain: `category-site${(site += 1)}.example`, source: UpstreamSource.user, blocked: true },
      });
    }
  }
  for (const [index, group] of shape.groups.entries()) {
    await prisma().group.create({
      data: { id: group.id, kind: group.kind === "family" ? GroupKind.family : GroupKind.things, name: `Group ${index + 1}` },
    });
  }
  for (const device of shape.devices) {
    await seedDevice({
      mac: device.mac,
      groupId: device.groupId,
      zoneId: device.zone === 1 ? INTERNAL_ZONE : device.zone === 2 ? IOT_ZONE : null,
      networkId: device.zone === 2 ? IOT_NETWORK : INTERNAL_NETWORK,
    });
  }
  for (const rule of shape.rules) {
    await prisma().rule.create({
      data: {
        id: rule.id,
        name: rule.name,
        useGeneratedName: rule.useGeneratedName,
        kind: RuleKind[rule.kind],
        scope: RuleScope[rule.scope],
        networkIds: rule.networks ? [INTERNAL_NETWORK] : [],
        targetIds: rule.targetIds,
        domains: rule.domains,
        enabled: rule.enabled,
        mode: RuleMode[rule.mode],
        pauseActive: rule.paused,
        groups: { create: rule.groupIds.map((groupId) => ({ groupId, pauseActive: rule.liftedGroupIds.includes(groupId) })) },
        windows: { create: rule.windows.map((window, position) => ({ ...window, position })) },
      },
    });
  }
}

const writes = (client: MockUnifiClient) => client.calls.filter((call) => call.method !== "GET");

async function lastRunStatus() {
  return (await prisma().syncRun.findFirstOrThrow({ orderBy: { startedAt: "desc" } })).status;
}

describe("moving rules into the filter plugin", () => {
  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold();
  });

  afterEach(() => {
    setReconcileClientForTests(undefined);
  });

  it("has a household to check", () => {
    expect(shapes.length).toBeGreaterThan(0);
  });

  for (const file of shapes) {
    const shape = JSON.parse(readFileSync(path.join(FOLDER, file), "utf8")) as Shape;

    if (RECORDING) {
      it(`records what today's code sets up: ${file}`, async () => {
        await seed(shape);
        const client = fixtureUnifiClient();
        setReconcileClientForTests(client);

        expect(await runReconcileOnce()).toBe(true);
        expect(await lastRunStatus()).toBe(ChangeStatus.applied);
        const after = writes(client).length;
        expect(after).toBeGreaterThan(0);
        expect(await runReconcileOnce()).toBe(true);
        expect(writes(client)).toHaveLength(after);

        const recorded: Recorded = {
          policies: client.state.policies,
          ordering: client.state.ordering,
          rules: await prisma().rule.findMany({ include: { windows: { orderBy: { position: "asc" } }, groups: { orderBy: { groupId: "asc" } } }, orderBy: { id: "asc" } }),
          rulePolicies: await prisma().rulePolicy.findMany({ orderBy: [{ ruleId: "asc" }, { windowKey: "asc" }, { zoneId: "asc" }] }),
          policyOperations: await prisma().policyOperation.findMany({ orderBy: { createdAt: "asc" } }),
        };
        writeFileSync(recordedPath(file), JSON.stringify(recorded, null, 2) + "\n");
      });
      continue;
    }

    it(`an upgraded household keeps every policy: ${file}`, async () => {
      expect(existsSync(recordedPath(file))).toBe(true);
      const recorded = JSON.parse(readFileSync(recordedPath(file), "utf8")) as Recorded;
      await seed(shape);
      await prisma().rulePolicy.createMany({ data: recorded.rulePolicies.map(withDates) as never });
      await prisma().policyOperation.createMany({ data: recorded.policyOperations.map(withDates) as never });
      const client = fixtureUnifiClient();
      client.state.policies = structuredClone(recorded.policies);
      client.state.ordering = structuredClone(recorded.ordering);
      setReconcileClientForTests(client);

      expect(await runReconcileOnce()).toBe(true);

      expect(await lastRunStatus()).toBe(ChangeStatus.applied);
      expect(writes(client)).toEqual([]);
      expect(client.calls.filter((call) => call.path.includes("content-filtering"))).toEqual([]);
      expect(client.state.policies).toEqual(recorded.policies);
      const rows = await prisma().rulePolicy.findMany({ orderBy: [{ ruleId: "asc" }, { windowKey: "asc" }, { zoneId: "asc" }] });
      const kept = (row: Record<string, unknown>) => ({
        id: row.id, ruleId: row.ruleId, windowKey: row.windowKey, zoneId: row.zoneId, unifiPolicyId: row.unifiPolicyId,
        desiredFingerprint: row.desiredFingerprint, observedFingerprint: row.observedFingerprint, lastError: row.lastError,
      });
      expect(rows.map(kept)).toEqual(recorded.rulePolicies.map(kept));
    });
  }
});
