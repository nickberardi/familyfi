import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { recordUpdateFinding } from "@/server/checkup";
import { announceToHomeAssistant, runsAsHomeAssistantApp } from "@/server/home-assistant-app";
import { resetDatabase } from "../helpers/db";
import { claimInvite, decodePairingCode, pairingAdmin } from "../helpers/pairing";

type Call = { method: string; url: string; body?: unknown };

/** A Supervisor that answers the app's own info and records each discovery it is sent. */
function fakeSupervisor() {
  const calls: Call[] = [];
  let next = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    if (url === "http://supervisor/addons/self/info") return Response.json({ result: "ok", data: { hostname: "abc12345-familyfi" } });
    if (url === "http://supervisor/discovery" && method === "POST") return Response.json({ result: "ok", data: { uuid: `discovery-${++next}` } });
    return Response.json({ result: "ok", data: {} });
  });
  return calls;
}

const discoveries = (calls: Call[]) => calls.filter((call) => call.url === "http://supervisor/discovery");

describe("FamilyFi as a Home Assistant app", () => {
  let stateFile: string;

  beforeEach(async () => {
    await resetDatabase();
    stateFile = path.join(await fs.mkdtemp(path.join(os.tmpdir(), "familyfi-ha-")), "home-assistant.json");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("leaves a newer release out of Checkup, since Home Assistant offers it", async () => {
    const update = {
      status: "ok" as const, available: true, currentVersion: "2.1.0", latestVersion: "2.2.0",
      releaseUrl: null, releaseNotes: null, checkedAt: null, lastSuccessfulAt: null, error: null,
    };
    vi.stubEnv("FAMILYFI_HOME_ASSISTANT_APP", "1");
    await recordUpdateFinding(update);
    expect(await prisma().checkupFinding.count({ where: { key: "update_available" } })).toBe(0);
    vi.unstubAllEnvs();
    await recordUpdateFinding(update);
    expect(await prisma().checkupFinding.count({ where: { key: "update_available" } })).toBe(1);
  });

  it("runs only inside the app, which sets its switch and gets a Supervisor token", () => {
    expect(runsAsHomeAssistantApp({ FAMILYFI_HOME_ASSISTANT_APP: "1", SUPERVISOR_TOKEN: "t" })).toBe(true);
    expect(runsAsHomeAssistantApp({ FAMILYFI_HOME_ASSISTANT_APP: "1" })).toBe(false);
    expect(runsAsHomeAssistantApp({ SUPERVISOR_TOKEN: "t" })).toBe(false);
  });

  it("waits for a personal administrator, since nothing acts as the recovery account", async () => {
    const calls = fakeSupervisor();
    expect(await announceToHomeAssistant({ stateFile })).toBe("no-administrator");
    expect(discoveries(calls)).toEqual([]);
  });

  it("announces a Home Assistant code for the first administrator at the app's own address", async () => {
    const calls = fakeSupervisor();
    const admin = await pairingAdmin();
    expect(await announceToHomeAssistant({ stateFile, port: 7001 })).toBe("announced");

    const [sent] = discoveries(calls);
    const config = (sent.body as { service: string; config: { host: string; port: number; code: string } }).config;
    expect(sent.body).toMatchObject({ service: "familyfi", config: { host: "abc12345-familyfi", port: 7001 } });
    const { payload, inviteId } = decodePairingCode(config.code);
    expect(payload).toMatchObject({ clientType: "home-assistant", url: "http://abc12345-familyfi:7001" });
    const invite = await prisma().pairing.findUniqueOrThrow({ where: { id: inviteId } });
    expect(invite).toMatchObject({ clientType: "home-assistant", scope: "home-assistant:full", accountId: admin.id });
  });

  it("leaves a fresh announcement alone and renews one about to expire", async () => {
    const calls = fakeSupervisor();
    await pairingAdmin();
    const now = new Date();
    await announceToHomeAssistant({ stateFile, now });
    expect(await announceToHomeAssistant({ stateFile, now: new Date(now.getTime() + 5 * 60_000) })).toBe("paired-or-waiting");
    expect(discoveries(calls)).toHaveLength(1);

    const first = decodePairingCode((discoveries(calls)[0].body as { config: { code: string } }).config.code);
    expect(await announceToHomeAssistant({ stateFile, now: new Date(now.getTime() + 10 * 60_000) })).toBe("announced");
    // The old invite is cancelled and the old discovery withdrawn before the new one is sent.
    expect((await prisma().pairing.findUniqueOrThrow({ where: { id: first.inviteId } })).expiresAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(discoveries(calls).map((call) => [call.method, call.url])).toEqual([
      ["POST", "http://supervisor/discovery"],
      ["POST", "http://supervisor/discovery"],
    ]);
    expect(calls.some((call) => call.method === "DELETE" && call.url === "http://supervisor/discovery/discovery-1")).toBe(true);
  });

  it("stops once Home Assistant is paired, and announces again after its device is revoked", async () => {
    const calls = fakeSupervisor();
    await pairingAdmin();
    await announceToHomeAssistant({ stateFile });
    const issued = decodePairingCode((discoveries(calls)[0].body as { config: { code: string } }).config.code);
    const claimed = await claimInvite(issued, "Home Assistant");
    expect(claimed.status).toBe(200);
    const deviceId = ((await claimed.json()) as { device: { id: string } }).device.id;

    const later = new Date(Date.now() + 60 * 60_000);
    expect(await announceToHomeAssistant({ stateFile, now: later })).toBe("paired-or-waiting");
    await prisma().pairedDevice.update({ where: { id: deviceId }, data: { revokedAt: new Date() } });
    expect(await announceToHomeAssistant({ stateFile, now: later })).toBe("announced");
    expect(discoveries(calls).filter((call) => call.method === "POST")).toHaveLength(2);
  });

  it("announces nothing while Home Assistant is signed in from a pasted code", async () => {
    const calls = fakeSupervisor();
    const admin = await pairingAdmin();
    const { inviteHomeClient } = await import("@/server/pairing");
    const pasted = await inviteHomeClient({ clientType: "home-assistant", url: "http://familyfi.local:7001", displayName: "Home Assistant", scope: "home-assistant:full", createdByAccountId: admin.id });
    expect((await claimInvite(decodePairingCode(pasted.code), "Home Assistant")).status).toBe(200);
    expect(await announceToHomeAssistant({ stateFile })).toBe("paired-or-waiting");
    expect(discoveries(calls)).toHaveLength(0);
  });

  it("keeps no second invite when Supervisor refuses the announcement", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      url === "http://supervisor/addons/self/info" ? Response.json({ data: { hostname: "abc12345-familyfi" } }) : new Response("no", { status: 500 }),
    );
    await pairingAdmin();
    await expect(announceToHomeAssistant({ stateFile })).rejects.toThrow();
    expect(await prisma().pairing.count({ where: { claimedAt: null, expiresAt: { gt: new Date() } } })).toBe(0);
  });

  it("announces again once Home Assistant's sign-in has ended, as a restored backup ends it", async () => {
    const calls = fakeSupervisor();
    await pairingAdmin();
    await announceToHomeAssistant({ stateFile });
    const issued = decodePairingCode((discoveries(calls)[0].body as { config: { code: string } }).config.code);
    const deviceId = ((await (await claimInvite(issued, "Home Assistant")).json()) as { device: { id: string } }).device.id;
    const later = new Date(Date.now() + 60 * 60_000);
    expect(await announceToHomeAssistant({ stateFile, now: later })).toBe("paired-or-waiting");
    await prisma().session.updateMany({ where: { deviceId }, data: { revokedAt: new Date() } });
    expect(await announceToHomeAssistant({ stateFile, now: later })).toBe("announced");
  });
});
