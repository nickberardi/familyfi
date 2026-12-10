import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decryptSecret } from "@/server/crypto";
import { prisma } from "@/server/db";
import { getContentFiltering } from "@/server/content-filtering-settings";
import { contentFilteringSettings, providerFor, settingsFor, unifiConnectionSettings } from "@/server/plugins/settings";
import { getUnifiSettings, saveUnifiConnection } from "@/server/unifi-settings";
import { clientForHousehold } from "@/server/unifi/connection";
import { DEV_MOCK_BASE_URL, DEV_MOCK_SITE_ID, resetDevMockClientForTests } from "@/server/unifi/dev-mock";
import { resetDatabase } from "../helpers/db";

const API_KEY = "unifi-key-example-for-provider-settings";
const CAPABILITIES = ["discovery", "network_blocking", "health"] as const;

async function household() {
  return prisma().household.findUniqueOrThrow({ where: { id: "default" } });
}

/** As on a database at the previous release: only the Household columns hold anything. */
async function backfillFromColumns() {
  await prisma().providerSetting.deleteMany();
  await prisma().$executeRawUnsafe(`SELECT "familyfi_fill_provider_settings"()`);
}

describe("provider settings (issue 618, issue 606 part B)", () => {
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

  it("gives a household with UniFi configured familyfi.unifi for all four capabilities, the key copied byte for byte", async () => {
    await saveUnifiConnection({ apiKey: API_KEY, baseUrl: DEV_MOCK_BASE_URL, tlsInsecure: true });
    await backfillFromColumns();
    const row = await household();

    for (const capability of [...CAPABILITIES, "content_filtering"] as const) expect(await providerFor(capability)).toBe("familyfi.unifi");
    for (const capability of CAPABILITIES) {
      const setting = (await settingsFor(capability))!;
      expect(setting.settings).toEqual({
        mode: row.unifiMode,
        baseUrl: row.unifiBaseUrl,
        consoleId: row.unifiConsoleId,
        siteId: row.unifiSiteId,
        siteName: row.unifiSiteName,
        tlsInsecure: true,
        manageAllNetworks: row.unifiManageAllNetworks,
        managedNetworkIds: row.unifiManagedNetworkIds,
      });
      expect(Buffer.from(setting.secretCiphertext!).equals(Buffer.from(row.unifiKeyCiphertext!))).toBe(true);
      expect(Buffer.from(setting.secretIv!).equals(Buffer.from(row.unifiKeyIv!))).toBe(true);
      expect(Buffer.from(setting.secretAuthTag!).equals(Buffer.from(row.unifiKeyAuthTag!))).toBe(true);
    }

    // The copied key still decrypts with the same FAMILYFI_ENCRYPTION_KEY: no re-encrypt.
    const connection = (await unifiConnectionSettings())!;
    expect(decryptSecret({ ciphertext: Buffer.from(connection.key!.ciphertext), iv: Buffer.from(connection.key!.iv), authTag: Buffer.from(connection.key!.authTag) })).toBe(API_KEY);
    // And the client made from it reaches the mock gateway.
    const client = await clientForHousehold(row);
    expect((await client.listSites()).some((site) => site.id === DEV_MOCK_SITE_ID)).toBe(true);
  });

  it("gives an unconfigured household no rows, which reads as UniFi with nothing stored", async () => {
    await backfillFromColumns();
    for (const capability of [...CAPABILITIES, "content_filtering"] as const) expect(await settingsFor(capability)).toBeNull();
    expect(await contentFilteringSettings()).toMatchObject({ filterPluginId: null });
    expect(await unifiConnectionSettings()).toBeNull();
  });

  it("copies the plugin, its settings and secrets into content filtering", async () => {
    const secret = Uint8Array.from([1, 2, 3]);
    await prisma().household.update({
      where: { id: "default" },
      data: {
        filterPluginId: "familyfi.mock",
        filterPluginVersion: "1.0.0",
        filterPluginSettings: { profile: "kids" },
        filterPluginSecretCiphertext: secret,
        filterPluginSecretIv: secret,
        filterPluginSecretAuthTag: secret,
      },
    });
    await backfillFromColumns();
    const setting = (await settingsFor("content_filtering"))!;
    expect(setting).toMatchObject({ providerId: "familyfi.mock", providerVersion: "1.0.0", source: null });
    expect(setting.settings).toEqual({ values: { profile: "kids" } });
    expect(await contentFilteringSettings()).toMatchObject({ filterPluginId: "familyfi.mock", filterPluginSettings: { profile: "kids" } });
    expect(Buffer.from((await contentFilteringSettings()).filterPluginSecretCiphertext!)).toEqual(Buffer.from(secret));
  });

  it("keeps the rows equal to the columns on every later write, in the same transaction", async () => {
    await saveUnifiConnection({ apiKey: API_KEY, baseUrl: DEV_MOCK_BASE_URL });
    await prisma().household.update({ where: { id: "default" }, data: { unifiManageAllNetworks: false, unifiManagedNetworkIds: ["net-1"] } });
    expect((await unifiConnectionSettings())).toMatchObject({ manageAllNetworks: false, managedNetworkIds: ["net-1"] });

    // The rows are what reads see: a row says UniFi isn't configured, and the client agrees.
    await prisma().providerSetting.deleteMany({ where: { capability: "network_blocking" } });
    await expect(clientForHousehold(await household())).rejects.toThrow(/not configured/);

    await prisma().household.update({ where: { id: "default" }, data: { unifiSiteId: null, unifiKeyCiphertext: null, unifiKeyIv: null, unifiKeyAuthTag: null, unifiKeyLastFour: null } });
    for (const capability of CAPABILITIES) expect(await settingsFor(capability)).toBeNull();
  });

  it("serves the same settings through the API as before", async () => {
    await saveUnifiConnection({ apiKey: API_KEY, baseUrl: DEV_MOCK_BASE_URL });
    expect(await getUnifiSettings()).toMatchObject({ configured: true });
    expect(await getUnifiSettings()).not.toHaveProperty("contentFilterTier");
    expect((await getContentFiltering()).active.id).toBe("familyfi.unifi");
  });
});

