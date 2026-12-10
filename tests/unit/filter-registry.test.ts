/**
 * The content filter plugin registry and its interface version adapters: UniFi is the default, the
 * reviewed list is the JSON index, settings split into plain values and encrypted secrets, and a
 * plugin built for a version FamilyFi doesn't run is refused in plain words.
 */

import { describe, expect, it, vi } from "vitest";
import { adapt, checkInterfaceVersion, SUPPORTED_INTERFACE_VERSIONS, unsupportedVersionText, UnsupportedInterfaceVersion } from "@/server/filters/adapters";
import { createMockPluginFixture, MOCK_PLUGIN_ID } from "@/server/filters/plugins/mock/plugin";
import { UNIFI_CYBERSECURE_PLUGIN_ID, UNIFI_PLUGIN_ID } from "@/server/filters/plugins/unifi/plugin";
import type { Capability } from "@/server/plugins/interface";
import { activePlugin, openPlugin, pluginSecrets, pluginSettings, REVIEWED_PLUGINS, reviewedPlugins, secretColumns, splitValues, usesUnifi } from "@/server/filters/registry";
import { createMockUnifiState, MockUnifiClient } from "@/server/unifi/mock";
import type { UnifiClient } from "@/server/unifi/client";
import { withPolicyOwnership } from "@/server/unifi/policy-ownership";

vi.mock("@/server/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/env")>()),
  encryptionKey: () => Buffer.alloc(32, 7),
}));

const none = {
  filterPluginId: null,
  filterPluginVersion: null,
  filterPluginSource: null,
  filterPluginSettings: null,
  filterPluginSecretCiphertext: null,
  filterPluginSecretIv: null,
  filterPluginSecretAuthTag: null,
};

describe("content filter plugin registry", () => {
  it("uses UniFi for a household that stored no plugin", () => {
    expect(activePlugin(none)).toEqual({ id: UNIFI_PLUGIN_ID, version: "1.0.0", reviewed: true });
    expect(usesUnifi(none)).toBe(true);
    expect(pluginSettings(none)).toEqual({});
    expect(pluginSecrets(none)).toEqual({});
  });

  it("names an installed plugin unreviewed, and a reviewed one by its index entry", () => {
    expect(activePlugin({ ...none, filterPluginId: MOCK_PLUGIN_ID })).toEqual({ id: MOCK_PLUGIN_ID, version: "1.0.0", reviewed: true });
    expect(activePlugin({ ...none, filterPluginId: "example.other", filterPluginSource: "x" })).toEqual({ id: "example.other", version: "", reviewed: false });
    expect(usesUnifi({ ...none, filterPluginId: "example.other" })).toBe(false);
    // UniFi CyberSecure runs inside the sync pass, as UniFi does.
    expect(usesUnifi({ ...none, filterPluginId: UNIFI_CYBERSECURE_PLUGIN_ID })).toBe(true);
    expect(pluginSettings({ ...none, filterPluginSettings: ["not", "an", "object"] })).toEqual({});
  });

  it("offers the mock filter only alongside the mock gateway", () => {
    expect(REVIEWED_PLUGINS.map((plugin) => plugin.id)).toEqual([UNIFI_PLUGIN_ID, UNIFI_CYBERSECURE_PLUGIN_ID, "familyfi.nextdns", MOCK_PLUGIN_ID]);
    expect(reviewedPlugins({ FAMILYFI_MODE: "prod" }).map((plugin) => plugin.id)).toEqual([UNIFI_PLUGIN_ID, UNIFI_CYBERSECURE_PLUGIN_ID, "familyfi.nextdns"]);
    expect(reviewedPlugins({ FAMILYFI_MODE: "dev" }).map((plugin) => plugin.id)).toEqual([UNIFI_PLUGIN_ID, UNIFI_CYBERSECURE_PLUGIN_ID, "familyfi.nextdns", MOCK_PLUGIN_ID]);
  });

  it("lists each reviewed plugin's capabilities and an interface version FamilyFi runs", () => {
    const known: readonly Capability[] = ["discovery", "network_blocking", "content_filtering", "health"];
    for (const plugin of REVIEWED_PLUGINS) {
      expect(plugin.capabilities).toEqual(plugin.id === MOCK_PLUGIN_ID ? known : ["content_filtering"]);
      expect(plugin.capabilities.every((capability) => known.includes(capability))).toBe(true);
      expect(SUPPORTED_INTERFACE_VERSIONS).toContain(plugin.interfaceVersion);
    }
  });

  it("splits a form's values by kind and keeps secrets encrypted", () => {
    const form = { fields: [{ key: "profile", label: "Profile", kind: "text" as const }, { key: "token", label: "Token", kind: "secret" as const }, { key: "strict", label: "Strict", kind: "boolean" as const }, { key: "unset", label: "Unset", kind: "text" as const }] };
    const split = splitValues(form, { profile: "abc", token: "t0k3n", strict: "true", stray: "ignored" });
    expect(split).toEqual({ settings: { profile: "abc", strict: true }, secrets: { token: "t0k3n" } });
    expect(splitValues(undefined, { anything: "x" })).toEqual({ settings: {}, secrets: {} });
    const columns = secretColumns(split.secrets);
    expect(Buffer.from(columns.filterPluginSecretCiphertext!).toString("utf8")).not.toContain("t0k3n");
    expect(pluginSecrets({ ...none, ...columns })).toEqual({ token: "t0k3n" });
    expect(secretColumns({})).toEqual({ filterPluginSecretCiphertext: null, filterPluginSecretIv: null, filterPluginSecretAuthTag: null });
  });

  it("opens no plugin for UniFi, the mock filter on the mock gateway only, and refuses one not installed", async () => {
    const gateway = new MockUnifiClient(createMockUnifiState({}));
    const deps = { client: withPolicyOwnership(gateway, { connectionIdentity: "test", siteId: "site" } as never), siteId: "site", timezone: "UTC", mockGateway: gateway };
    expect(await openPlugin(none, deps)).toBeNull();
    const mock = await openPlugin({ ...none, filterPluginId: MOCK_PLUGIN_ID }, deps);
    expect(mock?.id).toBe(MOCK_PLUGIN_ID);
    // With a real gateway there is no mock gateway to hand it, and the guarded client is never unwrapped.
    await expect(openPlugin({ ...none, filterPluginId: MOCK_PLUGIN_ID }, { ...deps, mockGateway: null })).rejects.toThrow("runs only against the mock gateway");
    await expect(openPlugin({ ...none, filterPluginId: MOCK_PLUGIN_ID }, { ...deps, client: {} as UnifiClient, mockGateway: undefined })).rejects.toThrow("runs only against the mock gateway");
    await expect(openPlugin({ ...none, filterPluginId: "example.gone" }, deps)).rejects.toThrow("isn't installed");
  });
});

