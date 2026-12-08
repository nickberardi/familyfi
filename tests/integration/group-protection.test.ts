import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alertText } from "@/lib/alert-copy";
import { recordSyncOutcome, SYNC_DOWN_NAMES, SYNC_TROUBLE_AFTER_MS } from "@/server/alerts/producers";
import { registerPush } from "@/server/alerts/registrations";
import { prisma } from "@/server/db";
import { groupForChild } from "@/server/child-day";
import { listGroups } from "@/server/groups";
import { protectionLost } from "@/server/protection";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import { UnifiHttpError } from "@/server/unifi/errors";
import type { MockUnifiClient } from "@/server/unifi/mock";
import { configureConnectedHousehold, createFamilyGroup, resetDatabase, seedDevice } from "../helpers/db";
import { pairingAdminAuth, pairPhone } from "../helpers/pairing";
import { fixtureUnifiClient } from "../helpers/unifi-world";

/** The fixture's first network (192.0.2.0/24) and a client on it. */
const NETWORK = "22222222-2222-4222-8222-222222222222";
const MAC = "02:00:00:00:00:01";

const protections = async () => Object.fromEntries((await listGroups()).map((group) => [group.name, group.protection]));

describe("group protection", () => {
  let client: MockUnifiClient;

  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold();
    client = fixtureUnifiClient();
    setReconcileClientForTests(client);
  });

  afterEach(() => {
    setReconcileClientForTests(undefined);
    vi.restoreAllMocks();
  });

  it("is unknown, never protected, until a pass looks", async () => {
    await createFamilyGroup("Sam");
    expect(await protections()).toEqual({ Sam: "unknown" });
  });

  it("is never told to FamilyFi Me", async () => {
    await createFamilyGroup("Sam");
    const [group] = await listGroups();
    expect(group).toHaveProperty("protection");
    expect(await groupForChild(group!)).not.toHaveProperty("protection");
  });

  it("records what each pass observes, and nothing it writes touches DNS, DHCP or NAT", async () => {
    const sam = await createFamilyGroup("Sam");
    await createFamilyGroup("Empty");
    await seedDevice({ mac: MAC, groupId: sam.id, networkId: NETWORK });
    // The fixture network hands out 192.0.2.53, a server on the network itself.
    await runReconcileOnce();
    expect(await protections()).toEqual({ Sam: "not_observed", Empty: "unknown" });

    client.state.networks.find((network) => network.id === NETWORK)!.ipv4Configuration!.dhcpConfiguration = { mode: "SERVER", dnsServerIpAddressesOverride: null };
    await runReconcileOnce();
    expect(await protections()).toEqual({ Sam: "observed", Empty: "unknown" });
    expect(client.calls.filter((call) => call.method !== "GET" && /network|nat|dhcp|dns/i.test(call.path))).toEqual([]);
  });

  it("a failed pass makes every group unknown, and the trouble alert names them with why", async () => {
    await prisma().household.update({ where: { id: "default" }, data: { alertsRelayEnabled: true } });
    const phone = await pairPhone(await pairingAdminAuth(), { displayName: "iPhone" });
    await registerPush({ deviceId: phone.device.id }, phone.device.id, { platform: "ios", channel: "release", token: "t", key: randomBytes(32).toString("base64"), format: 1, kinds: ["sync.down"] });
    const sam = await createFamilyGroup("Sam");
    await seedDevice({ mac: MAC, groupId: sam.id, networkId: NETWORK });
    client.state.networks.find((network) => network.id === NETWORK)!.ipv4Configuration!.dhcpConfiguration = { mode: "SERVER" };
    await runReconcileOnce();
    expect(await protections()).toEqual({ Sam: "observed" });

    const refused = () => Promise.reject(new UnifiHttpError(401, "GET", "/v1/sites/s/firewall/zones", "Unauthorized"));
    vi.spyOn(client, "listZones").mockImplementation(refused);
    vi.spyOn(client, "listContentPolicies").mockImplementation(refused);
    await prisma().household.update({ where: { id: "default" }, data: { syncFailingSince: new Date(Date.now() - SYNC_TROUBLE_AFTER_MS - 1000) } });
    await runReconcileOnce();
    expect(await protections()).toEqual({ Sam: "unknown" });
    const [event] = await prisma().alertEvent.findMany({ where: { kind: "sync.down" } });
    expect(event?.detail).toEqual({ r: "not_authorised", g: ["Sam"] });
    expect(alertText("sync.down", event!.detail as Record<string, unknown>)).toEqual({
      title: "Gateway key refused",
      body: "FamilyFi can't change filtering for Sam until you paste a new API key in Settings › Gateway.",
    });
  });

  it("a pass with no client to make leaves every group unknown, with no reason to give", async () => {
    await createFamilyGroup("Sam");
    await prisma().group.updateMany({ data: { protection: "observed" } });
    setReconcileClientForTests(undefined);
    await prisma().household.update({ where: { id: "default" }, data: { unifiKeyCiphertext: null } });
    await runReconcileOnce();
    expect(await protections()).toEqual({ Sam: "unknown" });
  });

  it("names at most a few groups in the alert, and counts the rest", async () => {
    await prisma().household.update({ where: { id: "default" }, data: { alertsRelayEnabled: true, syncFailingSince: new Date(0) } });
    const phone = await pairPhone(await pairingAdminAuth(), { displayName: "iPhone" });
    await registerPush({ deviceId: phone.device.id }, phone.device.id, { platform: "ios", channel: "release", token: "t", key: randomBytes(32).toString("base64"), format: 1, kinds: ["sync.down"] });
    for (let index = 0; index < SYNC_DOWN_NAMES + 2; index += 1) await createFamilyGroup(`Group ${index}`);
    // No plugin to ask: the alert names the groups without a reason.
    await recordSyncOutcome(false, new Date(), await protectionLost(null));
    const [event] = await prisma().alertEvent.findMany({ where: { kind: "sync.down" } });
    expect(event?.detail).toEqual({ g: Array.from({ length: SYNC_DOWN_NAMES }, (_, index) => `Group ${index}`), m: 2 });
    expect(alertText("sync.down", event!.detail as Record<string, unknown>)?.body).toBe("FamilyFi can't check or change filtering for Group 0, Group 1, Group 2, Group 3, Group 4 and 2 more.");
  });
});