describe("the tier becomes a choice of UniFi plugin (issue 620, migration 20261217120000_unifi_cybersecure_plugin)", () => {
  const previous = process.env.FAMILYFI_MODE;

  beforeEach(async () => {
    process.env.FAMILYFI_MODE = "dev";
    resetDevMockClientForTests();
    await resetDatabase();
    await saveUnifiConnection({ apiKey: API_KEY, baseUrl: DEV_MOCK_BASE_URL, tlsInsecure: true });
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.FAMILYFI_MODE;
    else process.env.FAMILYFI_MODE = previous;
    resetDevMockClientForTests();
  });

  /** The migration's data step for the seed household, as it ran with the tier it had stored; its row as the previous release left it. */
  async function migrate(tier: string | null) {
    await prisma().providerSetting.update({
      where: { householdId_capability: { householdId: "default", capability: "content_filtering" } },
      data: { settings: { values: {}, contentFilterTier: tier } },
    });
    await prisma().$executeRawUnsafe(`SELECT "familyfi_choose_unifi_content_filter"('default', $1)`, tier);
  }

  it("gives a household that stored the full tier UniFi CyberSecure, without the tier", async () => {
    await migrate("full");
    expect(await settingsFor("content_filtering")).toMatchObject({ providerId: "familyfi.unifi-cybersecure", providerVersion: "1.0.0", settings: { values: {} } });
    expect((await household()).filterPluginId).toBe("familyfi.unifi-cybersecure");
    expect((await getContentFiltering()).active).toMatchObject({ id: "familyfi.unifi-cybersecure", name: "UniFi CyberSecure", reviewed: true });
    // The connection's own capabilities stay UniFi's.
    for (const capability of CAPABILITIES) expect(await providerFor(capability)).toBe("familyfi.unifi");
  });

  it("keeps every other UniFi household on UniFi, without the tier", async () => {
    for (const tier of [null, "free", "unavailable"]) {
      await migrate(tier);
      expect(await settingsFor("content_filtering")).toMatchObject({ providerId: "familyfi.unifi", settings: { values: {} } });
    }
  });

  it("gives a household whose filter rules pick a CyberSecure category UniFi CyberSecure, so its first sync changes nothing", async () => {
    await prisma().rule.create({ data: { id: "rule-gambling", name: "No gambling", kind: "filter", picks: ["FAMILY", "GAMBLING", "slot:video", "safe_search.search"] } });
    await migrate(null);
    expect(await providerFor("content_filtering")).toBe("familyfi.unifi-cybersecure");
  });

  it("leaves a household on another content filter alone", async () => {
    await prisma().household.update({ where: { id: "default" }, data: { filterPluginId: "familyfi.mock", filterPluginVersion: "1.0.0" } });
    await prisma().$executeRawUnsafe(`SELECT "familyfi_choose_unifi_content_filter"('default', 'full')`);
    expect(await providerFor("content_filtering")).toBe("familyfi.mock");
  });
});
