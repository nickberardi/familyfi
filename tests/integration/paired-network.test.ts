/**
 * Which device on the network a paired app runs on (src/server/paired-network.ts): seen when it
 * pairs or calls from home Wi-Fi, or chosen by an administrator; a person's device then stays in
 * their group unless an administrator overrides it, and Devices marks it.
 */
import { GroupKind } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { GET as listDevices } from "@/app/api/v1/devices/route";
import { PUT as assignRoute } from "@/app/api/v1/devices/[mac]/assignment/route";
import { POST as invite } from "@/app/api/v1/paired/invites/route";
import { DELETE as revokeRoute, GET as getPaired, PATCH as updatePaired } from "@/app/api/v1/paired/devices/[id]/route";
import { HOME_HEADER, TUNNEL_HEADER } from "@/lib/constants";
import type { Device } from "@/lib/types";
import { POST as refreshRoute } from "@/app/api/v1/auth/refresh/route";
import { readSessionFromRequest } from "@/server/auth";
import { setDatabaseDumpForTests } from "@/server/database-dump";
import { prisma } from "@/server/db";
import { exportHousehold, importHousehold } from "@/server/household-export";
import { setNetworkInterfacesForTests } from "@/server/paired-network";
import { currentHouseholdId } from "@/server/household-context";
import { stopAutoUpdateForTests } from "@/server/updater";
import { stopUpstreamProbeForTests } from "@/server/upstream/schedule";
import { createFamilyGroup, resetDatabase, seedDevice } from "../helpers/db";
import { request, type SessionAuth } from "../helpers/http";
import { bearer, claimInvite, homeRoute, issuedInvite, pairAgent, pairHomeAssistant, pairingAdmin, pairingAdminAuth, pairPhone } from "../helpers/pairing";

const json = { "content-type": "application/json" };
const PHONE = "02:00:00:00:02:01";
const PHONE_IP = "192.0.2.42";
const TABLET = "6e:2b:90:d1:93:4c";

async function pairMe(admin: SessionAuth, groupId: string, headers: Record<string, string>) {
  const created = await invite(
    request("/api/v1/paired/invites", {
      method: "POST",
      auth: admin,
      headers: json,
      body: JSON.stringify({ clientType: "me", displayName: "Emma's iPhone", endpointId: (await homeRoute()).id, personId: groupId }),
    }),
  );
  expect(created.status).toBe(201);
  const claimed = await claimInvite(await issuedInvite(created), "iPhone", headers);
  expect(claimed.status).toBe(200);
  return (await claimed.json()) as { device: { id: string }; token: string; refreshToken: string };
}

async function devices(admin: SessionAuth): Promise<Device[]> {
  return ((await (await listDevices(request("/api/v1/devices", { auth: admin }))).json()) as { devices: Device[] }).devices;
}

function assign(admin: SessionAuth, mac: string, body: Record<string, unknown>) {
  return assignRoute(request(`/api/v1/devices/${mac}/assignment`, { method: "PUT", auth: admin, headers: json, body: JSON.stringify(body) }), { params: Promise.resolve({ mac }) });
}

