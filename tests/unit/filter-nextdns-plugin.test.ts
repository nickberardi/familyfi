/**
 * The NextDNS content filtering provider (issue 607, issue 620 PR16) against its simulator, which
 * answers in the recorded NextDNS shapes: every plugin case, run directly, as its own version 2
 * provider and through the version 1 adapter, skipped only for what it declares it can't do.
 */

import { describe, expect, it } from "vitest";
import { PLUGIN_ROUTES, throughRoute, entry, Harness } from "@/server/filters/conformance/harness";
import { PLUGIN_CASES, runPluginCase, SKIPS } from "@/server/filters/conformance/plugin-cases";
import { createNextDnsPluginFixture, NEXTDNS_DECLARATION, NextDnsContentFilterPlugin } from "@/server/filters/plugins/nextdns/plugin";
import { fetchNextDnsApi, NextDnsHttpError } from "@/server/filters/plugins/nextdns/api";
import { setupLimits } from "@/server/plugins/limits";
import { UNIFI_NETWORK_BLOCKING } from "@/server/plugins/unifi/network-blocking";

/** What NextDNS can't do, each a skip on the closed list. */
const SKIPPED: Record<string, keyof typeof SKIPS> = {
  P4: "allow_sites",
  P6: "group_scope",
  P10: "native_schedule",
  P11: "native_schedule",
  P12: "off_state",
  P14: "per_target_objects",
  P27: "explain",
};

describe("content filter plugin cases: NextDNS", () => {
  for (const route of PLUGIN_ROUTES) {
    for (const pluginCase of PLUGIN_CASES) {
      it(`${route} ${pluginCase.id}: ${pluginCase.title}`, async () => {
        // As version 2 it declares group targets (through per-group DNS), so P6 runs: each group is on a network of its own.
        const skip = route === "v2" && pluginCase.id === "P6" ? undefined : SKIPPED[pluginCase.id];
        const expected = skip ? { id: pluginCase.id, status: "skipped", reason: SKIPS[skip].why } : { id: pluginCase.id, status: "passed" };
        expect(await runPluginCase(pluginCase, throughRoute(createNextDnsPluginFixture(), route))).toEqual(expected);
      });
    }
  }
});

describe("NextDNS plugin", () => {
  it("holds one profile per network, merging every rule for it", async () => {
    const fixture = createNextDnsPluginFixture();
    const harness = new Harness(fixture);
    await harness.sync([entry(fixture.groups.kids, { rule: "a", picks: ["porn"] }), entry(fixture.groups.kids, { rule: "b", sites: { deny: ["blocked.example"] } })]);
    const objects = await fixture.plugin.list();
    expect(objects).toHaveLength(1);
    expect(objects[0]!.body).toMatchObject({ categories: ["porn"], denylist: ["blocked.example"] });
  });

  it("finds, sees and removes on leaving the profiles FamilyFi recorded, from a fresh start", async () => {
    const fixture = createNextDnsPluginFixture();
    await new Harness(fixture).sync([entry(fixture.groups.kids, { picks: ["porn"] })]);
    const networkId = fixture.groups.kids.networkIds[0]!;
    const id = fixture.plugin.profileFor(networkId)!;
    const parent = await fixture.parentObject();
    const fresh = new NextDnsContentFilterPlugin({ api: fixture.service, recorded: async () => [{ key: `nextdns:network:${networkId}`, objectId: id }] });
    expect(await fresh.observe(fixture.groups.kids)).toBe("observed");
    expect((await fresh.dnsEndpoint({ kind: "network", networkId }))?.dohUrl).toBe(`https://dns.nextdns.io/${id}`);
    await fresh.deregister();
    expect([...fixture.service.profiles.keys()]).toEqual([parent]);
  });

  it("refuses a group with no network of its own, and an allowed website, by name", () => {
    const fixture = createNextDnsPluginFixture();
    const byDevice = { id: "group-devices", devices: fixture.groups.kids.devices, networkIds: [] };
    expect(fixture.plugin.plan([entry(byDevice, { picks: ["porn"] })]).refused).toMatchObject([{ code: "unsupported" }]);
    expect(fixture.plugin.plan([entry(fixture.groups.kids, { picks: ["porn"], sites: { allow: ["news.example"] } })]).refused).toMatchObject([{ pick: "sites.allow" }]);
  });

  it("gives each network's profile as its DNS endpoint", async () => {
    const fixture = createNextDnsPluginFixture();
    await new Harness(fixture).sync([entry(fixture.groups.kids, { picks: ["porn"] })]);
    const networkId = fixture.groups.kids.networkIds[0]!;
    const id = fixture.plugin.profileFor(networkId)!;
    const endpoint = await fixture.plugin.v2().providers.content_filtering!.dnsEndpoint!({ kind: "network", networkId });
    expect(endpoint).toEqual({ addresses: [expect.stringMatching(/^192\.0\.2\./), `2001:db8::${id}`], dohUrl: `https://dns.nextdns.io/${id}` });
    expect(await fixture.plugin.dnsEndpoint({ kind: "household" })).toBeNull();
  });

  it("refuses group rules through per-group DNS on UniFi, and allows network rules", () => {
    const refused = setupLimits({ network_blocking: UNIFI_NETWORK_BLOCKING, content_filtering: NEXTDNS_DECLARATION })
      .filter((limit) => limit.capability === "content_filtering" && limit.refusal)
      .map((limit) => [limit.subject, limit.refusal!.code]);
    expect(refused).toEqual([
      ["entry:domain:allow", "not_in_setup"],
      ["target:group", "per_group_dns"],
    ]);
  });

  it("reaches only api.nextdns.io with the key in a header, and reads errors by status", async () => {
    const seen: { url: string; key: string | null }[] = [];
    const api = fetchNextDnsApi("test-key", (async (url: string, init: RequestInit) => {
      seen.push({ url, key: new Headers(init.headers).get("X-Api-Key") });
      return new Response(JSON.stringify({ errors: [{ code: "unauthorized" }] }), { status: 401 });
    }) as unknown as typeof fetch);
    await expect(api.request("GET", "/profiles")).rejects.toBeInstanceOf(NextDnsHttpError);
    expect(seen).toEqual([{ url: "https://api.nextdns.io/profiles", key: "test-key" }]);
  });
});
