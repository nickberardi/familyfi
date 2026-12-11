import { afterEach, describe, expect, it, vi } from "vitest";
import type { Household } from "@prisma/client";
import { loadEnv, unifiMockEnabled } from "@/server/env";
import { createMockUnifiState, MockUnifiClient } from "@/server/unifi/mock";
import { UnifiHttpError } from "@/server/unifi/errors";
import { clientForHousehold, probeClient } from "@/server/unifi/connection";
import { HttpUnifiClient } from "@/server/unifi/client";
import { resetDevMockClientForTests, getSharedDevMockClient } from "@/server/unifi/dev-mock";
import { unifiMockBanner } from "@/server/startup-banner";
import { DEV_ADMIN } from "@/server/dev-household";

const validEnv = {
  FAMILYFI_DEFAULT_PASSWORD: "recovery-pass",
  FAMILYFI_ENCRYPTION_KEY: "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
  POSTGRES_PASSWORD: "db-pass",
};

function stubHousehold(): Household {
  return {
    unifiKeyCiphertext: Buffer.from("cipher"),
    unifiKeyIv: Buffer.from("iv"),
    unifiKeyAuthTag: Buffer.from("tag"),
    unifiBaseUrl: "https://127.0.0.1/proxy/network/integration",
    unifiTlsInsecure: true,
  } as unknown as Household;
}

function setMode(value: string | undefined) {
  const env = process.env as Record<string, string | undefined>;
  if (value === undefined) delete env.FAMILYFI_MODE;
  else env.FAMILYFI_MODE = value;
}

describe("UniFi mock", () => {
  const previousMode = process.env.FAMILYFI_MODE;

  afterEach(() => {
    setMode(previousMode);
    vi.unstubAllEnvs();
    resetDevMockClientForTests();
  });

  it("is opt-in, and the retired UNIFI_MOCK turns nothing on", () => {
    expect(unifiMockEnabled({ NODE_ENV: "development" })).toBe(false);
    expect(unifiMockEnabled({ NODE_ENV: "development", FAMILYFI_MODE: "dev" })).toBe(true);
    expect(unifiMockEnabled({ NODE_ENV: "development", UNIFI_MOCK: "1" })).toBe(false);
    expect(unifiMockEnabled({ NODE_ENV: "production", UNIFI_MOCK: "1" })).toBe(false);
    expect(unifiMockEnabled({ NODE_ENV: "production", CI: "1", FAMILYFI_MODE: "test" })).toBe(true);
    expect(loadEnv({ ...validEnv, NODE_ENV: "development", UNIFI_MOCK: "1" }).FAMILYFI_MODE).toBe("prod");
    expect(loadEnv({ ...validEnv, NODE_ENV: "test", FAMILYFI_MODE: "test" }).FAMILYFI_MODE).toBe("test");
  });

  it("returns a shared MockUnifiClient for probe and household clients", async () => {
    setMode("dev");
    const probed = probeClient({
      apiKey: "mock-unifi-key",
      baseUrl: "https://127.0.0.1/proxy/network/integration",
    });
    const household = clientForHousehold(stubHousehold());
    expect(probed).toBeInstanceOf(MockUnifiClient);
    expect(household).toBeInstanceOf(MockUnifiClient);
    // The household client is that same shared mock behind the policy ownership guard.
    expect(probed).toBe(getSharedDevMockClient());
    expect(household).not.toBe(probed);
    const created = await probed.createPolicy("11111111-1111-4111-8111-111111111111", {
      name: "FamilyFi Test",
      enabled: true,
      loggingEnabled: false,
      action: { type: "BLOCK" },
      ipProtocolScope: { ipVersion: "IPV4_AND_IPV6" },
      source: { zoneId: "33333333-3333-4333-8333-333333333333" },
      destination: { zoneId: "33333333-3333-4333-8333-333333333335" },
    });
    const again = clientForHousehold(stubHousehold());
    const policies = await again.listPolicies("11111111-1111-4111-8111-111111111111");
    expect(policies.some((policy) => policy.id === created.id)).toBe(true);
    expect(getSharedDevMockClient().state.clients.some((client) => client.name === "Cassie's iPad")).toBe(true);
  });

  it("says the encryption key changed when the stored UniFi key won't decrypt", async () => {
    setMode("prod");
    for (const [name, value] of Object.entries(validEnv)) vi.stubEnv(name, value);
    const { createCipheriv, randomBytes } = await import("node:crypto");
    const iv = randomBytes(12);
    // Saved under another FAMILYFI_ENCRYPTION_KEY than this process has.
    const cipher = createCipheriv("aes-256-gcm", randomBytes(32), iv);
    const ciphertext = Buffer.concat([cipher.update("unifi-key-example", "utf8"), cipher.final()]);
    const household = { ...stubHousehold(), unifiKeyCiphertext: ciphertext, unifiKeyIv: iv, unifiKeyAuthTag: cipher.getAuthTag() } as Household;
    expect(() => clientForHousehold(household)).toThrow(/FAMILYFI_ENCRYPTION_KEY no longer matches/);
  });

  it("uses HttpUnifiClient in prod", () => {
    setMode("prod");
    const client = probeClient({
      apiKey: "live-key-value",
      baseUrl: "https://127.0.0.1/proxy/network/integration",
    });
    expect(client).toBeInstanceOf(HttpUnifiClient);
  });

  it("content filters are created, replaced and deleted, and one with no category is refused", async () => {
    const client = new MockUnifiClient(createMockUnifiState({}));
    const write = {
      name: "FamilyFi Test", enabled: false, client_macs: ["02:00:00:00:00:01"], network_ids: [], categories: ["FAMILY"],
      allow_list: [], block_list: [], safe_search: [], schedule: { mode: "ALWAYS" as const },
    };
    const created = await client.createContentFilter("site", write);
    expect(await client.listContentFilters("site")).toEqual([{ ...write, _id: created._id }]);
    await client.updateContentFilter("site", created._id, { ...write, safe_search: ["GOOGLE"] });
    expect((await client.listContentFilters("site"))[0].safe_search).toEqual(["GOOGLE"]);
    await client.deleteContentFilter("site", created._id);
    expect(await client.listContentFilters("site")).toEqual([]);
    const refused = await client.createContentFilter("site", { ...write, categories: [] }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(UnifiHttpError);
    expect((refused as UnifiHttpError).status).toBe(400);
  });

  it("documents the dummy key in the startup banner", () => {
    expect(unifiMockBanner()).toContain("UniFi mock enabled");
    expect(unifiMockBanner()).toContain("mock-unifi-key");
    expect(unifiMockBanner()).toContain(`Administrator login: ${DEV_ADMIN.username}`);
  });

  it("hands every bundled copy of the module the same mock gateway", async () => {
    resetDevMockClientForTests();
    vi.resetModules();
    const other = await import("@/server/unifi/dev-mock");
    expect(other.getSharedDevMockClient).not.toBe(getSharedDevMockClient);
    expect(other.getSharedDevMockClient()).toBe(getSharedDevMockClient());
  });
});
