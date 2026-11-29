/**
 * A house's area and Wi-Fi names: what phones use to tell which of a family's houses they are at,
 * when each house runs its own FamilyFi. An administrator sets the area; the checkup records the
 * Wi-Fi names; phones, Watches and FamilyFi Me read both in `GET /connection`; agents never see them.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { GET as connection } from "@/app/api/v1/connection/route";
import { POST as createInvite } from "@/app/api/v1/paired/invites/route";
import { GET as household, PUT as updateHousehold } from "@/app/api/v1/settings/household/route";
import { networkSubnets, wifiNames } from "@/server/checkup";
import { prisma } from "@/server/db";
import { exportHousehold, importHousehold } from "@/server/household-export";
import { createFamilyGroup, resetDatabase } from "../helpers/db";
import { request, type SessionAuth } from "../helpers/http";
import { bearer, claimInvite, issuedInvite, pairChildPhone, pairingAdminAuth, pairPhone, type Claim } from "../helpers/pairing";

const json = { "content-type": "application/json" };
const AREA = { latitude: 38.8977, longitude: -77.0365, radiusMeters: 150 };

function putHousehold(auth: SessionAuth, body: unknown) {
  return updateHousehold(request("/api/v1/settings/household", { method: "PUT", auth, headers: json, body: JSON.stringify(body) }));
}

async function readHousehold(auth: SessionAuth) {
  const response = await household(request("/api/v1/settings/household", { auth }));
  expect(response.status).toBe(200);
  return ((await response.json()) as { household: Record<string, unknown> }).household;
}

async function readHouse(auth: SessionAuth) {
  const response = await connection(request("/api/v1/connection", { auth }));
  expect(response.status).toBe(200);
  return ((await response.json()) as { house: Record<string, unknown> }).house;
}

async function pairAgent(admin: SessionAuth): Promise<Claim> {
  const created = await createInvite(
    request("/api/v1/paired/invites", { method: "POST", auth: admin, headers: json, body: JSON.stringify({ clientType: "agent", displayName: "Claude Code", scope: "agent:readOnly" }) }),
  );
  expect(created.status).toBe(201);
  const claimed = await claimInvite(await issuedInvite(created), "Claude Code");
  expect(claimed.status).toBe(200);
  return (await claimed.json()) as Claim;
}

describe("house area", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("is unset until an administrator saves it, and clears with null", async () => {
    const admin = await pairingAdminAuth();
    expect(await readHousehold(admin)).toMatchObject({ area: null, wifiNames: [] });

    const saved = await putHousehold(admin, { area: AREA });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { household: { area: unknown } }).household.area).toEqual(AREA);
    expect(await readHousehold(admin)).toMatchObject({ area: AREA });

    expect((await putHousehold(admin, { area: null })).status).toBe(200);
    expect(await readHousehold(admin)).toMatchObject({ area: null });
  });

  it("refuses an area outside the map, a circle too small or too large, and unknown fields", async () => {
    const admin = await pairingAdminAuth();
    for (const area of [
      { ...AREA, latitude: 91 },
      { ...AREA, longitude: -181 },
      { ...AREA, radiusMeters: 99 },
      { ...AREA, radiusMeters: 5001 },
      { ...AREA, radiusMeters: 150.5 },
      { latitude: AREA.latitude, longitude: AREA.longitude },
      { ...AREA, label: "Town" },
    ]) {
      expect((await putHousehold(admin, { area })).status).toBe(400);
    }
    expect(await readHousehold(admin)).toMatchObject({ area: null });
  });

  it("goes to the parent's phone and FamilyFi Me with the Wi-Fi names and home address", async () => {
    const admin = await pairingAdminAuth();
    await putHousehold(admin, { area: AREA });
    await prisma().household.update({ where: { id: "default" }, data: { wifiNames: ["Home", "Shared Things"], networkSubnets: ["192.168.1.0/24"], homeUrl: "http://192.168.1.10:7001", timezone: "America/New_York" } });
    const expected = { timezone: "America/New_York", area: AREA, wifiNames: ["Home", "Shared Things"], subnets: ["192.168.1.0/24"], homeUrl: "http://192.168.1.10:7001" };

    const phone = await pairPhone(admin);
    expect(await readHouse(bearer(phone.token))).toEqual(expected);

    const group = await createFamilyGroup();
    const child = await pairChildPhone(admin, group.id);
    expect(await readHouse(bearer(child.token))).toEqual(expected);
  });

  it("offers where the console's map puts the house, beside the area, until the console says", async () => {
    const admin = await pairingAdminAuth();
    expect(await readHousehold(admin)).not.toHaveProperty("consoleArea");
    await prisma().household.update({ where: { id: "default" }, data: { consoleLatitude: 38.9, consoleLongitude: -77.04, consoleRadiusMeters: 200 } });
    expect(await readHousehold(admin)).toMatchObject({ area: null, consoleArea: { latitude: 38.9, longitude: -77.04, radiusMeters: 200 } });
    // The offer is never the area: saving one leaves the other as it was.
    await putHousehold(admin, { area: AREA });
    expect(await readHousehold(admin)).toMatchObject({ area: AREA, consoleArea: { latitude: 38.9, longitude: -77.04, radiusMeters: 200 } });
    const phone = await pairPhone(admin);
    expect(await readHousehold(bearer(phone.token))).toHaveProperty("consoleArea");
  });

  it("is never served to an agent", async () => {
    const admin = await pairingAdminAuth();
    await putHousehold(admin, { area: AREA });
    await prisma().household.update({ where: { id: "default" }, data: { wifiNames: ["Home"], consoleLatitude: 38.9, consoleLongitude: -77.04, consoleRadiusMeters: 200 } });
    const agent = await pairAgent(admin);
    const settings = await readHousehold(bearer(agent.token));
    expect(settings).not.toHaveProperty("area");
    expect(settings).not.toHaveProperty("wifiNames");
    expect(settings).not.toHaveProperty("consoleArea");
    expect(settings).toHaveProperty("timezone");
  });

  it("travels with a household export and import", async () => {
    const admin = await pairingAdminAuth();
    await putHousehold(admin, { area: AREA });
    const exported = await exportHousehold();
    await putHousehold(admin, { area: null });
    await importHousehold("apply", exported.archive, { accountId: null });
    expect(await readHousehold(admin)).toMatchObject({ area: AREA });
  });
});

describe("Wi-Fi names from the checkup", () => {
  it("keeps each enabled, named Wi-Fi once, in order", () => {
    expect(
      wifiNames([
        { name: "Home", enabled: true },
        { name: "Guest", enabled: false },
        { name: "Home", enabled: true },
        { name: " ", enabled: true },
        { name: "Attic", enabled: true },
      ]),
    ).toEqual(["Attic", "Home"]);
  });
});

describe("Network address ranges from the checkup", () => {
  it("keeps each network's range once, as a phone reports its Wi-Fi", () => {
    expect(
      networkSubnets([
        { enabled: true, ipv4Configuration: { hostIpAddress: "10.1.20.1", prefixLength: 24, additionalHostIpSubnets: ["10.1.30.0/24", "bad"] } },
        { enabled: true, ipv4Configuration: { hostIpAddress: "10.1.2.1", prefixLength: 24 } },
        { enabled: true, ipv4Configuration: { hostIpAddress: "10.1.20.1", prefixLength: 24 } },
        // A network turned off says nothing about where a phone is.
        { enabled: false, ipv4Configuration: { hostIpAddress: "10.9.9.1", prefixLength: 24 } },
        { enabled: true },
      ]),
    ).toEqual(["10.1.2.0/24", "10.1.20.0/24", "10.1.30.0/24"]);
  });
});
