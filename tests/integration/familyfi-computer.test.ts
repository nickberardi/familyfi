import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssignmentState } from "@prisma/client";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { GET as getDevices } from "@/app/api/v1/devices/route";
import { PUT as assignDevice } from "@/app/api/v1/devices/[mac]/assignment/route";
import { GET as getHousehold, PUT as putHousehold } from "@/app/api/v1/settings/household/route";
import { TUNNEL_HEADER } from "@/lib/constants";
import { setDatabaseDumpForTests } from "@/server/database-dump";
import { prisma } from "@/server/db";
import { chooseFamilyfiComputer, findFamilyfiComputer } from "@/server/familyfi-computer";
import { exportHousehold, importHousehold } from "@/server/household-export";
import { stopAutoUpdateForTests } from "@/server/updater";
import { stopUpstreamProbeForTests } from "@/server/upstream/schedule";
import { runReconcileOnce } from "@/server/reconciliation";
import { saveUnifiConnection } from "@/server/unifi-settings";
import { DEV_MOCK_API_KEY, DEV_MOCK_BASE_URL, getSharedDevMockClient, resetDevMockClientForTests } from "@/server/unifi/dev-mock";
import { apiHeaders, authFromLogin, request, type SessionAuth } from "../helpers/http";
import { createFamilyGroup, resetDatabase, seedDevice } from "../helpers/db";

const PASSWORD = process.env.FAMILYFI_DEFAULT_PASSWORD ?? "ci-recovery-password";
const PI = "02:00:00:00:01:14";
const NAS = "02:00:00:00:01:15";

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

const household = () => prisma().household.findUniqueOrThrow({ where: { id: "default" } });

/** The devices list as a browser opened at `host` reads it. */
async function devicesAt(auth: SessionAuth, host: string, headers: Record<string, string> = {}) {
  const sent = apiHeaders(auth, headers);
  sent.set("origin", `http://${host}`);
  sent.set("host", host);
  const response = await getDevices(new Request(`http://${host}/api/v1/devices`, { headers: sent }));
  expect(response.status).toBe(200);
  return (await response.json()).devices as { mac: string; groupId: string | null; runsFamilyFi?: true }[];
}

async function putFamilyfi(auth: SessionAuth, familyfiComputer: unknown) {
  return putHousehold(
    request("/api/v1/settings/household", { method: "PUT", auth, headers: { "content-type": "application/json" }, body: JSON.stringify({ familyfiComputer }) }),
  );
}

async function assign(auth: SessionAuth, mac: string, groupId: string | null) {
  return assignDevice(
    request(`/api/v1/devices/${encodeURIComponent(mac)}/assignment`, { method: "PUT", auth, headers: { "content-type": "application/json" }, body: JSON.stringify({ groupId }) }),
    { params: Promise.resolve({ mac }) },
  );
}

