/** The firewall half of the UniFi plugin: how it keeps the policies it made, in its own store. */

import { afterEach, describe, expect, it, vi } from "vitest";
import { BLOCKED_WEBSITES, dpiAppItem, dpiCategoryItem, WEBSITES_CONTENT_FILTER } from "@/lib/filter-items";
import { memoryPluginStore } from "@/server/plugin-values";
import type { FilterItem, FilterValue, Rule } from "@/server/plugins/filter/plugin";
import { unifiItem, UnifiFilterPlugin } from "@/server/plugins/filter/unifi";
import type { UnifiPolicyObject, UnifiSite } from "@/server/plugins/filter/unifi-firewall";
import { UnifiHttpError } from "@/server/unifi/errors";
import { createMockUnifiState, MockUnifiClient } from "@/server/unifi/mock";
import { inEnglish } from "../helpers/english";

const SITE = "site-1";
const MAC = "02:00:00:00:00:01";
const OTHER_MAC = "02:00:00:00:00:02";

function setup(over: Partial<UnifiSite> = {}, catalog?: () => Promise<{ categories: { id: number; name: string }[]; applications: { id: number; name: string }[] }>) {
  const client = new MockUnifiClient(createMockUnifiState({}));
  const store = memoryPluginStore();
  const site: UnifiSite = {
    destinationZoneId: "zone-external",
    zoneNames: { "zone-internal": "Internal" },
    devices: [MAC, OTHER_MAC].map((mac) => ({ mac, groupId: "group-1", zoneId: "zone-internal", inScope: true })),
    networks: [],
    networkScope: { manageAllNetworks: true, managedNetworkIds: [] },
    categoryWebsites: {},
    familyfiMac: null,
    ...over,
  };
  const plugin = new UnifiFilterPlugin({ client, siteId: SITE, store, site, catalog });
  const writes = () => client.calls.filter((call) => call.method !== "GET");
  const records = async () => Object.fromEntries((await store.list<UnifiPolicyObject>("policy:")).map((row) => [row.key, row.value]));
  return { client, store, plugin, writes, records };
}

function rule(values: Record<string, FilterValue>, over: Partial<Rule> = {}, macs: string[] = [MAC, OTHER_MAC]): Rule {
  return {
    key: "rule:r1:always",
    ruleId: "r1",
    name: "Homework",
    enabled: true,
    impact: { mode: "groups", groupIds: ["group-1"] },
    schedule: [{ mode: "always" }],
    values: Object.fromEntries(
      Object.entries(values).map(([id, value]): [string, FilterItem] => [id, { ...(unifiItem(id) ?? { id, name: id, section: "more", type: "switch", defaultValue: false, pluginValue: null }), value }]),
    ),
    devicesImpacted: async () => macs,
    ...over,
  };
}

const video = () => rule({ [dpiCategoryItem(4)]: true });
const KEY = "policy:rule:r1:always|zone-internal";

