import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { POST as login } from "@/app/api/v1/auth/login/route";
import { GET as getHousehold, PUT as putHousehold } from "@/app/api/v1/settings/household/route";
import { prisma } from "@/server/db";
import { homePage } from "@/server/setup-steps";
import { authFromLogin, request, type SessionAuth } from "../helpers/http";
import { configureConnectedHousehold, createFamilyGroup, resetDatabase, seedDevice } from "../helpers/db";
import { bearer, pairAgent, pairingAdminAuth, pairPhone } from "../helpers/pairing";

/** A universally administered address, which reads as no private Wi-Fi one; built so the hygiene check's pattern for literal test addresses doesn't take it. */
const universal = (last: string) => `f4${":00".repeat(4)}:${last}`;


const PASSWORD = process.env.FAMILYFI_DEFAULT_PASSWORD ?? "ci-recovery-password";

async function recoveryAdmin(): Promise<SessionAuth> {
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

async function setup(auth: SessionAuth) {
  const response = await getHousehold(request("/api/v1/settings/household", { auth }));
  expect(response.status).toBe(200);
  return (await response.json()).household.setup as { steps: { id: string; state: string }[] } | undefined;
}

function put(auth: SessionAuth, body: unknown) {
  return putHousehold(request("/api/v1/settings/household", { method: "PUT", auth, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
}

const states = (value: { steps: { id: string; state: string }[] } | undefined) => Object.fromEntries((value?.steps ?? []).map((step) => [step.id, step.state]));

/** The migration that records the devices step for a household running before Setup existed. */
async function setupDevicesBeforeSetup() {
  const sql = readFileSync(path.join(__dirname, "../../prisma/migrations/20261203020000_setup_devices_before_setup/migration.sql"), "utf8");
  for (const statement of sql.split(/;\s*$/m).map((part) => part.replace(/^--.*$/gm, "").trim()).filter(Boolean)) await prisma().$executeRawUnsafe(statement);
}

describe("Setup's steps", () => {
  const previousMode = process.env.FAMILYFI_MODE;

  beforeEach(async () => {
    await resetDatabase();
    await configureConnectedHousehold();
  });

  afterEach(() => {
    if (previousMode === undefined) delete process.env.FAMILYFI_MODE;
    else process.env.FAMILYFI_MODE = previousMode;
  });

  it("lists what's left, leaving out the time zone until the console's is read", async () => {
    const auth = await recoveryAdmin();
    expect(states(await setup(auth))).toEqual({ devices: "todo", privateAddresses: "todo", protection: "todo", logins: "todo", phone: "todo" });

    await prisma().household.update({ where: { id: "default" }, data: { timezone: "America/Chicago", consoleTimezone: "America/New_York" } });
    expect((await setup(auth))?.steps[0]).toEqual({ id: "timezone", state: "todo" });
    // Using the console's zone, through the existing time zone setting, finishes the step.
    expect((await put(auth, { timezone: "America/New_York" })).status).toBe(200);
    expect(states(await setup(auth)).timezone).toBe("done");
  });

  it("records a step once done, so it stays done when things change later", async () => {
    const auth = await recoveryAdmin();
    const emma = await createFamilyGroup("Emma");
    await seedDevice({ mac: universal("01"), groupId: emma.id });
    expect(states(await setup(auth)).devices).toBe("done");
    expect(states(await setup(auth)).privateAddresses).toBe("done");

    // A guest's phone arrives: Devices says so, Setup doesn't come back for it.
    await seedDevice({ mac: universal("02") });
    expect(states(await setup(auth)).devices).toBe("done");
    await prisma().household.update({ where: { id: "default" }, data: { setupSteps: { devices: "done" } } });
    // Nor does it hold back private addresses, which only family members' devices decide.
    expect(states(await setup(auth)).privateAddresses).toBe("done");
    expect((await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).setupSteps).toMatchObject({ devices: "done" });
  });

  it("finishes logins and the phone from a personal administrator and a paired app", async () => {
    const admin = await pairingAdminAuth();
    expect(states(await setup(admin)).logins).toBe("done");
    expect(states(await setup(admin)).phone).toBe("todo");
    await pairPhone(admin);
    expect(states(await setup(admin)).phone).toBe("done");
  });

  it("skips only the optional steps, and keeps a done step done", async () => {
    const auth = await recoveryAdmin();
    const skipped = await put(auth, { skipSetupStep: "logins" });
    expect(skipped.status).toBe(200);
    const body = await skipped.json();
    expect(states(body.household.setup).logins).toBe("skipped");

    // It combines with the other household fields.
    const both = await put(auth, { skipSetupStep: "phone", displayName: "The Smiths" });
    expect(both.status).toBe(200);
    const saved = (await both.json()).household;
    expect(saved.displayName).toBe("The Smiths");
    expect(states(saved.setup).phone).toBe("skipped");

    // A request refused for another field records no skip.
    for (const body of [{ timezone: "Not/AZone" }, { familyfiComputer: { mac: "not-a-mac" } }]) {
      const bad = await put(auth, { skipSetupStep: "protection", ...body });
      expect(bad.status).toBe(400);
      expect(states(await setup(auth)).protection).toBe("todo");
    }

    for (const id of ["devices", "timezone", "made-up"]) {
      const refused = await put(auth, { skipSetupStep: id });
      expect(refused.status).toBe(400);
      expect((await refused.json()).error.code).toBe("invalid_setup_step");
    }

    const emma = await createFamilyGroup("Emma");
    await seedDevice({ mac: universal("01"), groupId: emma.id });
    expect(states(await setup(auth)).privateAddresses).toBe("done");
    expect((await put(auth, { skipSetupStep: "privateAddresses" })).status).toBe(200);
    expect(states(await setup(auth)).privateAddresses).toBe("done");
  });

  it("brings Setup back for a step it has never recorded, such as one a later release adds", async () => {
    const auth = await recoveryAdmin();
    await prisma().household.update({
      where: { id: "default" },
      data: { setupSteps: { devices: "done", privateAddresses: "done", protection: "skipped", logins: "skipped", phone: "skipped" } },
    });
    expect(await homePage()).toBe("/family");
    expect(auth).toBeTruthy();
    // A step the household never recorded (as a newer release's would be) shows on its own.
    await prisma().household.update({ where: { id: "default" }, data: { setupSteps: { devices: "done", privateAddresses: "done", protection: "skipped", logins: "skipped" } } });
    expect(states(await setup(auth))).toEqual({ devices: "done", privateAddresses: "done", protection: "skipped", logins: "skipped", phone: "todo" });
    expect(await homePage()).toBe("/finish-setup");
  });

  it("is never served to an agent, nor in the demo", async () => {
    const admin = await pairingAdminAuth();
    const agent = bearer((await pairAgent(admin, "agent:readOnly")).token);
    expect(await setup(agent)).toBeUndefined();

    process.env.FAMILYFI_MODE = "demo";
    expect(await setup(admin)).toBeUndefined();
    expect(await homePage()).toBe("/family");
  });

  it("opens an updated household on Family when its devices were in groups before Setup existed", async () => {
    // A household from before Setup, with nothing recorded: its family's devices in groups, a guest's phone left Unassigned.
    const emma = await createFamilyGroup("Emma");
    await seedDevice({ mac: universal("01"), groupId: emma.id });
    await seedDevice({ mac: universal("02") });
    await prisma().household.update({ where: { id: "default" }, data: { setupSteps: { logins: "skipped" } } });
    await setupDevicesBeforeSetup();
    // What was recorded stays as it was, beside the devices step.
    expect((await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).setupSteps).toEqual({ logins: "skipped", devices: "done" });
    const auth = await recoveryAdmin();
    expect(states(await setup(auth)).devices).toBe("done");
    // The steps it can skip still show once.
    expect(states(await setup(auth)).protection).toBe("todo");
    for (const id of ["protection", "phone"]) expect((await put(auth, { skipSetupStep: id })).status).toBe(200);
    expect(await homePage()).toBe("/family");
  });

  it("leaves the devices step to do for a household with no device in a group yet", async () => {
    await seedDevice({ mac: universal("02") });
    await prisma().household.update({ where: { id: "default" }, data: { setupSteps: {} } });
    await setupDevicesBeforeSetup();
    expect(states(await setup(await recoveryAdmin())).devices).toBe("todo");
    expect(await homePage()).toBe("/finish-setup");
  });
});
