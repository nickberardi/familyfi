/**
 * The reads clients poll answer 304 while their body is the same (issue 643). The tag is hashed from the
 * body, so it holds across a reconcile pass that changes nothing and moves with any write.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { GET as listGroups } from "@/app/api/v1/groups/route";
import { GET as listRules, POST as createRule } from "@/app/api/v1/rules/route";
import { GET as getCheckup } from "@/app/api/v1/checkup/route";
import { GET as getHousehold } from "@/app/api/v1/settings/household/route";
import { GET as getPlugins } from "@/app/api/v1/settings/plugins/route";
import { GET as listDevices } from "@/app/api/v1/devices/route";
import { GET as getSync } from "@/app/api/v1/sync/route";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { createFixtureUnifiClient } from "@/server/unifi/dev-mock";
import { authFromLogin, request, type SessionAuth } from "../helpers/http";
import { configureConnectedHousehold, createFamilyGroup, resetDatabase } from "../helpers/db";

const PASSWORD = process.env.FAMILYFI_DEFAULT_PASSWORD ?? "ci-recovery-password";
const json = { "content-type": "application/json" };

describe("conditional reads", () => {
  let auth: SessionAuth;
  const send = (path: string, init: { method?: string; body?: unknown; etag?: string } = {}) =>
    request(path, {
      method: init.method ?? "GET",
      auth,
      headers: { ...json, ...(init.etag ? { "if-none-match": init.etag } : {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });

  beforeEach(async () => {
    await resetDatabase();
    auth = authFromLogin(
      await login(request("/api/v1/auth/login", { method: "POST", headers: json, body: JSON.stringify({ username: "admin", password: PASSWORD, client: "browser" }) })),
    );
  });

  afterEach(() => setReconcileClientForTests(undefined));

  it("answers 304 to its own tag, and 200 with a new tag after a write", async () => {
    const group = await createFamilyGroup("Betsy");
    const first = await listRules(send("/api/v1/rules"));
    expect(first.status).toBe(200);
    const etag = first.headers.get("etag")!;
    expect(etag).toMatch(/^W\//);
    expect(first.headers.get("cache-control")).toBe("private, no-cache");

    const same = await listRules(send("/api/v1/rules", { etag }));
    expect(same.status).toBe(304);
    expect(await same.text()).toBe("");

    expect((await createRule(send("/api/v1/rules", { method: "POST", body: { name: "Downtime", kind: "internet", groupIds: [group.id], mode: "always" } }))).status).toBe(201);
    const changed = await listRules(send("/api/v1/rules", { etag }));
    expect(changed.status).toBe(200);
    expect(changed.headers.get("etag")).not.toBe(etag);
  });

  it("keeps the tags of groups, rules, devices, sync, checkup and household settings across a pass that changes nothing", async () => {
    await configureConnectedHousehold();
    await createFamilyGroup("Betsy");
    setReconcileClientForTests(createFixtureUnifiClient({ friendlyNames: true }));
    // The first pass discovers the fixture's devices; the second finds nothing new.
    await runReconcileOnce();
    const reads = [
      ["/api/v1/groups", listGroups],
      ["/api/v1/groups?include=status", listGroups],
      ["/api/v1/rules", listRules],
      ["/api/v1/devices", listDevices],
      ["/api/v1/sync", getSync],
      ["/api/v1/checkup", getCheckup],
      ["/api/v1/settings/household", getHousehold],
      ["/api/v1/settings/plugins", getPlugins],
    ] as const;
    const tags = await Promise.all(reads.map(async ([path, read]) => (await read(send(path))).headers.get("etag")!));
    await runReconcileOnce();
    for (const [index, [path, read]] of reads.entries()) {
      expect((await read(send(path, { etag: tags[index] }))).status, path).toBe(304);
    }
  });
});
