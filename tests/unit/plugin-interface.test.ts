/**
 * Plugin interface version 2 (issue 618): the types, and the adapter that runs a version 1 content
 * filter plugin as a version 2 content filtering provider. No behaviour of FamilyFi changes.
 */

import { describe, expect, expectTypeOf, it } from "vitest";
import { contentFilteringProvider } from "@/server/filters/adapters";
import { INTERFACE_VERSION, type Reason, type V2 } from "@/server/filters/plugin";
import { createMockPluginFixture } from "@/server/filters/plugins/mock/plugin";
import type {
  Capability,
  ConnectionEntry,
  ContentFilteringProvider,
  Declaration,
  NameEntry,
  NetworkBlockingProvider,
  Target,
} from "@/server/plugins/interface";

const reason: Reason = { code: "rule_saved", serviceText: "FamilyFi rule rule-1", changeId: "change-1" };

describe("plugin interface version 2 types", () => {
  it("names four capabilities, each with a declaration", () => {
    expectTypeOf<Capability>().toEqualTypeOf<"discovery" | "network_blocking" | "content_filtering" | "health">();
    expectTypeOf<keyof Declaration>().toEqualTypeOf<Capability>();
    expectTypeOf<V2.Capability>().toEqualTypeOf<Capability>();
  });

  it("blocks connections only, and blocks or allows names", () => {
    expectTypeOf<ConnectionEntry["effect"]>().toEqualTypeOf<"block">();
    expectTypeOf<ConnectionEntry["kind"]>().toEqualTypeOf<"everything" | "address" | "country" | "port">();
    expectTypeOf<NameEntry["effect"]>().toEqualTypeOf<"block" | "allow">();
    expectTypeOf<NameEntry["kind"]>().toEqualTypeOf<"domain" | "catalog">();
  });

  it("needs a MAC or an IP address for a device target", () => {
    expectTypeOf<{ kind: "device"; device: { id: "d"; mac: "02:00:00:00:00:01" } }>().toMatchTypeOf<Target>();
    expectTypeOf<{ kind: "device"; device: { id: "d"; ip: "192.0.2.1" } }>().toMatchTypeOf<Target>();
    expectTypeOf<{ kind: "device"; device: { id: "d" } }>().not.toMatchTypeOf<Target>();
  });

  it("keeps steering optional on network blocking, and the DNS endpoint on content filtering", () => {
    expectTypeOf<NetworkBlockingProvider["steer"]>().toBeNullable();
    expectTypeOf<ContentFilteringProvider["dnsEndpoint"]>().toBeNullable();
  });

  it("leaves version 1 as it is", () => {
    expect(INTERFACE_VERSION).toBe(1);
  });
});

describe("version 1 plugin as a version 2 content filtering provider", () => {
  const name = (target: Target, kind: NameEntry["kind"], value: string, effect: NameEntry["effect"], key = `k:${kind}:${value}:${effect}`): NameEntry => ({
    key,
    ruleId: "rule-1",
    name: "Rule rule-1",
    target,
    state: "on",
    schedule: { kind: "always" },
    reason,
    kind,
    value,
    effect,
  });

  it("plans exactly what the version 1 plugin plans for the same entries", () => {
    const fixture = createMockPluginFixture();
    const group = fixture.groups.kids;
    const target: Target = { kind: "group", group };
    const provider = contentFilteringProvider(fixture.plugin);
    const v2 = provider.plan([name(target, "catalog", "GAMBLING", "block", "a"), name(target, "domain", fixture.sites.deny, "block", "b")]);
    const v1 = fixture.plugin.plan([
      { key: "a", ruleId: "rule-1", group, name: "Rule rule-1", what: { picks: ["GAMBLING"] }, state: "on", schedule: { kind: "always" }, reason },
      { key: "b", ruleId: "rule-1", group, name: "Rule rule-1", what: { picks: [], sites: { deny: [fixture.sites.deny], allow: [] } }, state: "on", schedule: { kind: "always" }, reason },
    ]);
    expect(v2).toEqual(v1);
    expect(v2.policies.length).toBeGreaterThan(0);
  });

  it("refuses by name what version 1 can't hold, and plans the rest", () => {
    const fixture = createMockPluginFixture();
    const provider = contentFilteringProvider(fixture.plugin);
    const plan = provider.plan([
      name({ kind: "household" }, "catalog", "GAMBLING", "block", "household"),
      name({ kind: "device", device: { id: "d", ip: "192.0.2.10" } }, "catalog", "GAMBLING", "block", "ip-only"),
      name({ kind: "group", group: fixture.groups.kids }, "catalog", "GAMBLING", "allow", "catalog-allow"),
      name({ kind: "group", group: fixture.groups.kids }, "catalog", "GAMBLING", "block", "kept"),
    ]);
    expect(plan.refused.map((refusal) => [refusal.entryKey, refusal.code])).toEqual([
      ["household", "unsupported"],
      ["ip-only", "unsupported"],
      ["catalog-allow", "unsupported"],
    ]);
    expect(plan.policies.flatMap((policy) => policy.entryKeys)).toContain("kept");
  });

  it("passes the other calls through to the version 1 plugin", async () => {
    const fixture = createMockPluginFixture();
    const provider = contentFilteringProvider(fixture.plugin);
    expect(await provider.catalog()).toEqual(await fixture.plugin.catalog());
    expect(await provider.status()).toEqual(await fixture.plugin.status());
    expect(await provider.list()).toEqual(await fixture.plugin.list());
    expect(provider.manage("home")).toEqual(fixture.plugin.manage("home"));
  });
});