describe("the computer FamilyFi runs on", () => {
  const previous = { mode: process.env.FAMILYFI_MODE, mac: process.env.FAMILYFI_HOST_MAC };

  beforeEach(async () => {
    delete process.env.FAMILYFI_HOST_MAC;
    await resetDatabase();
  });

  afterEach(() => {
    for (const [key, value] of [["FAMILYFI_MODE", previous.mode], ["FAMILYFI_HOST_MAC", previous.mac]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    resetDevMockClientForTests();
  });

  it("is found from the address a browser opens FamilyFi at, taken out of its group, and marked", async () => {
    const group = await createFamilyGroup("Servers");
    await seedDevice({ mac: PI, groupId: group.id });
    await prisma().device.update({ where: { mac: PI }, data: { ip: "192.0.2.39" } });
    const auth = await signedIn();

    // A name, not an address, says nothing.
    expect((await devicesAt(auth, "familyfi.home.arpa:7001")).find((device) => device.mac === PI)?.runsFamilyFi).toBeUndefined();
    const devices = await devicesAt(auth, "192.0.2.39:7001");
    expect(devices.find((device) => device.mac === PI)).toMatchObject({ runsFamilyFi: true, groupId: null, assignment: "quarantined" });

    const body = await (await getHousehold(request("/api/v1/settings/household", { auth }))).json();
    expect(body.household.familyfiComputer).toEqual({ mac: PI, source: "address", notice: { movedFromGroup: "Servers" } });

    const seen = await putFamilyfi(auth, { noticeSeen: true });
    expect(seen.status).toBe(200);
    expect((await seen.json()).household.familyfiComputer).toEqual({ mac: PI, source: "address" });
  });

  it("isn't found through the tunnel, or from an address two devices share", async () => {
    await seedDevice({ mac: PI });
    await seedDevice({ mac: NAS });
    await prisma().device.update({ where: { mac: PI }, data: { ip: "192.0.2.39" } });
    const auth = await signedIn();
    await devicesAt(auth, "192.0.2.39:7001", { [TUNNEL_HEADER]: "tunnel" });
    expect((await household()).familyfiMacSource).toBeNull();

    await prisma().device.update({ where: { mac: NAS }, data: { ip: "192.0.2.39" } });
    await devicesAt(auth, "192.0.2.39:7001");
    expect((await household()).familyfiMacSource).toBeNull();
  });

  it("isn't put back in a group by importing an export taken while it was in one", async () => {
    const group = await createFamilyGroup("Servers");
    await seedDevice({ mac: PI, groupId: group.id, assignment: AssignmentState.assigned });
    await seedDevice({ mac: NAS, groupId: group.id, assignment: AssignmentState.assigned });
    setDatabaseDumpForTests(async () => ({ data: Buffer.from("dump") }));
    try {
      const { archive } = await exportHousehold();
      await prisma().device.update({ where: { mac: PI }, data: { groupId: null, assignment: AssignmentState.quarantined } });
      await prisma().household.update({ where: { id: "default" }, data: { familyfiMac: PI, familyfiMacSource: "chosen" } });
      const admin = await prisma().account.findUniqueOrThrow({ where: { username: "admin" } });
      expect((await importHousehold("apply", archive, { accountId: admin.id })).summary).toBeTruthy();
    } finally {
      stopUpstreamProbeForTests();
      stopAutoUpdateForTests();
      setDatabaseDumpForTests(async () => ({ data: null, reason: "Integration tests do not run pg_dump." }));
    }
    expect(await prisma().device.findUniqueOrThrow({ where: { mac: PI } })).toMatchObject({ groupId: null });
    expect(await prisma().device.findUniqueOrThrow({ where: { mac: NAS } })).toMatchObject({ groupId: group.id, assignment: AssignmentState.assigned });
  });

  it("stays out of groups", async () => {
    const group = await createFamilyGroup("Servers");
    await seedDevice({ mac: PI });
    await prisma().household.update({ where: { id: "default" }, data: { familyfiMac: PI, familyfiMacSource: "chosen" } });
    const auth = await signedIn();
    const refused = await assign(auth, PI, group.id);
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.code).toBe("familyfi_computer");
    expect((await assign(auth, PI, null)).status).toBe(200);
  });

  it("is chosen by an administrator, which nothing found later replaces", async () => {
    const group = await createFamilyGroup("Servers");
    await seedDevice({ mac: PI });
    await seedDevice({ mac: NAS, groupId: group.id });
    await prisma().device.update({ where: { mac: PI }, data: { ip: "192.0.2.39" } });
    const auth = await signedIn();
    await devicesAt(auth, "192.0.2.39:7001");
    expect((await household()).familyfiMac).toBe(PI);

    const chosen = await putFamilyfi(auth, { mac: NAS });
    expect(chosen.status).toBe(200);
    expect((await chosen.json()).household.familyfiComputer).toEqual({ mac: NAS, source: "chosen" });
    const devices = await devicesAt(auth, "192.0.2.39:7001");
    expect(devices.find((device) => device.mac === NAS)).toMatchObject({ runsFamilyFi: true, groupId: null });
    expect(devices.find((device) => device.mac === PI)?.runsFamilyFi).toBeUndefined();

    expect((await putFamilyfi(auth, { mac: "02:00:00:00:09:99" })).status).toBe(404);
    expect((await putFamilyfi(auth, {})).status).toBe(400);

    const none = await putFamilyfi(auth, { mac: null });
    expect((await none.json()).household.familyfiComputer).toEqual({ mac: null, source: "chosen" });
    process.env.FAMILYFI_HOST_MAC = PI;
    await devicesAt(auth, "192.0.2.39:7001");
    expect((await household()).familyfiMac).toBeNull();
  });

  it("is recorded at install, and no policy a sync pass writes names it", async () => {
    process.env.FAMILYFI_MODE = "dev";
    resetDevMockClientForTests();
    await prisma().household.update({ where: { id: "default" }, data: { quarantineEnforced: true } });
    await saveUnifiConnection({ apiKey: DEV_MOCK_API_KEY, baseUrl: DEV_MOCK_BASE_URL });
    await runReconcileOnce();
    const named = () =>
      getSharedDevMockClient().state.policies.flatMap((policy) => (policy.source.trafficFilter?.type === "MAC_ADDRESS" ? (policy.source.trafficFilter.macAddressFilter?.macAddresses ?? []) : []));
    const device = await prisma().device.findFirstOrThrow({ where: { assignment: AssignmentState.quarantined, zoneId: { not: null } } });
    expect(named()).toContain(device.mac);

    process.env.FAMILYFI_HOST_MAC = device.mac.toUpperCase();
    await runReconcileOnce();
    expect(await household()).toMatchObject({ familyfiMac: device.mac, familyfiMacSource: "install", familyfiNotice: true, familyfiMovedFrom: null });
    expect(named()).not.toContain(device.mac);
    expect(named().length).toBeGreaterThan(0);
  });

  it("never lets a computer it finds replace one an administrator chose after it looked", async () => {
    await seedDevice({ mac: PI });
    await seedDevice({ mac: NAS });
    process.env.FAMILYFI_HOST_MAC = PI;
    // FamilyFi reads the household before the administrator's choice lands, then adopts after it.
    const households = prisma().household;
    const read = households.findUniqueOrThrow.bind(households);
    const stale = vi.spyOn(households, "findUniqueOrThrow").mockImplementationOnce((async (args: never) => {
      const before = await read(args);
      await chooseFamilyfiComputer(NAS);
      return before;
    }) as never);
    try {
      expect(await findFamilyfiComputer()).toBe(false);
    } finally {
      stale.mockRestore();
    }
    expect(await household()).toMatchObject({ familyfiMac: NAS, familyfiMacSource: "chosen" });
  });

  it("doesn't announce the same computer again when the install records it later", async () => {
    await seedDevice({ mac: PI });
    await prisma().household.update({ where: { id: "default" }, data: { familyfiMac: PI, familyfiMacSource: "address", familyfiMovedFrom: "Servers", familyfiNotice: false } });
    process.env.FAMILYFI_HOST_MAC = PI;
    await devicesAt(await signedIn(), "localhost:3000");
    expect(await household()).toMatchObject({ familyfiMac: PI, familyfiMacSource: "install", familyfiNotice: false, familyfiMovedFrom: "Servers" });
  });
});
