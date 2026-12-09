/**
 * Settings › Providers (issue 620, PR13): one entry per capability, read from provider settings, and
 * consistent with the deprecated content filtering and UniFi routes. Writers now write provider
 * settings and keep the old Household columns in step; the compatibility trigger never overwrites a
 * row they wrote. Against the dev mock gateway only.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getContentFiltering } from "@/server/content-filtering-settings";
import { prisma } from "@/server/db";
import { MOCK_PLUGIN_ID } from "@/server/filters/plugins/mock/plugin";
import { UNIFI_PLUGIN_ID } from "@/server/filters/plugins/unifi/plugin";
import { ApiError } from "@/server/http";
import { settingsFor, writeUnifiConnection } from "@/server/plugins/settings";
import { getProviders, updateProvider } from "@/server/provider-settings";
import { getUnifiSettings, saveManagedNetworks, saveUnifiConnection } from "@/server/unifi-settings";
import { DEV_MOCK_BASE_URL, resetDevMockClientForTests } from "@/server/unifi/dev-mock";
import { resetDatabase } from "../helpers/db";

const API_KEY = "unifi-key-example-for-providers-api";

/** Every provider settings row, without timestamps. */
async function rows() {
  const all = await prisma().providerSetting.findMany({ orderBy: { capability: "asc" } });
  return all.map(({ createdAt: _created, updatedAt: _updated, ...row }) => row);
}

async function refused(promise: Promise<unknown>) {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

describe("provider settings API (issue 620, PR13)", () => {
  const previous = process.env.FAMILYFI_MODE;

  beforeEach(async () => {
    process.env.FAMILYFI_MODE = "dev";
    resetDevMockClientForTests();
    await resetDatabase();
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.FAMILYFI_MODE;
    else process.env.FAMILYFI_MODE = previous;
    resetDevMockClientForTests();
  });

  it("lists every capability, consistent with the old routes", async () => {
    await saveUnifiConnection({ apiKey: API_KEY, baseUrl: DEV_MOCK_BASE_URL, tlsInsecure: true });
    const { providers, switchWarning } = await getProviders();
    expect(providers.map((entry) => [entry.capability, entry.provider?.id, entry.choosable])).toEqual([
      ["discovery", UNIFI_PLUGIN_ID, false],
      ["network_blocking", UNIFI_PLUGIN_ID, false],
      ["content_filtering", UNIFI_PLUGIN_ID, true],
      ["health", UNIFI_PLUGIN_ID, false],
    ]);
    const old = await getContentFiltering();
    const content = providers.find((entry) => entry.capability === "content_filtering")!;
    expect(content.provider).toMatchObject({ id: old.active.id, name: old.active.name, version: old.active.version });
    expect(content.candidates.map((candidate) => candidate.id)).toEqual(old.plugins.map((plugin) => plugin.id));
    expect(switchWarning).toBe(old.switchWarning);
    expect((await getUnifiSettings()).configured).toBe(true);
    // Nothing secret is in the answer.
    expect(JSON.stringify(providers)).not.toContain(API_KEY.slice(-4));
  });

  it("has no provider before a gateway is set up", async () => {
    const { providers } = await getProviders();
    expect(providers.filter((entry) => entry.capability !== "content_filtering").map((entry) => entry.provider)).toEqual([null, null, null]);
  });

  it("refuses a change to discovery, network blocking or health, and an unknown capability", async () => {
    for (const capability of ["discovery", "network_blocking", "health"]) {
      const error = await refused(updateProvider(capability, { providerId: MOCK_PLUGIN_ID }));
      expect([error.status, error.code]).toEqual([409, "provider_not_choosable"]);
    }
    expect((await refused(updateProvider("dns", {}))).status).toBe(404);
  });

  it("switches content filtering after the warning, and the old route agrees", async () => {
    await saveUnifiConnection({ apiKey: API_KEY, baseUrl: DEV_MOCK_BASE_URL, tlsInsecure: true });
    expect((await refused(updateProvider("content_filtering", { providerId: MOCK_PLUGIN_ID }))).code).toBe("plugin_switch_unconfirmed");
    const { provider } = await updateProvider("content_filtering", { providerId: MOCK_PLUGIN_ID, confirmSwitch: true });
    expect(provider.provider?.id).toBe(MOCK_PLUGIN_ID);
    expect((await getContentFiltering()).active.id).toBe(MOCK_PLUGIN_ID);
    expect((await settingsFor("content_filtering"))?.providerId).toBe(MOCK_PLUGIN_ID);
    expect((await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).filterPluginId).toBe(MOCK_PLUGIN_ID);
  });

  it("keeps the old columns in step: copying them again changes no row", async () => {
    await saveUnifiConnection({ apiKey: API_KEY, baseUrl: DEV_MOCK_BASE_URL, tlsInsecure: true });
    await saveManagedNetworks({ manageAllNetworks: true });
    await updateProvider("content_filtering", { providerId: MOCK_PLUGIN_ID, confirmSwitch: true });
    const written = await rows();
    await prisma().$executeRawUnsafe(`SELECT "familyfi_fill_provider_settings"()`);
    expect(await rows()).toEqual(written);
  });

  it("never lets the compatibility trigger overwrite a row written directly", async () => {
    await saveUnifiConnection({ apiKey: API_KEY, baseUrl: DEV_MOCK_BASE_URL, tlsInsecure: true });
    // Another provider serving network blocking, as PR12's mock will in dev and test.
    await prisma().providerSetting.update({ where: { householdId_capability: { householdId: "default", capability: "network_blocking" } }, data: { providerId: MOCK_PLUGIN_ID, settings: { profile: "network-only" } } });
    await saveManagedNetworks({ manageAllNetworks: true });
    await prisma().$transaction((tx) => writeUnifiConnection(tx, { siteName: "Home" }));
    expect(await settingsFor("network_blocking")).toMatchObject({ providerId: MOCK_PLUGIN_ID, settings: { profile: "network-only" } });
    expect((await settingsFor("discovery"))?.settings).toMatchObject({ siteName: "Home" });
    expect((await prisma().household.findUniqueOrThrow({ where: { id: "default" } })).unifiSiteName).toBe("Home");
  });

  it("still copies a column write made outside the writers", async () => {
    await saveUnifiConnection({ apiKey: API_KEY, baseUrl: DEV_MOCK_BASE_URL, tlsInsecure: true });
    await prisma().household.update({ where: { id: "default" }, data: { unifiSiteName: "Elsewhere" } });
    expect((await settingsFor("health"))?.settings).toMatchObject({ siteName: "Elsewhere" });
  });
});
