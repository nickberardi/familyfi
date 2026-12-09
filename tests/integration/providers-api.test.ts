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
import { setActiveMockProfile, useMockProfile } from "@/server/filters/plugins/mock/profiles";
import { ApiError } from "@/server/http";
import { loadMockProfile, MOCK_PROFILE_SETTING } from "@/server/plugins/mock-profile";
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
    useMockProfile(null);
    resetDevMockClientForTests();
  });

  it("lists every capability, consistent with the old routes", async () => {
    await saveUnifiConnection({ apiKey: API_KEY, baseUrl: DEV_MOCK_BASE_URL, tlsInsecure: true });
    // Read as a real household does: no mock offered.
    process.env.FAMILYFI_MODE = "prod";
    const listed = await getProviders();
    const { providers, switchWarning } = listed;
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
    // Nothing secret is in the answer, and outside dev and test nothing of the mock.
    expect(JSON.stringify(providers)).not.toContain(API_KEY.slice(-4));
    expect(JSON.stringify(listed)).not.toContain(MOCK_PLUGIN_ID);
    expect("mockProfiles" in listed).toBe(false);
    expect(providers.some((entry) => "profile" in entry)).toBe(false);
  });

  it("has no provider before a gateway is set up", async () => {
    const { providers } = await getProviders();
    expect(providers.filter((entry) => entry.capability !== "content_filtering").map((entry) => entry.provider)).toEqual([null, null, null]);
  });

  it("refuses a change to discovery, network blocking or health outside dev and test, and an unknown capability", async () => {
    process.env.FAMILYFI_MODE = "prod";
    for (const capability of ["discovery", "network_blocking", "health"]) {
      const error = await refused(updateProvider(capability, { providerId: MOCK_PLUGIN_ID }));
      expect([error.status, error.code]).toEqual([409, "provider_not_choosable"]);
    }
    expect((await refused(updateProvider("dns", {}))).status).toBe(404);
  });

  it("in dev, switches discovery, network blocking and health to the mock with a saved profile, and back (PR14)", async () => {
    await saveUnifiConnection({ apiKey: API_KEY, baseUrl: DEV_MOCK_BASE_URL, tlsInsecure: true });
    const before = await getProviders();
    expect(before.mockProfiles?.map((profile) => profile.name)).toContain("per-group-dns");
    const discovery = before.providers.find((entry) => entry.capability === "discovery")!;
    expect([discovery.choosable, discovery.profile, discovery.candidates.map((candidate) => candidate.id)]).toEqual([true, null, [UNIFI_PLUGIN_ID, MOCK_PLUGIN_ID]]);
    await prisma().rule.create({ data: { name: "Gaming sites", kind: "filter", picks: [] } });
    expect((await getProviders()).providers.find((entry) => entry.capability === "health")!.rulesDropped.map((rule) => rule.name)).toEqual(["Gaming sites"]);

    expect((await refused(updateProvider("network_blocking", { providerId: MOCK_PLUGIN_ID, profile: "per-group-dns" }))).code).toBe("plugin_switch_unconfirmed");
    expect((await refused(updateProvider("network_blocking", { providerId: MOCK_PLUGIN_ID, profile: "nope", confirmSwitch: true }))).code).toBe("mock_profile_unknown");
    expect((await refused(updateProvider("health", { providerId: "example.other", confirmSwitch: true }))).code).toBe("plugin_unknown");
    const { provider, change } = await updateProvider("network_blocking", { providerId: MOCK_PLUGIN_ID, profile: "per-group-dns", confirmSwitch: true });
    expect([provider.provider?.id, provider.profile, change]).toEqual([MOCK_PLUGIN_ID, "per-group-dns", expect.anything()]);
    // One profile stands for the whole setup, and the switch dropped the rule.
    expect((await getProviders()).providers.filter((entry) => entry.capability !== "content_filtering").map((entry) => entry.provider?.id)).toEqual([MOCK_PLUGIN_ID, MOCK_PLUGIN_ID, MOCK_PLUGIN_ID]);
    expect(await prisma().rule.count({ where: { name: "Gaming sites" } })).toBe(0);
    expect((await settingsFor(MOCK_PROFILE_SETTING as never))?.settings).toEqual({ profile: "per-group-dns" });

    // A restart reads the saved profile back.
    setActiveMockProfile(null);
    await loadMockProfile();
    expect((await getProviders()).providers[0]!.profile).toBe("per-group-dns");

    // Choosing it again changes nothing; choosing UniFi turns the mock off and forgets the profile.
    expect((await updateProvider("discovery", { providerId: MOCK_PLUGIN_ID })).change).toBeNull();
    await updateProvider("discovery", { providerId: UNIFI_PLUGIN_ID, confirmSwitch: true });
    expect((await getProviders()).providers[0]!.provider?.id).toBe(UNIFI_PLUGIN_ID);
    expect(await settingsFor(MOCK_PROFILE_SETTING as never)).toBeNull();
    // The UniFi connection was never touched.
    expect((await getUnifiSettings()).configured).toBe(true);
  });

  it("in dev, refuses the mock content filter under a profile without one, in either order (PR14)", async () => {
    await saveUnifiConnection({ apiKey: API_KEY, baseUrl: DEV_MOCK_BASE_URL, tlsInsecure: true });
    const noFilter = await refused(updateProvider("content_filtering", { providerId: MOCK_PLUGIN_ID, profile: "network-only", confirmSwitch: true }));
    expect([noFilter.status, noFilter.code]).toEqual([409, "provider_not_choosable"]);
    expect((await getContentFiltering()).active.id).toBe(UNIFI_PLUGIN_ID);

    const { provider } = await updateProvider("content_filtering", { providerId: MOCK_PLUGIN_ID, profile: "dns-filter-only", confirmSwitch: true });
    expect([provider.provider?.id, provider.profile]).toEqual([MOCK_PLUGIN_ID, "dns-filter-only"]);
    const later = await refused(updateProvider("health", { providerId: MOCK_PLUGIN_ID, profile: "network-only", confirmSwitch: true }));
    expect([later.status, later.code]).toEqual([409, "provider_not_choosable"]);
    expect((await getProviders()).providers[0]!.profile).toBe("dns-filter-only");
    // A profile goes only with the mock.
    expect((await refused(updateProvider("content_filtering", { providerId: UNIFI_PLUGIN_ID, profile: "unifi-like", confirmSwitch: true }))).status).toBe(400);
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
