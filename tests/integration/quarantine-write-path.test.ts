import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PolicyOwnerScope } from "@prisma/client";
import { UnifiHttpError } from "@/server/unifi/errors";
import { prisma } from "@/server/db";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { checkupState } from "@/server/checkup";
import { syncStatus } from "@/server/sync-status";
import { IOT_ZONE, configureConnectedHousehold, createFamilyGroup, resetDatabase } from "../helpers/db";
import { fixtureUnifiClient } from "../helpers/unifi-world";

/**
 * Quarantine's policies as their write path records them (issue 620): pinned before they move from
 * sync's own path onto the shared provider apply, so the move changes no record, write or text.
 */
const WRITES = new Set(["POST", "PUT", "DELETE"]);

async function records() {
  const [apps, operations] = await Promise.all([
    prisma().appPolicy.findMany({ orderBy: { zoneId: "asc" } }),
    prisma().policyOperation.findMany({ orderBy: { createdAt: "asc" } }),
  ]);
  return {
    apps: apps.map(({ createdAt: _c, updatedAt: _u, driftSeenAt, ...row }) => ({ ...row, driftSeenAt: driftSeenAt !== null })),
    operations: operations.map(({ createdAt: _c, updatedAt: _u, id: _id, ...row }) => row),
  };
}

describe("quarantine's write path", () => {
  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold();
  });

  afterEach(() => {
    setReconcileClientForTests(undefined);
    vi.restoreAllMocks();
  });

  it("records each policy and its create the same way, and a household's next pass writes nothing", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    await runReconcileOnce();
    const first = await records();
    expect(first.apps.length).toBeGreaterThan(0);
    for (const row of first.apps) {
      expect(row).toMatchObject({ ownerScope: PolicyOwnerScope.quarantine, groupId: null, ipVersion: "dual", lastError: null, gatewayDrift: null, driftSeenAt: false });
      expect(row.observedFingerprint).toBe(row.desiredFingerprint);
      expect(client.state.policies.some((policy) => policy.id === row.unifiPolicyId)).toBe(true);
    }
    // Sync's own creates: no object kind, the payload's fingerprint, settled with the policy's id.
    const creates = first.operations.filter((operation) => first.apps.some((row) => row.unifiPolicyId === operation.unifiPolicyId));
    expect(creates).toHaveLength(first.apps.length);
    for (const operation of creates) {
      expect(operation).toMatchObject({ intent: "create", status: "applied", objectKind: null, appPolicyId: null, payload: null });
      expect(operation.payloadFingerprint).toBe(first.apps.find((row) => row.unifiPolicyId === operation.unifiPolicyId)!.desiredFingerprint);
    }

    // Zero-write upgrade: the next pass keeps every id and fingerprint and writes nothing.
    client.calls.length = 0;
    await runReconcileOnce();
    expect(client.calls.filter((call) => WRITES.has(call.method))).toEqual([]);
    const second = await records();
    expect(second.apps.map(({ desiredRevision: _r, ...row }) => row)).toEqual(first.apps.map(({ desiredRevision: _r, ...row }) => row));
    expect(second.operations).toEqual(first.operations);
  });

  it("notes a quarantine policy changed on the console on Checkup, as before", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    await runReconcileOnce();
    const [recorded] = await prisma().appPolicy.findMany();
    const onGateway = client.state.policies.find((policy) => policy.id === recorded!.unifiPolicyId)!;
    onGateway.enabled = !onGateway.enabled;
    await runReconcileOnce();
    const notes = (await checkupState()).findings.filter((finding) => finding.check === "gateway_drift");
    expect(notes.map(({ id, kind, message, details }) => ({ id, kind, message, details: JSON.parse(JSON.stringify(details).replace(/"seenAt":"[^"]*"/, '"seenAt":"<time>"')) }))).toMatchInlineSnapshot(`
      [
        {
          "details": {
            "drift": {
              "changes": [
                {
                  "familyfi": false,
                  "field": "switch",
                  "gateway": true,
                },
              ],
              "putBack": true,
              "rule": {
                "id": "quarantine",
                "name": "Quarantine",
              },
              "seenAt": "<time>",
            },
          },
          "id": "gateway_drift:quarantine",
          "kind": "note",
          "message": {
            "key": "checkup.gateway_drift",
            "text": "Quarantine was changed in UniFi",
          },
        },
      ]
    `);
  });

  it("says the same in the run and on the sync status when a quarantine create fails", async () => {
    const client = fixtureUnifiClient();
    client.createError = (body) => (body.source.zoneId === IOT_ZONE ? new UnifiHttpError(500, "POST", "/v1/sites/x/firewall/policies", "zone down") : undefined);
    setReconcileClientForTests(client);
    await runReconcileOnce();
    const run = await prisma().syncRun.findFirstOrThrow({ orderBy: { startedAt: "desc" } });
    const failed = await prisma().appPolicy.findFirstOrThrow({ where: { zoneId: IOT_ZONE } });
    expect({ status: run.status, error: run.error, unifiPolicyId: failed.unifiPolicyId, lastError: failed.lastError }).toMatchInlineSnapshot(`
      {
        "error": "UniFi Network on your gateway ran into a problem during a sync. FamilyFi tries again on the next sync.",
        "lastError": "UniFi POST /v1/sites/x/firewall/policies failed with HTTP 500: zone down",
        "status": "partial",
        "unifiPolicyId": null,
      }
    `);
    const status = await syncStatus();
    const { lastRun, lastSuccessAt: _s, checkedAt: _c, ...rest } = status as typeof status & { lastSuccessAt?: unknown; checkedAt?: unknown };
    expect({ ...rest, lastRun: lastRun && { status: lastRun.status, error: lastRun.error } }).toMatchInlineSnapshot(`
      {
        "appPolicyCount": 1,
        "changes": [],
        "checkupProblems": 2,
        "connectionStatus": "ok",
        "failingCount": 1,
        "issues": [],
        "lastRun": {
          "error": "UniFi Network on your gateway ran into a problem during a sync. FamilyFi tries again on the next sync.",
          "status": "partial",
        },
        "revision": 1,
      }
    `);
  });

  it("removes a group's leftover policy of its own, and its record", async () => {
    const client = fixtureUnifiClient();
    setReconcileClientForTests(client);
    await runReconcileOnce();
    const group = await createFamilyGroup();
    const [quarantine] = await prisma().appPolicy.findMany();
    // An old group policy on record (FamilyFi no longer plans one), still on the gateway.
    const copy = client.state.policies.find((policy) => policy.id === quarantine!.unifiPolicyId)!;
    const leftover = { ...structuredClone(copy), id: "77777777-7777-4777-8777-777777777777", name: "FamilyFi Old group" };
    client.state.policies.push(leftover);
    await prisma().appPolicy.create({
      data: { ...quarantine!, id: undefined, createdAt: undefined, updatedAt: undefined, gatewayDrift: undefined, unifiPolicyId: leftover.id, ownerScope: PolicyOwnerScope.group, groupId: group.id },
    });
    client.calls.length = 0;
    await runReconcileOnce();
    expect(client.calls.filter((call) => WRITES.has(call.method)).map((call) => [call.method, call.path])).toEqual([["DELETE", expect.stringContaining(leftover.id)]]);
    expect(await prisma().appPolicy.count({ where: { ownerScope: PolicyOwnerScope.group } })).toBe(0);
  });
});