function patch(admin: SessionAuth, id: string, body: Record<string, unknown>) {
  return updatePaired(request(`/api/v1/paired/devices/${id}`, { method: "PATCH", auth: admin, headers: json, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
}

async function errorCode(response: Response) {
  return ((await response.json()) as { error: { code: string } }).error.code;
}

afterEach(() => {
  // Import re-arms both schedules; a later test's reset must not race them.
  stopUpstreamProbeForTests();
  stopAutoUpdateForTests();
});

describe("a paired app's device on the network", () => {
  let admin: SessionAuth;
  let emma: { id: string };

  beforeEach(async () => {
    await resetDatabase();
    admin = await pairingAdminAuth();
    emma = await createFamilyGroup("Emma");
    await seedDevice({ mac: PHONE });
    await prisma().device.update({ where: { mac: PHONE }, data: { ip: PHONE_IP, hostname: "Emmas-iPhone", connectionType: "wireless" } });
  });

  it("is found when FamilyFi Me pairs from home Wi-Fi, put in the child's group, and marked on Devices", async () => {
    const claim = await pairMe(admin, emma.id, { "x-forwarded-for": PHONE_IP });

    const phone = (await devices(admin)).find((device) => device.mac === PHONE)!;
    expect(phone.groupId).toBe(emma.id);
    expect(phone.pairedApp).toEqual({ id: claim.device.id, clientType: "me", displayName: "Emma's iPhone", groupId: emma.id, person: "Emma" });
    const paired = (await (await getPaired(request(`/api/v1/paired/devices/${claim.device.id}`, { auth: admin }), { params: Promise.resolve({ id: claim.device.id }) })).json()) as {
      device: { networkMac: string; networkMacSource: string };
    };
    expect(paired.device).toMatchObject({ networkMac: PHONE, networkMacSource: "seen" });
  });

  it("is found at the home port, whose gateway passes on the address that connected", async () => {
    await pairMe(admin, emma.id, { [TUNNEL_HEADER]: "tunnel", [HOME_HEADER]: "1", "x-forwarded-for": `${PHONE_IP}, 127.0.0.1` });
    expect((await prisma().device.findUniqueOrThrow({ where: { mac: PHONE } })).groupId).toBe(emma.id);
  });

  it("is not found through a tunnel, whose address is the internet's", async () => {
    const claim = await pairMe(admin, emma.id, { [TUNNEL_HEADER]: "tunnel", "x-forwarded-for": PHONE_IP });
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: claim.device.id } })).networkMac).toBeNull();
    expect((await prisma().device.findUniqueOrThrow({ where: { mac: PHONE } })).groupId).toBeNull();
  });

  it("never moves a phone already in another group", async () => {
    const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV" } });
    await prisma().device.update({ where: { mac: PHONE }, data: { groupId: tv.id, assignment: "assigned" } });
    await pairMe(admin, emma.id, { "x-forwarded-for": PHONE_IP });
    const phone = (await devices(admin)).find((device) => device.mac === PHONE)!;
    expect(phone.groupId).toBe(tv.id);
    expect(phone.pairedApp?.person).toBe("Emma");
  });

  it("follows the phone to a new address when it calls again from home", async () => {
    const claim = await pairMe(admin, emma.id, { "x-forwarded-for": PHONE_IP });
    await seedDevice({ mac: TABLET });
    await prisma().device.update({ where: { mac: PHONE }, data: { ip: null } });
    await prisma().device.update({ where: { mac: TABLET }, data: { ip: PHONE_IP } });
    // Heard from a quarter of an hour later.
    await prisma().pairedDevice.update({ where: { id: claim.device.id }, data: { lastSeenAt: new Date(Date.now() - 20 * 60 * 1000) } });
    await readSessionFromRequest(request("/api/v1/groups", { auth: bearer(claim.token), headers: { "x-forwarded-for": PHONE_IP } }));
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: claim.device.id } })).networkMac).toBe(TABLET);
    expect((await prisma().device.findUniqueOrThrow({ where: { mac: TABLET } })).groupId).toBe(emma.id);
  });

  it("is found when an app paired through a tunnel refreshes its sign-in from home", async () => {
    const claim = await pairMe(admin, emma.id, { [TUNNEL_HEADER]: "tunnel" });
    const refreshed = await refreshRoute(request("/api/v1/auth/refresh", { method: "POST", headers: { ...json, "x-forwarded-for": PHONE_IP }, body: JSON.stringify({ refreshToken: claim.refreshToken }) }));
    expect(refreshed.status).toBe(200);
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: claim.device.id } })).networkMac).toBe(PHONE);
    expect((await prisma().device.findUniqueOrThrow({ where: { mac: PHONE } })).groupId).toBe(emma.id);
  });

  it("stays in its person's group unless an administrator overrides it", async () => {
    await pairMe(admin, emma.id, { "x-forwarded-for": PHONE_IP });
    const refused = await assign(admin, PHONE, { groupId: null });
    expect(refused.status).toBe(409);
    expect(await errorCode(refused)).toBe("paired_device_locked");
    expect((await assign(admin, PHONE, { groupId: null, override: true })).status).toBe(200);
    expect((await prisma().device.findUniqueOrThrow({ where: { mac: PHONE } })).groupId).toBeNull();
    // Out of its group, it moves freely, back in too.
    expect((await assign(admin, PHONE, { groupId: emma.id })).status).toBe(200);
  });

  it("lets only an administrator override, while an agent still assigns as before", async () => {
    await pairMe(admin, emma.id, { "x-forwarded-for": PHONE_IP });
    const agent = bearer((await pairAgent(admin)).token);
    const refused = await assign(agent, PHONE, { groupId: null, override: true });
    expect(refused.status).toBe(403);
    expect(await errorCode(refused)).toBe("administrator_required");
    expect((await assign(agent, PHONE, { groupId: null })).status).toBe(409);
    await seedDevice({ mac: TABLET });
    expect((await assign(agent, TABLET, { groupId: emma.id })).status).toBe(200);
  });

  it("keeps a child's lock when an administrator's app for nobody runs on the same device", async () => {
    await pairMe(admin, emma.id, { "x-forwarded-for": PHONE_IP });
    const parent = await pairPhone(admin);
    await prisma().pairedDevice.update({ where: { id: parent.device.id }, data: { networkMac: PHONE, networkMacSource: "chosen" } });
    expect((await devices(admin)).find((device) => device.mac === PHONE)?.pairedApp?.person).toBe("Emma");
    expect((await assign(admin, PHONE, { groupId: null })).status).toBe(409);
  });

  it("never names a person for Home Assistant, even when its administrator is a family member", async () => {
    const pairer = await pairingAdmin();
    await prisma().account.update({ where: { id: pairer.id }, data: { groupId: emma.id } });
    const ha = await pairHomeAssistant(admin);
    await prisma().pairedDevice.update({ where: { id: ha.device.id }, data: { networkMac: PHONE, networkMacSource: "chosen" } });
    await prisma().device.update({ where: { mac: PHONE }, data: { groupId: emma.id, assignment: "assigned" } });
    const phone = (await devices(admin)).find((device) => device.mac === PHONE)!;
    expect(phone.pairedApp).toMatchObject({ clientType: "home-assistant" });
    expect(phone.pairedApp?.person).toBeUndefined();
    expect((await assign(admin, PHONE, { groupId: null })).status).toBe(200);
  });

  describe("inside the Home Assistant app", () => {
    const FAMILYFI = "02:00:00:00:02:09";
    beforeEach(async () => {
      vi.stubEnv("FAMILYFI_HOME_ASSISTANT_APP", "1");
      vi.stubEnv("SUPERVISOR_TOKEN", "supervisor-token");
      await seedDevice({ mac: FAMILYFI });
      await prisma().household.update({ where: { id: currentHouseholdId() }, data: { familyfiMac: FAMILYFI, familyfiMacSource: "install" } });
    });
    afterEach(() => vi.unstubAllEnvs());

    it("ties Home Assistant to the computer FamilyFi runs on, when it calls from the app's own network", async () => {
      const ha = await pairHomeAssistant(admin, { "x-forwarded-for": "172.30.32.1" });
      expect(await prisma().pairedDevice.findUniqueOrThrow({ where: { id: ha.device.id } })).toMatchObject({ networkMac: FAMILYFI, networkMacSource: "seen" });
      const computer = (await devices(admin)).find((device) => device.mac === FAMILYFI)!;
      expect(computer).toMatchObject({ runsFamilyFi: true, groupId: null, pairedApp: { clientType: "home-assistant" } });
      expect(computer.pairedApp?.person).toBeUndefined();
    });

    it("still ties a Home Assistant on another computer to that computer", async () => {
      const ha = await pairHomeAssistant(admin, { "x-forwarded-for": PHONE_IP });
      expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: ha.device.id } })).networkMac).toBe(PHONE);
    });

    it("never ties any other app to the computer FamilyFi runs on", async () => {
      const claim = await pairMe(admin, emma.id, { "x-forwarded-for": "172.30.32.1" });
      expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: claim.device.id } })).networkMac).toBeNull();
    });
  });

  describe("on the computer FamilyFi runs on, outside the Home Assistant app", () => {
    const FAMILYFI = "02:00:00:00:02:09";
    const FAMILYFI_IP = "192.0.2.9";
    const nic = (address: string, cidr: string) => ({ address, netmask: "", family: "IPv4" as const, mac: "02:00:00:00:00:00", internal: false, cidr });
    beforeEach(async () => {
      await seedDevice({ mac: FAMILYFI, ip: FAMILYFI_IP });
      await prisma().household.update({ where: { id: currentHouseholdId() }, data: { familyfiMac: FAMILYFI, familyfiMacSource: "install" } });
      // FamilyFi in a container on Docker's bridge, beside the host's own network.
      setNetworkInterfacesForTests(() => ({ eth0: [nic("172.18.0.3", "172.18.0.3/16")], lan: [nic(FAMILYFI_IP, `${FAMILYFI_IP}/24`)] }));
    });
    afterEach(() => setNetworkInterfacesForTests(null));

    it("ties Home Assistant to it when it calls from a container network there", async () => {
      const ha = await pairHomeAssistant(admin, { "x-forwarded-for": "172.18.0.1" });
      expect(await prisma().pairedDevice.findUniqueOrThrow({ where: { id: ha.device.id } })).toMatchObject({ networkMac: FAMILYFI, networkMacSource: "seen" });
    });

    it("ties Home Assistant to it when it calls from the computer itself", async () => {
      const ha = await pairHomeAssistant(admin, { "x-forwarded-for": "127.0.0.1" });
      expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: ha.device.id } })).networkMac).toBe(FAMILYFI);
    });

    it("never ties an address on the household's own network that no device has", async () => {
      const ha = await pairHomeAssistant(admin, { "x-forwarded-for": "192.0.2.77" });
      expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: ha.device.id } })).networkMac).toBeNull();
    });

    it("never ties a Home Assistant elsewhere that reaches FamilyFi through a proxy on that computer", async () => {
      const ha = await pairHomeAssistant(admin, { "x-forwarded-for": "198.51.100.7, 172.18.0.1" });
      expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: ha.device.id } })).networkMac).toBeNull();
    });

    it("never ties any other app to it", async () => {
      const claim = await pairMe(admin, emma.id, { "x-forwarded-for": "172.18.0.1" });
      expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: claim.device.id } })).networkMac).toBeNull();
    });
  });

  it("leaves Home Assistant untied outside the Home Assistant app when no device has its address", async () => {
    await seedDevice({ mac: "02:00:00:00:02:09", ip: "192.0.2.9" });
    await prisma().household.update({ where: { id: currentHouseholdId() }, data: { familyfiMac: "02:00:00:00:02:09", familyfiMacSource: "install" } });
    setNetworkInterfacesForTests(() => ({ lan: [{ address: "192.0.2.9", netmask: "", family: "IPv4", mac: "02:00:00:00:00:00", internal: false, cidr: "192.0.2.9/24" }] }));
    onTestFinished(() => setNetworkInterfacesForTests(null));
    const ha = await pairHomeAssistant(admin, { "x-forwarded-for": "172.30.32.1" });
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: ha.device.id } })).networkMac).toBeNull();
  });

  it("keeps an administrator's override when the phone calls again from home", async () => {
    const claim = await pairMe(admin, emma.id, { "x-forwarded-for": PHONE_IP });
    expect((await assign(admin, PHONE, { groupId: null, override: true })).status).toBe(200);
    await prisma().pairedDevice.update({ where: { id: claim.device.id }, data: { lastSeenAt: new Date(Date.now() - 20 * 60 * 1000) } });
    await readSessionFromRequest(request("/api/v1/groups", { auth: bearer(claim.token), headers: { "x-forwarded-for": PHONE_IP } }));
    expect((await prisma().device.findUniqueOrThrow({ where: { mac: PHONE } })).groupId).toBeNull();
  });

  it("stays in its person's group through a household import made before it was found", async () => {
    setDatabaseDumpForTests(async () => ({ data: null, reason: "Integration tests do not run pg_dump." }));
    const before = (await exportHousehold()).archive;
    await pairMe(admin, emma.id, { "x-forwarded-for": PHONE_IP });
    expect((await importHousehold("apply", before, { accountId: (await pairingAdmin()).id })).summary).toBeTruthy();
    expect((await prisma().device.findUniqueOrThrow({ where: { mac: PHONE } })).groupId).toBe(emma.id);
  });

  it("leaves a device the import puts elsewhere when it wasn't locked to its person", async () => {
    setDatabaseDumpForTests(async () => ({ data: null, reason: "Integration tests do not run pg_dump." }));
    await pairMe(admin, emma.id, { "x-forwarded-for": PHONE_IP });
    expect((await assign(admin, PHONE, { groupId: null, override: true })).status).toBe(200);
    const tv = await prisma().group.create({ data: { kind: GroupKind.things, name: "TV" } });
    expect((await assign(admin, PHONE, { groupId: tv.id })).status).toBe(200);
    const archive = (await exportHousehold()).archive;
    expect((await importHousehold("apply", archive, { accountId: (await pairingAdmin()).id })).summary).toBeTruthy();
    expect((await prisma().device.findUniqueOrThrow({ where: { mac: PHONE } })).groupId).toBe(tv.id);
  });

  it("is chosen by an administrator, whose choice FamilyFi never replaces, and unmatched with notThisMac", async () => {
    const claim = await pairMe(admin, emma.id, { [TUNNEL_HEADER]: "tunnel" });
    await seedDevice({ mac: TABLET });
    expect((await patch(admin, claim.device.id, { networkMac: TABLET })).status).toBe(200);
    expect((await prisma().device.findUniqueOrThrow({ where: { mac: TABLET } })).groupId).toBe(emma.id);

    // Seen elsewhere later: the choice stands.
    await prisma().pairedDevice.update({ where: { id: claim.device.id }, data: { lastSeenAt: new Date(Date.now() - 20 * 60 * 1000) } });
    await readSessionFromRequest(request("/api/v1/groups", { auth: bearer(claim.token), headers: { "x-forwarded-for": PHONE_IP } }));
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: claim.device.id } })).networkMac).toBe(TABLET);

    // Not theirs: unlinked, and its group unlocks.
    expect((await patch(admin, claim.device.id, { notThisMac: TABLET })).status).toBe(200);
    const after = await prisma().pairedDevice.findUniqueOrThrow({ where: { id: claim.device.id } });
    expect(after).toMatchObject({ networkMac: null, notThisMac: TABLET });
    expect((await assign(admin, TABLET, { groupId: null })).status).toBe(200);
  });

  it("refuses a child's phone choosing its own device, and an unknown device", async () => {
    const claim = await pairMe(admin, emma.id, {});
    expect((await patch(bearer(claim.token), claim.device.id, { networkMac: PHONE })).status).toBe(403);
    expect((await patch(admin, claim.device.id, { networkMac: "02:00:00:00:99:99" })).status).toBe(404);
  });

  it("leaves the phone's device to the phone when its Watch calls through it", async () => {
    const claim = await pairMe(admin, emma.id, { "x-forwarded-for": PHONE_IP });
    const watch = await invite(
      request("/api/v1/paired/invites?claim=true", {
        method: "POST",
        auth: bearer(claim.token),
        headers: { ...json, "x-forwarded-for": PHONE_IP },
        body: JSON.stringify({ clientType: "me-watch", clientId: "f626e8d1-57bc-4c88-9068-7c9ce6d4d0d1" }),
      }),
    );
    expect(watch.status).toBe(201);
    const paired = (await watch.json()) as { device: { id: string }; token: string };
    // Heard from a quarter of an hour later, from the phone's address.
    await prisma().pairedDevice.update({ where: { id: paired.device.id }, data: { lastSeenAt: new Date(Date.now() - 20 * 60 * 1000) } });
    await readSessionFromRequest(request("/api/v1/groups", { auth: bearer(paired.token), headers: { "x-forwarded-for": PHONE_IP } }));
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: paired.device.id } })).networkMac).toBeNull();
    expect((await devices(admin)).find((device) => device.mac === PHONE)?.pairedApp).toMatchObject({ id: claim.device.id, clientType: "me" });
  });

  it("unlocks once the app is revoked", async () => {
    const claim = await pairMe(admin, emma.id, { "x-forwarded-for": PHONE_IP });
    const revoked = await revokeRoute(request(`/api/v1/paired/devices/${claim.device.id}`, { method: "DELETE", auth: admin }), { params: Promise.resolve({ id: claim.device.id }) });
    expect(revoked.status).toBe(200);
    expect((await devices(admin)).find((device) => device.mac === PHONE)?.pairedApp).toBeUndefined();
    expect((await assign(admin, PHONE, { groupId: null })).status).toBe(200);
  });
});
