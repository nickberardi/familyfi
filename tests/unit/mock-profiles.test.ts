/**
 * The mock plugin for every capability and its setup profiles (issue 618, step 2): each profile's
 * editor refusal cases, the content filter cases P1 to P31 under each profile that has content
 * filtering, and the mock's discovery and health.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { throughRoute } from "@/server/filters/conformance/harness";
import { PLUGIN_CASES, runPluginCase } from "@/server/filters/conformance/plugin-cases";
import { REFUSAL_CASES } from "@/server/filters/conformance/refusal-cases";
import { createMockPlugin, createMockPluginFixture, MOCK_CAPABILITIES, MockContentFilterPlugin } from "@/server/filters/plugins/mock/plugin";
import { MOCK_PROFILES, mockProfile, useMockProfile } from "@/server/filters/plugins/mock/profiles";
import { reviewedPlugins } from "@/server/filters/registry";
import { householdDeclarations } from "@/server/plugins/limits";
import { createFixtureUnifiClient, devMockHousehold } from "@/server/unifi/dev-mock";

const NAMES = ["unifi-like", "dns-filter-only", "network-only", "no-schedules", "per-group-dns"];
const columns = { filterPluginId: null, filterPluginVersion: null, filterPluginSource: null, filterPluginSettings: null, filterPluginSecretCiphertext: null, filterPluginSecretIv: null, filterPluginSecretAuthTag: null };

afterEach(() => {
  useMockProfile(null);
  vi.unstubAllEnvs();
});

describe("mock setup profiles", () => {
  it("ships the named profiles, and no ip-only-discovery profile", () => {
    expect(Object.keys(MOCK_PROFILES).sort()).toEqual([...NAMES].sort());
    for (const profile of Object.values(MOCK_PROFILES)) expect(profile.discovery?.granularity ?? "mac+ip").toBe("mac+ip");
  });

  for (const name of NAMES) {
    for (const refusalCase of REFUSAL_CASES) {
      it(`${name} ${refusalCase.id}: ${refusalCase.title}`, () => refusalCase.run(mockProfile(name)));
    }
  }

  it("unifi-like declares what the mock content filter always has", () => {
    const declared = new MockContentFilterPlugin({ gateway: createFixtureUnifiClient(), siteId: "site", timezone: "UTC", profile: mockProfile("unifi-like") });
    expect(declared.capabilities).toEqual(MOCK_CAPABILITIES);
  });

  it("the household's limits follow the active profile in test, and UniFi without one or in prod", () => {
    vi.stubEnv("FAMILYFI_MODE", "prod");
    useMockProfile("per-group-dns");
    expect(householdDeclarations(columns).network_blocking?.perGroupDns).toBe(false);
    vi.stubEnv("FAMILYFI_MODE", "test");
    useMockProfile(null);
    expect(householdDeclarations(columns).network_blocking?.perGroupDns).toBe(false);
    useMockProfile("per-group-dns");
    expect(householdDeclarations(columns).network_blocking?.perGroupDns).toBe(true);
    useMockProfile("network-only");
    expect(householdDeclarations(columns).content_filtering).toBeNull();
    expect(() => useMockProfile("ip-only-discovery")).toThrow(/no profile/);
  });

  it("is never offered in prod or demo", () => {
    for (const mode of ["prod", "demo"]) expect(reviewedPlugins({ FAMILYFI_MODE: mode }).map((plugin) => plugin.id)).toEqual(["familyfi.unifi", "familyfi.unifi-cybersecure", "familyfi.nextdns"]);
    for (const mode of ["dev", "test"]) expect(reviewedPlugins({ FAMILYFI_MODE: mode }).map((plugin) => plugin.id)).toContain("familyfi.mock");
  });
});

describe("content filter cases under each profile with content filtering", () => {
  for (const name of NAMES.filter((item) => mockProfile(item).contentFiltering)) {
    for (const pluginCase of PLUGIN_CASES) {
      it(`${name} ${pluginCase.id}: ${pluginCase.title}`, async () => {
        const outcome = await runPluginCase(pluginCase, throughRoute(createMockPluginFixture(undefined, { profile: mockProfile(name) }), "v2"));
        // A profile may hold no window itself; the suite skips by what is declared, never fails.
        expect(["passed", "skipped"]).toContain(outcome.status);
      });
    }
  }
});

describe("the mock with every capability", () => {
  it("offers what its profile turns on, each declared", () => {
    const content = new MockContentFilterPlugin({ gateway: createFixtureUnifiClient(), siteId: "site", timezone: "UTC", profile: mockProfile("unifi-like") });
    const all = createMockPlugin(mockProfile("unifi-like"), { content });
    expect(Object.keys(all.providers).sort()).toEqual(["content_filtering", "discovery", "health", "network_blocking"]);
    expect(Object.keys(all.declarations).sort()).toEqual(["content_filtering", "discovery", "health", "network_blocking"]);
    const filterOnly = createMockPlugin(mockProfile("dns-filter-only"), { content });
    expect(Object.keys(filterOnly.providers)).toEqual(["content_filtering"]);
    expect(filterOnly.declarations.content_filtering).toMatchObject({ targets: ["group"], dnsSteering: "can_be_steered" });
  });

  it("discovers the dev mock's devices, each with its MAC", async () => {
    const household = devMockHousehold(createFixtureUnifiClient({ friendlyNames: true }).state);
    const discovery = createMockPlugin(mockProfile("unifi-like"), { household: () => household }).providers.discovery!;
    const devices = await discovery.devices();
    expect(devices.length).toBeGreaterThan(0);
    expect(devices.every((device) => /^[0-9a-f:]{17}$/.test(device.mac))).toBe(true);
    expect((await discovery.networks()).length).toBe(household.networks.length);
  });

  it("reports the findings and outage a test injects, and nothing else", async () => {
    const health = createMockPlugin(mockProfile("unifi-like")).providers.health!;
    expect([await health.status(), await health.findings()]).toEqual([{ kind: "ok" }, []]);
    health.inject({ outage: true, findings: [{ code: "mock", severity: "warning", text: "Injected." }] });
    expect((await health.status()).kind).toBe("unreachable");
    expect(await health.findings()).toEqual([{ code: "mock", severity: "warning", text: "Injected." }]);
  });

  it("steers DNS per group only where the profile declares it", async () => {
    const reason = { code: "sync" as const, serviceText: "t", changeId: "c" };
    const group = { kind: "group" as const, group: { id: "g", devices: [], networkIds: [] } };
    await expect(createMockPlugin(mockProfile("unifi-like")).providers.network_blocking!.steer(group, null, reason)).rejects.toThrow(/one group/);
    await createMockPlugin(mockProfile("per-group-dns")).providers.network_blocking!.steer(group, { addresses: ["192.0.2.53"] }, reason);
  });
});