describe("interface version adapters", () => {
  it("adapts a version 1 plugin, every call asynchronous", async () => {
    const { plugin } = createMockPluginFixture();
    const hosted = adapt(plugin);
    expect(hosted).toMatchObject({ id: MOCK_PLUGIN_ID, interfaceVersion: 1, settings: { fields: [] } });
    expect(await hosted.plan([])).toEqual({ policies: [], refused: [] });
    expect(await hosted.manage("home")).toEqual(plugin.manage("home"));
    expect(await hosted.explain({ id: "d", mac: "02:00:00:00:00:99" }, "nothing.example")).toBeNull();
    hosted.close();
    const noExplain = adapt(Object.assign(Object.create(plugin), { explain: undefined, settings: undefined }));
    expect(await noExplain.explain({ id: "d", mac: "02:00:00:00:00:99" }, "x.example")).toBeNull();
    expect("settings" in noExplain).toBe(false);
  });

  it("refuses any other version in plain words", () => {
    expect(() => checkInterfaceVersion(1)).not.toThrow();
    expect(() => checkInterfaceVersion(2)).not.toThrow();
    expect(() => checkInterfaceVersion(3)).toThrow(UnsupportedInterfaceVersion);
    expect(unsupportedVersionText(0)).toBe("This plugin was built for interface version 0. This version of FamilyFi runs plugins built for version 1 or 2, so it can't use this one.");
    expect(unsupportedVersionText("one")).toContain("an interface version FamilyFi can't read");
  });
});

describe("Settings › Content filtering's form", () => {
  it("names the hosts a plugin reaches, and sends every field as typed", async () => {
    const { formValues, hostsLine } = await import("@/lib/content-filtering");
    expect(hostsLine(["a.example", "b.example"])).toBe("Reaches a.example, b.example");
    expect(hostsLine([])).toBe("Reaches no hosts");
    const fields = [{ key: "name", label: "Name", kind: "text" }, { key: "token", label: "Token", kind: "secret" }, { key: "strict", label: "Strict", kind: "boolean" }];
    expect(formValues(fields, { name: "x", strict: true })).toEqual({ name: "x", token: "", strict: true });
    expect(formValues(fields, { strict: "yes" })).toEqual({ name: "", token: "", strict: false });
  });
});

describe("the policy ownership guard", () => {
  it("exposes no route to the raw client", async () => {
    const gateway = new MockUnifiClient(createMockUnifiState({}));
    const guarded = withPolicyOwnership(gateway, { connectionIdentity: "test", siteId: "site" } as never);
    const raw = gateway as unknown;
    // Every property the guarded client answers, by name or symbol, is never the raw client itself.
    const keys = [...Reflect.ownKeys(gateway), ...Reflect.ownKeys(Object.getPrototypeOf(gateway)), ...Object.getOwnPropertySymbols(globalThis), Symbol.for("unguardedClient"), "target", "raw", "client", "inner"];
    for (const key of keys) expect(Reflect.get(guarded, key)).not.toBe(raw);
    const policyOwnership = await import("@/server/unifi/policy-ownership");
    expect(Object.keys(policyOwnership).filter((name) => /unguard|raw|unwrap/i.test(name))).toEqual([]);
  });
});
