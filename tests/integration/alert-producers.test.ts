import { createHash, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { privateId } from "@/server/crypto";
import { CHECKUP_ALERTS_PER_HOUR, recordCheckupFindings, recordMeProtectionLost, recordMeRoutineRefused, recordNewDevices, recordQuietMePhones, recordSyncOutcome, SYNC_TROUBLE_AFTER_MS } from "@/server/alerts/producers";
import { checkupProblemCount, recordUpdateFinding, setFindingDismissed } from "@/server/checkup";
import { runCheckupNow } from "@/server/checkup-run";
import { refreshUpdateCheck } from "@/server/update-check";
import { createFixtureUnifiClient } from "@/server/unifi/dev-mock";
import { settleUpdateRun } from "@/server/updater";
import type { UpdateCheck } from "@/lib/types";
import { ME_QUIET_AFTER_MS } from "@/lib/me-protection";
import { registerPush, setAlertChoices } from "@/server/alerts/registrations";
import { updateHouseholdSettings } from "@/server/household";
import { runReconcileOnce, setReconcileClientForTests } from "@/server/reconciliation";
import type { MockUnifiClient } from "@/server/unifi/mock";
import { configureConnectedHousehold, resetDatabase } from "../helpers/db";
import { inLanguage } from "../helpers/language";
import { pairingAdminAuth, pairPhone } from "../helpers/pairing";
import { fixtureUnifiClient } from "../helpers/unifi-world";

const KINDS = ["device.new", "sync.down", "sync.up", "me.protection", "me.quiet", "me.routine", "gateway.changed", "checkup.problem", "update.ready", "update.installed"];

async function registeredPhone(displayName = "iPhone") {
  const phone = await pairPhone(await pairingAdminAuth(), { displayName });
  const id = phone.device.id;
  await registerPush({ deviceId: id }, id, { platform: "ios", channel: "release", token: `token-${id}`, key: randomBytes(32).toString("base64"), format: 1, kinds: KINDS });
  return id;
}

let serial = 0x10;
/** A new client on the fixture's first network, as the gateway would list it. */
function joinNetwork(client: MockUnifiClient, name: string) {
  const template = client.state.clients[0]!;
  const suffix = (serial++).toString(16).padStart(2, "0");
  client.state.clients.push({ ...template, id: `aaaaaaaa-aaaa-4aaa-8aaa-0000000000${suffix}`, macAddress: `02:00:00:00:01:${suffix}`, name });
}

/** As the sender marks an alert the relay took. */
const markSent = () => prisma().alertEvent.updateMany({ where: { sentAt: null }, data: { sentAt: new Date() } });

const events = (kind?: string) => prisma().alertEvent.findMany({ where: kind ? { kind } : {}, orderBy: { createdAt: "asc" } });

describe("alert producers", () => {
  let client: MockUnifiClient;

  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold();
    await prisma().household.update({ where: { id: "default" }, data: { alertsRelayEnabled: true } });
    client = fixtureUnifiClient();
    setReconcileClientForTests(client);
  });

  afterEach(() => {
    setReconcileClientForTests(undefined);
  });

  it("tells parents once when a child's phone goes quiet, and again only after it is heard from", async () => {
    const phone = await registeredPhone();
    const now = new Date();
    const group = await prisma().group.create({ data: { kind: "family", name: "Cassie" } });
    const quiet = await prisma().pairedDevice.create({
      data: { displayName: "Cassie's iPad", clientType: "me", scope: "me:askOnly", groupId: group.id, lastSeenAt: new Date(now.getTime() - ME_QUIET_AFTER_MS - 60_000) },
    });
    // Heard from within the day, or revoked: not quiet.
    await prisma().pairedDevice.create({ data: { displayName: "Recent", clientType: "me", scope: "me:askOnly", groupId: group.id, lastSeenAt: new Date(now.getTime() - 60_000) } });
    await prisma().pairedDevice.create({ data: { displayName: "Gone", clientType: "me", scope: "me:askOnly", groupId: group.id, lastSeenAt: new Date(0), revokedAt: now } });

    await recordQuietMePhones(now);
    await recordQuietMePhones(now);
    const told = await events("me.quiet");
    expect(told.map((event) => [event.deviceId, event.detail])).toEqual([[phone, { p: "Cassie's iPad", g: group.id, n: "Cassie" }]]);

    // Heard from, then quiet again: told again.
    await prisma().pairedDevice.update({ where: { id: quiet.id }, data: { quietAlertedAt: null } });
    await recordQuietMePhones(now);
    expect(await events("me.quiet")).toHaveLength(2);
  });

  it("leaves a quiet phone unmarked when its alerts cannot be recorded, so the next pass tells it", async () => {
    const phone = await registeredPhone();
    const quiet = await prisma().pairedDevice.create({ data: { displayName: "Cassie's iPad", clientType: "me", scope: "me:askOnly", lastSeenAt: new Date(0) } });
    // The mark and its alerts are one transaction: an alert write that fails takes the mark with it.
    const db = prisma();
    const realTransaction = db.$transaction.bind(db) as (fn: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
    const failing = vi.spyOn(db, "$transaction").mockImplementation(((fn: (tx: unknown) => Promise<unknown>) =>
      realTransaction((tx) =>
        fn(new Proxy(tx as object, {
          get: (target, key) => {
            const value = Reflect.get(target, key);
            if (key !== "alertEvent") return value;
            return new Proxy(value as object, { get: (events, name) => (name === "createMany" ? () => Promise.reject(new Error("database restarting")) : Reflect.get(events, name)) });
          },
        })),
      )) as never);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await recordQuietMePhones();
    } finally {
      failing.mockRestore();
      warn.mockRestore();
    }
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: quiet.id } })).quietAlertedAt).toBeNull();
    expect(await events("me.quiet")).toEqual([]);

    await recordQuietMePhones();
    expect((await events("me.quiet")).map((event) => event.deviceId)).toEqual([phone]);
  });

  it("marks a quiet phone while the switch is off, so turning it on never tells an old quiet spell", async () => {
    await registeredPhone();
    await prisma().household.update({ where: { id: "default" }, data: { alertsRelayEnabled: false } });
    const quiet = await prisma().pairedDevice.create({ data: { displayName: "Cassie's iPad", clientType: "me", scope: "me:askOnly", lastSeenAt: new Date(0) } });
    await recordQuietMePhones();
    await prisma().household.update({ where: { id: "default" }, data: { alertsRelayEnabled: true } });
    await recordQuietMePhones();
    expect(await events("me.quiet")).toEqual([]);
    expect((await prisma().pairedDevice.findUniqueOrThrow({ where: { id: quiet.id } })).quietAlertedAt).not.toBeNull();
  });

  it("tells parents when a child's phone loses its Screen Time permission", async () => {
    const phone = await registeredPhone();
    await recordMeProtectionLost({ phone: "Cassie's iPad", group: { id: "g-cassie", name: "Cassie" } });
    expect((await events("me.protection")).map((event) => [event.deviceId, event.detail])).toEqual([[phone, { p: "Cassie's iPad", g: "g-cassie", n: "Cassie" }]]);
  });

  it("a refused rule writes one me.routine alert, once per refusal", async () => {
    const phone = await registeredPhone();
    const child = { id: "me-1", phone: "Cassie's iPad", group: { id: "g-cassie", name: "Cassie" } };
    const refusal = { appliedAt: "2026-12-19T20:30:00.000Z", ruleIds: ["homework"] };
    await recordMeRoutineRefused(child, refusal);
    // The same report sent twice tells no one twice.
    await recordMeRoutineRefused(child, refusal);
    await recordMeRoutineRefused(child, { ...refusal, ruleIds: [] });
    expect((await events("me.routine")).map((event) => [event.deviceId, event.detail])).toEqual([[phone, { p: "Cassie's iPad", g: "g-cassie", n: "Cassie" }]]);
  });

  it("a me.routine alert names the rule it is given, and none without one", async () => {
    const phone = await registeredPhone();
    const child = { id: "me-1", phone: "Cassie's iPad", group: { id: "g-cassie", name: "Cassie" } };
    await recordMeRoutineRefused(child, { appliedAt: "2026-12-19T20:30:00.000Z", ruleIds: ["homework", "bedtime"], ruleName: "Homework" });
    await recordMeRoutineRefused({ ...child, group: null }, { appliedAt: "2026-12-19T21:30:00.000Z", ruleIds: ["bedtime"] });
    // One alert a report, however many rules it refused.
    expect((await events("me.routine")).map((event) => [event.deviceId, event.detail])).toEqual([
      [phone, { p: "Cassie's iPad", g: "g-cassie", n: "Cassie", r: "Homework" }],
      [phone, { p: "Cassie's iPad" }],
    ]);
  });

  it("tells each phone once about the devices a pass found, but not on the household's first pass", async () => {
    const [phone, tablet] = [await registeredPhone(), await registeredPhone("iPad")];
    await runReconcileOnce();
    expect(await prisma().device.count()).toBeGreaterThan(0);
    expect(await events()).toEqual([]);

    joinNetwork(client, "Kids-iPad");
    await runReconcileOnce();
    const one = await events("device.new");
    expect(one.map((event) => event.deviceId).sort()).toEqual([phone, tablet].sort());
    expect(one.map((event) => event.detail)).toEqual([{ n: 1, h: "Kids-iPad" }, { n: 1, h: "Kids-iPad" }]);
    // One event, shared by both phones.
    expect(new Set(one.map((event) => event.dedupeKey)).size).toBe(1);

    joinNetwork(client, "a");
    joinNetwork(client, "b");
    joinNetwork(client, "c");
    await runReconcileOnce();
    expect((await events("device.new")).slice(2).map((event) => event.detail)).toEqual([{ n: 3 }, { n: 3 }]);

    // Nothing new, nothing sent.
    await runReconcileOnce();
    expect(await prisma().alertEvent.count()).toBe(4);
  });

  it("sends at most four new-device alerts an hour to a phone", async () => {
    const phone = await registeredPhone();
    const now = new Date("2026-11-16T12:00:00Z");
    for (let minute = 0; minute < 6; minute += 1) {
      await recordNewDevices([{ hostname: `d${minute}` }], { firstPass: false, now: new Date(now.getTime() + minute * 60_000) });
    }
    expect(await prisma().alertEvent.count({ where: { deviceId: phone } })).toBe(4);
    await recordNewDevices([{ hostname: "later" }], { firstPass: false, now: new Date(now.getTime() + 61 * 60_000) });
    expect(await prisma().alertEvent.count({ where: { deviceId: phone } })).toBe(5);
  });

  it("skips a phone that muted the kind or does not understand it, a revoked phone, and everything while the switch is off", async () => {
    const muted = await registeredPhone();
    await setAlertChoices({ deviceId: muted }, muted, { "device.new": false });
    const older = await pairPhone(await pairingAdminAuth(), { displayName: "Old app" });
    await registerPush({ deviceId: older.device.id }, older.device.id, { platform: "android", channel: "release", token: "t", key: randomBytes(32).toString("base64"), format: 1, kinds: ["sync.down"] });
    const revoked = await registeredPhone("Gone");
    await prisma().pairedDevice.update({ where: { id: revoked }, data: { revokedAt: new Date() } });
    const listening = await registeredPhone("Listening");

    await recordNewDevices([{ hostname: null }], { firstPass: false });
    expect((await events()).map((event) => [event.deviceId, event.detail])).toEqual([[listening, { n: 1 }]]);

    await updateHouseholdSettings({ alertsRelay: false });
    // Turning the switch off drops what was waiting.
    expect(await prisma().alertEvent.count()).toBe(0);
    await recordNewDevices([{ hostname: "x" }], { firstPass: false });
    expect(await prisma().alertEvent.count()).toBe(0);
  });

  it("says sync is in trouble after ten minutes without reaching the gateway, once, and that it is back, once", async () => {
    const phone = await registeredPhone();
    const start = new Date("2026-11-16T12:00:00Z");
    const at = (ms: number) => new Date(start.getTime() + ms);

    await recordSyncOutcome(false, start);
    await recordSyncOutcome(false, at(SYNC_TROUBLE_AFTER_MS - 1));
    expect(await events()).toEqual([]);
    await recordSyncOutcome(false, at(SYNC_TROUBLE_AFTER_MS));
    await recordSyncOutcome(false, at(SYNC_TROUBLE_AFTER_MS + 60_000));
    expect((await events()).map((event) => [event.kind, event.deviceId])).toEqual([["sync.down", phone]]);
    await markSent();

    // A phone that registers mid-outage hears neither.
    const late = await registeredPhone("Late");
    await recordSyncOutcome(true, at(SYNC_TROUBLE_AFTER_MS + 120_000));
    await recordSyncOutcome(true, at(SYNC_TROUBLE_AFTER_MS + 150_000));
    expect((await events()).map((event) => [event.kind, event.deviceId])).toEqual([["sync.down", phone], ["sync.up", phone]]);
    expect(await prisma().alertEvent.count({ where: { deviceId: late } })).toBe(0);
    expect(await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).toMatchObject({ syncFailingSince: null, syncTroubleAlertedAt: null });
  });

  it("tells a phone the trouble alert never reached neither that sync was down nor that it is back", async () => {
    const [reached, missed] = [await registeredPhone(), await registeredPhone("iPad")];
    const start = new Date("2026-11-16T12:00:00Z");
    await recordSyncOutcome(false, start);
    await recordSyncOutcome(false, new Date(start.getTime() + SYNC_TROUBLE_AFTER_MS));
    // The relay took one phone's alert; the other's was still waiting when the gateway came back.
    await prisma().alertEvent.updateMany({ where: { deviceId: reached }, data: { sentAt: new Date() } });
    await recordSyncOutcome(true, new Date(start.getTime() + SYNC_TROUBLE_AFTER_MS + 60_000));
    expect((await events()).map((event) => [event.kind, event.deviceId])).toEqual([["sync.down", reached], ["sync.up", reached]]);
    expect(await prisma().alertEvent.count({ where: { deviceId: missed } })).toBe(0);
  });

  it("never fails a sync pass when an alert cannot be recorded", async () => {
    await registeredPhone();
    await runReconcileOnce();
    joinNetwork(client, "Kids-iPad");
    const createMany = vi.spyOn(prisma().alertEvent, "createMany").mockRejectedValue(new Error("database restarting"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await runReconcileOnce();
      expect(createMany).toHaveBeenCalled();
      expect(await prisma().device.count({ where: { hostname: "Kids-iPad" } })).toBe(1);
      expect((await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).connectionStatus).toBe("ok");
    } finally {
      createMany.mockRestore();
      warn.mockRestore();
    }
  });

  it("leaves an outage unclaimed when its trouble alerts cannot be recorded, so the next pass tells it", async () => {
    const phone = await registeredPhone();
    const start = new Date("2026-11-16T12:00:00Z");
    await recordSyncOutcome(false, start);
    // The claim and its alerts are one transaction: an alert write that fails takes the claim with it.
    const db = prisma();
    const realTransaction = db.$transaction.bind(db) as (fn: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
    const failing = vi.spyOn(db, "$transaction").mockImplementation(((fn: (tx: unknown) => Promise<unknown>) =>
      realTransaction((tx) =>
        fn(new Proxy(tx as object, {
          get: (target, key) => {
            const value = Reflect.get(target, key);
            if (key !== "alertEvent") return value;
            return new Proxy(value as object, { get: (events, name) => (name === "createMany" ? () => Promise.reject(new Error("database restarting")) : Reflect.get(events, name)) });
          },
        })),
      )) as never);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await recordSyncOutcome(false, new Date(start.getTime() + SYNC_TROUBLE_AFTER_MS));
    } finally {
      failing.mockRestore();
      warn.mockRestore();
    }
    expect((await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).syncTroubleAlertedAt).toBeNull();
    expect(await events()).toEqual([]);

    await recordSyncOutcome(false, new Date(start.getTime() + SYNC_TROUBLE_AFTER_MS + 60_000));
    expect((await events()).map((event) => [event.kind, event.deviceId])).toEqual([["sync.down", phone]]);
  });

  it("does not say sync is back when it never said it was in trouble", async () => {
    await registeredPhone();
    const start = new Date("2026-11-16T12:00:00Z");
    await recordSyncOutcome(false, start);
    await recordSyncOutcome(true, new Date(start.getTime() + 60_000));
    expect(await events()).toEqual([]);
    expect((await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).syncFailingSince).toBeNull();
  });

  it("records sync trouble from failed passes, and its end from a pass that reaches the gateway", async () => {
    const phone = await registeredPhone();
    await runReconcileOnce();
    const listClients = client.listClients.bind(client);
    client.listClients = async () => {
      throw new Error("gateway unreachable");
    };
    await runReconcileOnce();
    const failing = (await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).syncFailingSince;
    expect(failing).not.toBeNull();
    await prisma().household.update({ where: { id: "default" }, data: { syncFailingSince: new Date(failing!.getTime() - SYNC_TROUBLE_AFTER_MS) } });
    await runReconcileOnce();
    expect((await events()).map((event) => [event.kind, event.deviceId])).toEqual([["sync.down", phone]]);
    await markSent();

    client.listClients = listClients;
    await runReconcileOnce();
    expect((await events()).map((event) => event.kind)).toEqual(["sync.down", "sync.up"]);
  });
  it("tells of a rule changed in UniFi, a newer FamilyFi and new Checkup problems, but never of notes", async () => {
    const phone = await registeredPhone();
    const now = new Date();
    await recordCheckupFindings(
      [
        { check: "gateway_drift", problem: false, isNew: true, details: { drift: { rule: { id: "r1", name: "Bedtime" } } } },
        { check: "update_available", problem: true, isNew: true, details: { currentVersion: "2.2.0", latestVersion: "2.3.0" } },
        { check: "private_addresses", problem: true, isNew: true, details: {} },
        { check: "wifi_multicast", problem: true, isNew: true, details: {} },
        { check: "casting_mdns", problem: false, isNew: true, details: {} },
      ],
      { now },
    );
    expect((await events()).map((event) => [event.kind, event.deviceId, event.detail])).toEqual(
      expect.arrayContaining([
        ["gateway.changed", phone, { r: "Bedtime" }],
        ["update.ready", phone, { v: "2.3.0" }],
        ["checkup.problem", phone, { n: 2 }],
      ]),
    );
    expect(await events()).toHaveLength(3);
  });

  it("tells no problems from a household's first checkup, and at most four of a kind an hour", async () => {
    await registeredPhone();
    const now = new Date();
    await recordCheckupFindings([{ check: "private_addresses", problem: true, isNew: true, details: {} }], { firstRun: true, now });
    expect(await events("checkup.problem")).toHaveLength(0);
    for (let i = 0; i < CHECKUP_ALERTS_PER_HOUR + 2; i++) {
      await recordCheckupFindings([{ check: "gateway_drift", problem: false, isNew: true, details: { drift: { rule: { name: "Bedtime" } } } }], { now });
    }
    expect(await events("gateway.changed")).toHaveLength(CHECKUP_ALERTS_PER_HOUR);
  });

  it("tells of a newer FamilyFi once, and again only for a newer one still", async () => {
    const phone = await registeredPhone();
    const check = (latestVersion: string): UpdateCheck => ({
      status: "ok",
      available: true,
      currentVersion: "1.0.0",
      latestVersion,
      releaseUrl: null,
      releaseNotes: null,
      checkedAt: new Date().toISOString(),
      lastSuccessfulAt: new Date().toISOString(),
      error: null,
    });
    await recordUpdateFinding(check("9.0.0"));
    await recordUpdateFinding(check("9.0.0"));
    await recordUpdateFinding(check("9.1.0"));
    expect((await events("update.ready")).map((event) => [event.deviceId, event.detail])).toEqual([
      [phone, { v: "9.0.0" }],
      [phone, { v: "9.1.0" }],
    ]);
    // Two readers that both saw 9.2.0 arrive at once tell it once.
    await Promise.all([recordUpdateFinding(check("9.2.0")), recordUpdateFinding(check("9.2.0"))]);
    expect((await events("update.ready")).map((event) => event.detail)).toEqual([{ v: "9.0.0" }, { v: "9.1.0" }, { v: "9.2.0" }]);
    // That shared id is keyed: the relay sees it as `collapse`, and must not work it out from the public version.
    const told = (await events("update.ready")).at(-1)!;
    expect(told.dedupeKey).toBe(privateId("alert", "update.ready:9.2.0"));
    expect(told.dedupeKey).not.toBe(createHash("sha256").update("update.ready:9.2.0").digest("base64url").slice(0, told.dedupeKey.length));
  });

  it("tells once that FamilyFi installed the update it was asked for", async () => {
    const phone = await registeredPhone();
    await prisma().household.update({
      where: { id: "default" },
      data: { updateRequestedAt: new Date(), updateTargetVersion: "9.0.0", updateStatus: "requested", updateError: null },
    });
    await settleUpdateRun({ currentVersion: "9.0.0" });
    await settleUpdateRun({ currentVersion: "9.0.0" });
    expect((await events("update.installed")).map((event) => [event.deviceId, event.detail])).toEqual([[phone, { v: "9.0.0" }]]);
  });
  describe("from Checkup and sync passes", () => {
    let world: MockUnifiClient;

    beforeEach(() => {
      // The mock household's gateway: a leftover policy, two private addresses, mDNS off on IoT.
      world = createFixtureUnifiClient({ friendlyNames: true });
      setReconcileClientForTests(world);
    });

    it("tells no problems from the first checkup, nothing from one that finds the same, and a problem that is new", async () => {
      await registeredPhone();
      await runReconcileOnce();
      expect(await prisma().checkupFinding.count({ where: { check: "private_addresses" } })).toBe(1);
      await inLanguage("en", runCheckupNow);
      expect(await events("checkup.problem")).toHaveLength(0);

      // A problem that changes (another device with a private address) is not news.
      world.state.clients.push({ id: "44444444-4444-4444-8444-000000000999", name: "New Pixel", type: "WIRELESS", macAddress: "0a:00:00:00:0f:01", ipAddress: "192.0.2.199" });
      await runReconcileOnce();
      await inLanguage("en", runCheckupNow);
      expect(await events("checkup.problem")).toHaveLength(0);

      // One the last checkup did not find is.
      await prisma().checkupFinding.deleteMany({ where: { check: { in: ["private_addresses", "wifi_multicast"] } } });
      await inLanguage("en", runCheckupNow);
      expect((await events("checkup.problem")).map((event) => event.detail)).toEqual([{ n: 2 }]);
      await inLanguage("en", runCheckupNow);
      expect(await events("checkup.problem")).toHaveLength(1);
    });

    it("tells nothing of a dismissed problem that goes and comes back about the same thing", async () => {
      await registeredPhone();
      await runReconcileOnce();
      const open = await checkupProblemCount();
      expect(await setFindingDismissed("wifi_multicast", true)).toBe(true);
      const iot = world.state.wifiBroadcasts.find((wifi) => wifi.name === "Home IoT")!;
      iot.multicastToUnicastConversionEnabled = false;
      await inLanguage("en", runCheckupNow);
      iot.multicastToUnicastConversionEnabled = true;
      await inLanguage("en", runCheckupNow);
      expect(await events("checkup.problem")).toHaveLength(0);
      // Gone, it was kept out of sight; back, it is still dismissed and off the badge.
      expect(await checkupProblemCount()).toBe(open - 1);
    });

    it("tells of a rule changed in UniFi once a pass finds it, and not again while it is the same change", async () => {
      const phone = await registeredPhone();
      await runReconcileOnce();
      const [recorded] = await prisma().appPolicy.findMany();
      const onGateway = world.state.policies.find((policy) => policy.id === recorded!.unifiPolicyId)!;
      onGateway.enabled = !onGateway.enabled;
      await runReconcileOnce();
      await runReconcileOnce();
      await inLanguage("en", runCheckupNow);
      expect((await events("gateway.changed")).map((event) => [event.deviceId, event.detail])).toEqual([[phone, { r: "Quarantine" }]]);
    });

    it("tells of a newer FamilyFi after the next pass, once", async () => {
      await registeredPhone();
      await refreshUpdateCheck({ fetchImpl: async () => new Response(JSON.stringify([{ tag_name: "v999.0.0" }]), { status: 200 }) });
      await runReconcileOnce();
      await runReconcileOnce();
      expect((await events("update.ready")).map((event) => event.detail)).toEqual([{ v: "999.0.0" }]);
    });
  });
});