describe("UniFi plugin firewall policies", () => {
  it("an unchanged policy that is on the gateway is not written again", async () => {
    const { plugin, writes, records } = setup();
    await plugin.sync([video()]);
    expect(writes()).toHaveLength(1);
    await plugin.sync([video()]);
    expect(writes()).toHaveLength(1);
    expect((await records())[KEY]).toMatchObject({ ruleId: "r1", error: null, drift: null });
    expect((await records())[KEY].pending).toBeUndefined();
  });

  it("a policy changed in the UniFi console is written back, and what changed is recorded", async () => {
    const { plugin, client, writes, records } = setup();
    await plugin.sync([video()]);
    client.state.policies[0].enabled = false;
    await plugin.sync([video()]);
    expect(client.state.policies[0].enabled).toBe(true);
    expect(writes().map((call) => call.method)).toEqual(["POST", "PUT"]);
    const record = (await records())[KEY];
    expect(record.drift).toEqual([{ field: "switch", familyfi: true, gateway: false }]);
    expect(record.driftSeenAt).not.toBeNull();
  });

  it("a rule that changed updates the policy it recorded, and one deleted on the console is made again", async () => {
    const { plugin, client, writes, records } = setup();
    await plugin.sync([video()]);
    const id = client.state.policies[0].id;
    await plugin.sync([rule({ [dpiCategoryItem(4)]: true, [dpiCategoryItem(24)]: true })]);
    expect(writes().map((call) => call.method)).toEqual(["POST", "PUT"]);
    expect((await records())[KEY].externalId).toBe(id);
    client.state.policies.length = 0;
    await plugin.sync([video()]);
    expect(client.state.policies).toHaveLength(1);
    expect((await records())[KEY].externalId).toBe(client.state.policies[0].id);
  });

  it("a create the gateway refused is reported, keeps nothing pending and is tried again", async () => {
    const { plugin, client, records } = setup();
    client.createError = new UnifiHttpError(400, "POST", "/policies", "The gateway refused it.");
    const [outcome] = await plugin.sync([video()]);
    expect(inEnglish(outcome.error)).toContain("refused");
    expect((await records())[KEY]).toMatchObject({ externalId: null, error: outcome.error });
    expect((await records())[KEY].pending).toBeUndefined();
    client.createError = undefined;
    expect((await plugin.sync([video()]))[0].error).toBeNull();
    expect(client.state.policies).toHaveLength(1);
  });

  it("a create whose answer was lost is found by what was sent, not made twice", async () => {
    const { plugin, client, records } = setup();
    client.throwAfterCreate = true;
    const [outcome] = await plugin.sync([video()]);
    expect(outcome.error).not.toBeNull();
    expect((await records())[KEY].pending).toBeDefined();
    client.throwAfterCreate = false;
    await plugin.sync([video()]);
    expect(client.state.policies).toHaveLength(1);
    expect((await records())[KEY]).toMatchObject({ externalId: client.state.policies[0].id, error: null });
  });

  describe("a create the gateway finishes late", () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    const refused = () => new UnifiHttpError(400, "POST", "/policies", "The gateway refused it.");

    /** The next create gets no answer, and makes its policy only when told to finish. */
    function slowCreate(client: MockUnifiClient) {
      const real = client.createPolicy.bind(client);
      let finish!: () => Promise<unknown>;
      vi.spyOn(client, "createPolicy").mockImplementationOnce(async (siteId, body) => {
        finish = () => real(siteId, body);
        throw new Error("timed out");
      });
      return () => finish();
    }

    it("is taken back for the rule that still wants it while the gateway refuses another", async () => {
      const { plugin, client, records } = setup();
      const finish = slowCreate(client);
      await plugin.sync([video()]);
      client.createError = refused();
      await plugin.sync([video()]);
      client.createError = undefined;
      await finish();
      const [late] = client.state.policies;
      client.createError = refused();
      expect((await plugin.sync([video()]))[0].error).toBeNull();
      expect(client.state.policies.map((policy) => policy.id)).toEqual([late.id]);
      expect(Object.keys(await records())).toEqual([KEY]);
      expect((await records())[KEY]).toMatchObject({ externalId: late.id, error: null });
    });

    it("is taken back when its rule was removed and came back meanwhile", async () => {
      const { plugin, client, records } = setup();
      const finish = slowCreate(client);
      await plugin.sync([video()]);
      await plugin.sync([]);
      await finish();
      client.createError = refused();
      expect((await plugin.sync([video()]))[0].error).toBeNull();
      expect(client.state.policies).toHaveLength(1);
      expect(Object.keys(await records())).toEqual([KEY]);
    });

    it("is never deleted by its old record when the pass that took it back stopped before removing that", async () => {
      const { plugin, client, store, records } = setup();
      const finish = slowCreate(client);
      await plugin.sync([video()]);
      await plugin.sync([]);
      await finish();
      // Its delete was refused, so the late record holds its id.
      vi.spyOn(client, "deletePolicy").mockRejectedValueOnce(refused());
      await expect(plugin.sync([])).rejects.toThrow();
      vi.spyOn(store, "remove").mockRejectedValueOnce(new Error("connection terminated"));
      await expect(plugin.sync([video()])).rejects.toThrow("connection terminated");
      expect(Object.keys(await records())).toHaveLength(2);
      await plugin.sync([video()]);
      expect(client.state.policies).toHaveLength(1);
      expect(Object.keys(await records())).toEqual([KEY]);
    });

    it("is still looked for when keeping its record fails", async () => {
      const { plugin, client, store } = setup();
      const finish = slowCreate(client);
      await plugin.sync([video()]);
      const set = store.set.bind(store);
      let failed = false;
      vi.spyOn(store, "set").mockImplementation(async (key, value) => {
        if (!failed && key.includes("|late-")) {
          failed = true;
          throw new Error("connection terminated");
        }
        return set(key, value);
      });
      await plugin.sync([video()]);
      expect(failed).toBe(true);
      await finish();
      await plugin.sync([]);
      expect(client.state.policies).toHaveLength(0);
    });

    it("is waited for ten minutes, then its record goes", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-01T00:00:00Z") });
      const { plugin, client, records } = setup();
      slowCreate(client);
      await plugin.sync([video()]);
      await plugin.sync([video()]);
      expect(Object.keys(await records())).toHaveLength(2);
      vi.setSystemTime(new Date("2026-01-01T00:09:59Z"));
      await plugin.sync([video()]);
      expect(Object.keys(await records())).toHaveLength(2);
      vi.setSystemTime(new Date("2026-01-01T00:10:01Z"));
      await plugin.sync([video()]);
      expect(Object.keys(await records())).toEqual([KEY]);
    });
  });

  it("an administrator’s matching policy that was there before the create is never taken", async () => {
    const made = setup();
    await made.plugin.sync([video()]);
    const theirs = { ...made.client.state.policies[0], id: "theirs" };
    const { plugin, client, records } = setup();
    client.state.policies.push(theirs);
    client.createError = new UnifiHttpError(500, "POST", "/policies", "No answer.");
    await plugin.sync([video()]);
    client.createError = undefined;
    await plugin.sync([video()]);
    expect((await records())[KEY].externalId).not.toBe("theirs");
    await plugin.sync([]);
    expect(client.state.policies.map((policy) => policy.id)).toEqual(["theirs"]);
  });

  it("a policy no rule asks for is deleted with its record, and a failed one doesn’t stop the others", async () => {
    const { plugin, client, records } = setup();
    const second = rule({ [dpiAppItem(12)]: true }, { key: "rule:r2:always", ruleId: "r2", name: "Games" });
    client.createError = (body) => (body.name.includes("Games") ? new UnifiHttpError(400, "POST", "/policies", "Refused.") : undefined);
    const outcomes = await plugin.sync([second, video()]);
    expect(outcomes.map((outcome) => outcome.error === null)).toEqual([false, true]);
    expect(client.state.policies).toHaveLength(1);
    client.createError = undefined;
    await plugin.sync([]);
    expect(client.state.policies).toHaveLength(0);
    expect(await records()).toEqual({});
  });

  it("a deleted rule’s policy the gateway won’t delete fails the pass and is tried again", async () => {
    const { plugin, client, records } = setup();
    await plugin.sync([video()]);
    const deletePolicy = client.deletePolicy.bind(client);
    client.deletePolicy = async () => {
      throw new UnifiHttpError(500, "DELETE", "/policies", "Refused.");
    };
    await expect(plugin.sync([])).rejects.toThrow();
    expect(client.state.policies).toHaveLength(1);
    expect((await records())[KEY].error).not.toBeNull();
    client.deletePolicy = deletePolicy;
    await plugin.sync([]);
    expect(client.state.policies).toHaveLength(0);
    expect(await records()).toEqual({});
  });

  it("a rule whose devices are out of view keeps its policy, unless it names the FamilyFi computer", async () => {
    const devices = (zoneId: string | null) => [{ mac: MAC, groupId: "group-1", zoneId, inScope: true }];
    const first = setup({ devices: devices("zone-internal") });
    await first.plugin.sync([video()]);
    const away = new UnifiFilterPlugin({ client: first.client, siteId: SITE, store: first.store, site: { ...siteOf(devices(null)) } });
    await away.sync([video()]);
    expect(first.client.state.policies).toHaveLength(1);
    const computer = new UnifiFilterPlugin({ client: first.client, siteId: SITE, store: first.store, site: { ...siteOf(devices(null)), familyfiMac: MAC } });
    await computer.sync([video()]);
    expect(first.client.state.policies).toHaveLength(0);
  });

  it("plan lists what sync would do and writes nothing", async () => {
    const { plugin, writes, records } = setup();
    expect(inEnglish(await plugin.plan([video()]))).toEqual([
      { ruleId: "r1", name: "FamilyFi Homework", change: "new", kind: "Firewall policy", impact: { mode: "groups", groupIds: ["group-1"] } },
    ]);
    expect(writes()).toHaveLength(0);
    expect(await records()).toEqual({});
    await plugin.sync([video()]);
    expect(inEnglish(await plugin.plan([video()]))).toEqual([]);
    expect((await plugin.plan([])).map((change) => change.change)).toEqual(["removed"]);
  });

  it("categories and apps in one rule make two policies", async () => {
    const { plugin, client, records } = setup();
    await plugin.sync([rule({ [dpiCategoryItem(4)]: true, [dpiAppItem(12)]: true })]);
    expect(client.state.policies.map((policy) => policy.name).sort()).toEqual(["FamilyFi Homework", "FamilyFi Homework (apps)"]);
    expect(Object.keys(await records()).sort()).toEqual([KEY.replace("always|", "always+apps|"), KEY].sort());
  });

  it("entered websites join the category’s websites policy", async () => {
    const { plugin, client } = setup({ categoryWebsites: { video: ["b.example"] } });
    await plugin.sync([rule({ [dpiCategoryItem(4)]: true, [BLOCKED_WEBSITES]: ["a.example"] })]);
    const websites = client.state.policies.find((policy) => policy.name === "FamilyFi Homework (websites)");
    expect(JSON.stringify(websites?.destination)).toContain('["a.example","b.example"]');
    expect(client.state.policies).toHaveLength(2);
  });

  it("any DPI id is accepted and an unknown id is refused", async () => {
    const { plugin, writes } = setup();
    expect((await plugin.sync([rule({ [dpiAppItem(987654)]: true })]))[0].error).toBeNull();
    const [outcome] = await plugin.sync([rule({ DPI_APP_x: true }, { key: "rule:r2:always", ruleId: "r2" }), rule({ [dpiAppItem(987654)]: true })]);
    expect(inEnglish(outcome.error)).toContain("nothing called");
    expect(writes()).toHaveLength(1);
  });

  it("a rule with a firewall pick and two schedule entries is refused", async () => {
    const { plugin } = setup();
    const weekly = (days: number[]) => ({ mode: "weekly" as const, days, time: { start: "20:00", end: "07:00" } });
    const [outcome] = await plugin.sync([rule({ [dpiCategoryItem(4)]: true }, { schedule: [weekly([1]), weekly([2])] })]);
    expect(inEnglish(outcome.error)).toBe("UniFi Network takes one schedule for each firewall policy.");
  });

  it("basic filtering on a whole network is refused, and a category there is not", async () => {
    const { plugin } = setup({ networks: [{ id: "net-1", name: "Home", zoneId: "zone-internal" }] });
    const onNetwork = { impact: { mode: "networks" as const, networkIds: ["net-1"] } };
    const outcomes = await plugin.sync([rule({ FAMILY: true }, { ...onNetwork, key: "rule:r2", ruleId: "r2" }), rule({ [dpiCategoryItem(4)]: true }, onNetwork, [])]);
    expect(inEnglish(outcomes.map((outcome) => outcome.error))).toEqual(["UniFi Network can’t use basic filtering, Block ads or Safe Search on a whole network.", null]);
  });

  it("the offer lists the gateway’s categories and apps by name", async () => {
    const { plugin } = setup({}, async () => ({ categories: [{ id: 4, name: "Media streaming services" }, { id: 77, name: "Shopping" }], applications: [{ id: 12, name: "Example Tube" }] }));
    const items = (await plugin.offer()).items;
    expect(items.find((item) => item.id === dpiCategoryItem(77))).toMatchObject({ name: "Shopping", type: "pick", section: "more" });
    expect(items.find((item) => item.id === dpiAppItem(12))).toMatchObject({ name: "Example Tube", type: "pick", section: "apps" });
    expect(items.filter((item) => item.id === dpiCategoryItem(4))).toHaveLength(1);
    expect(inEnglish(items.find((item) => item.id === dpiCategoryItem(4))?.name)).toBe("Video");
  });

  it("the offer is the fixed items when the list can’t be read", async () => {
    const { plugin } = setup({}, async () => {
      throw new Error("The gateway is away.");
    });
    expect((await plugin.offer()).items.map((item) => item.id)).toEqual(["FAMILY", "SAFE_SEARCH", "ADVERTISEMENT", ...[4, 24, 8, 11, 0].map(dpiCategoryItem), BLOCKED_WEBSITES, WEBSITES_CONTENT_FILTER]);
  });

  it("a household with no content item makes no content filtering call", async () => {
    const { plugin, client } = setup();
    await plugin.sync([video()]);
    await plugin.sync([video()]);
    expect(client.calls.some((call) => call.path.includes("content-filtering"))).toBe(false);
  });
});

function siteOf(devices: UnifiSite["devices"]): UnifiSite {
  return {
    destinationZoneId: "zone-external",
    zoneNames: { "zone-internal": "Internal" },
    devices,
    networks: [],
    networkScope: { manageAllNetworks: true, managedNetworkIds: [] },
    categoryWebsites: {},
    familyfiMac: null,
  };
}
