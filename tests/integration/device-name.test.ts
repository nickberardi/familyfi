import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AssignmentState } from "@prisma/client";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { GET as getDevices } from "@/app/api/v1/devices/route";
import { GET as getDevice, PATCH as patchDevice } from "@/app/api/v1/devices/[mac]/route";
import { setDatabaseDumpForTests } from "@/server/database-dump";
import { prisma } from "@/server/db";
import { exportHousehold, importHousehold } from "@/server/household-export";
import { runReconcileOnce } from "@/server/reconciliation";
import { stopAutoUpdateForTests } from "@/server/updater";
import { stopUpstreamProbeForTests } from "@/server/upstream/schedule";
import { saveUnifiConnection } from "@/server/unifi-settings";
import { DEV_MOCK_API_KEY, DEV_MOCK_BASE_URL, resetDevMockClientForTests } from "@/server/unifi/dev-mock";
import { authFromLogin, request, type SessionAuth } from "../helpers/http";
import { resetDatabase, seedDevice } from "../helpers/db";

const PASSWORD = process.env.FAMILYFI_DEFAULT_PASSWORD ?? "ci-recovery-password";
const TABLET = "02:00:00:00:02:01";

async function signedIn(): Promise<SessionAuth> {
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

function rename(auth: SessionAuth, mac: string, body: unknown) {
  return patchDevice(
    request(`/api/v1/devices/${encodeURIComponent(mac)}`, { method: "PATCH", auth, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ mac }) },
  );
}

async function read(auth: SessionAuth, mac: string) {
  const response = await getDevice(request(`/api/v1/devices/${encodeURIComponent(mac)}`, { auth }), { params: Promise.resolve({ mac }) });
  expect(response.status).toBe(200);
  return (await response.json()).device as Record<string, unknown>;
}

describe("a device's name in FamilyFi", () => {
  const previousMode = process.env.FAMILYFI_MODE;

  beforeEach(async () => {
    await resetDatabase();
  });

  afterEach(() => {
    if (previousMode === undefined) delete process.env.FAMILYFI_MODE;
    else process.env.FAMILYFI_MODE = previousMode;
    resetDevMockClientForTests();
  });

  it("is set, trimmed, read back in place of none, and cleared by an empty name", async () => {
    await seedDevice({ mac: TABLET });
    const auth = await signedIn();
    const before = await read(auth, TABLET);
    expect(before).not.toHaveProperty("name");
    expect(typeof before.firstSeenAt).toBe("string");

    const named = await rename(auth, TABLET, { name: "  Leo's iPad " });
    expect(named.status).toBe(200);
    const body = await named.json();
    expect(body.device).toMatchObject({ mac: TABLET, name: "Leo's iPad", hostname: null });
    // Nothing reaches UniFi, so nothing is queued.
    expect(body).not.toHaveProperty("change");
    expect(await prisma().changeResult.count()).toBe(0);
    const listed = (await (await getDevices(request("/api/v1/devices", { auth }))).json()).devices as Record<string, unknown>[];
    expect(listed.find((device) => device.mac === TABLET)).toMatchObject({ name: "Leo's iPad" });

    expect((await rename(auth, TABLET, { name: "   " })).status).toBe(200);
    expect(await read(auth, TABLET)).not.toHaveProperty("name");
    expect((await rename(auth, TABLET, { name: "Leo's iPad" })).status).toBe(200);
    expect((await rename(auth, TABLET, { name: null })).status).toBe(200);
    expect(await read(auth, TABLET)).not.toHaveProperty("name");
  });

  it("refuses a name that is too long, a body without one, and a device FamilyFi doesn't know", async () => {
    await seedDevice({ mac: TABLET });
    const auth = await signedIn();
    expect((await rename(auth, TABLET, { name: "x".repeat(65) })).status).toBe(400);
    expect((await rename(auth, TABLET, {})).status).toBe(400);
    expect((await rename(auth, TABLET, { name: "Tablet", hostname: "other" })).status).toBe(400);
    expect((await rename(auth, "02:00:00:00:02:99", { name: "Tablet" })).status).toBe(404);
  });

  it("is kept when a sync pass reads the device's name from UniFi", async () => {
    process.env.FAMILYFI_MODE = "dev";
    resetDevMockClientForTests();
    await saveUnifiConnection({ apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL });
    await runReconcileOnce();
    const device = await prisma().device.findFirstOrThrow({ where: { hostname: { not: null } } });
    const auth = await signedIn();
    expect((await rename(auth, device.mac, { name: "Kitchen speaker" })).status).toBe(200);
    await runReconcileOnce();
    expect(await prisma().device.findUniqueOrThrow({ where: { mac: device.mac } })).toMatchObject({ name: "Kitchen speaker", hostname: device.hostname });
  });

  it("goes out with the household's export and comes back with its import", async () => {
    await seedDevice({ mac: TABLET, assignment: AssignmentState.quarantined });
    await prisma().device.update({ where: { mac: TABLET }, data: { name: "Leo's iPad" } });
    setDatabaseDumpForTests(async () => ({ data: Buffer.from("dump") }));
    try {
      const { archive } = await exportHousehold();
      await prisma().device.update({ where: { mac: TABLET }, data: { name: null } });
      const admin = await prisma().account.findUniqueOrThrow({ where: { username: "admin" } });
      expect((await importHousehold("apply", archive, { accountId: admin.id })).summary).toBeTruthy();
    } finally {
      stopUpstreamProbeForTests();
      stopAutoUpdateForTests();
      setDatabaseDumpForTests(async () => ({ data: null, reason: "Integration tests do not run pg_dump." }));
    }
    expect(await prisma().device.findUniqueOrThrow({ where: { mac: TABLET } })).toMatchObject({ name: "Leo's iPad" });
  });
});
