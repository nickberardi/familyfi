/**
 * The behaviour FamilyFi relies on from every content filtering plugin, as cases that run against
 * any plugin through a fixture. `tests/unit/content-filter-conformance.test.ts` runs them against
 * the Mock. A case that needs something the plugin doesn't offer says so in `applies`, and is
 * skipped for that plugin.
 */

import assert from "node:assert/strict";
import type { ContentFilterOffer, ContentFilterPlugin, DesiredFilter, FilterProblem } from "./plugin";

/** What a device ends up with from every filter that covers it. Each list is sorted. */
export type ConformanceEffective = {
  blockItems: string[];
  blockDomains: string[];
  allowDomains: string[];
  safeSearch: boolean;
  youtubeRestricted: boolean;
};

/** A plugin, and the levers a case needs to make things happen around it. */
export type ConformanceFixture = {
  plugin: ContentFilterPlugin;
  writes(): number;
  addForeign(): Promise<{ stillThere(): Promise<boolean> }>;
  deleteOutside(key: string): Promise<void>;
  failNextWrite(): void;
  /** Makes the plugin's check refuse the filter with this key from now on. */
  refuse(key: string, problem: FilterProblem): void;
  effective(device: { mac: string; networkId?: string }): Promise<ConformanceEffective>;
};

export type ConformanceCase = {
  name: string;
  /** Whether the case applies to a plugin with this offer. */
  applies(offer: ContentFilterOffer): boolean;
  run(fixture: ConformanceFixture): Promise<void>;
};

const MAC = "02:00:00:00:00:01";
const OTHER_MAC = "02:00:00:00:00:02";

/** A valid filter for the offer, with one item when the offer has any. */
function filter(offer: ContentFilterOffer, key: string, overrides: Partial<DesiredFilter> = {}): DesiredFilter {
  return {
    key,
    ruleId: key,
    name: key,
    enabled: true,
    devices: offer.targets.devices ? [MAC] : [],
    networkIds: [],
    windows: [],
    blockItems: offer.items.length > 0 ? [offer.items[0].id] : [],
    blockDomains: [],
    allowDomains: [],
    safeSearch: false,
    youtubeRestricted: false,
    ...overrides,
  };
}

const always = () => true;
const hasItem = (offer: ContentFilterOffer) => offer.items.length > 0;

export const CONTENT_FILTER_CONFORMANCE: ConformanceCase[] = [
  {
    name: "the offer is the same on every call, and its ids are unique",
    applies: always,
    async run({ plugin }) {
      const first = await plugin.offer();
      assert.deepEqual(await plugin.offer(), first);
      const ids = first.items.map((item) => item.id);
      assert.equal(new Set(ids).size, ids.length);
    },
  },
  {
    name: "a synced filter takes effect on its devices, and on no other device",
    applies: (offer) => offer.targets.devices && hasItem(offer),
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const one = filter(offer, "a");
      await fixture.plugin.sync([one]);
      assert.deepEqual((await fixture.effective({ mac: MAC })).blockItems, one.blockItems);
      assert.deepEqual((await fixture.effective({ mac: OTHER_MAC })).blockItems, []);
    },
  },
  {
    name: "syncing the same set again writes nothing",
    applies: always,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const set = [filter(offer, "a")];
      await fixture.plugin.sync(set);
      const writes = fixture.writes();
      await fixture.plugin.sync(set);
      assert.equal(fixture.writes(), writes);
    },
  },
  {
    name: "a changed filter's effect follows it",
    applies: (offer) => offer.blockDomains,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      await fixture.plugin.sync([filter(offer, "a", { blockDomains: ["one.example"] })]);
      await fixture.plugin.sync([filter(offer, "a", { blockDomains: ["two.example"] })]);
      assert.deepEqual((await fixture.effective({ mac: MAC })).blockDomains, ["two.example"]);
    },
  },
  {
    name: "a filter switched off has no effect, and switching it on brings the effect back",
    applies: hasItem,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      await fixture.plugin.sync([filter(offer, "a", { enabled: false })]);
      assert.deepEqual((await fixture.effective({ mac: MAC })).blockItems, []);
      await fixture.plugin.sync([filter(offer, "a", { enabled: true })]);
      assert.deepEqual((await fixture.effective({ mac: MAC })).blockItems, [offer.items[0].id]);
    },
  },
  {
    name: "two filters on one device add up",
    applies: (offer) => offer.blockDomains,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      await fixture.plugin.sync([
        filter(offer, "a", { blockDomains: ["one.example"] }),
        filter(offer, "b", { blockDomains: ["two.example"] }),
      ]);
      assert.deepEqual((await fixture.effective({ mac: MAC })).blockDomains, ["one.example", "two.example"]);
    },
  },
  {
    name: "an allowed domain is allowed where an item is blocked, and a domain blocked by name stays blocked",
    applies: (offer) => offer.allowDomains && offer.blockDomains && hasItem(offer),
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      await fixture.plugin.sync([
        filter(offer, "a", { allowDomains: ["a.example", "b.example"] }),
        filter(offer, "b", { blockItems: [], blockDomains: ["b.example"] }),
      ]);
      const effective = await fixture.effective({ mac: MAC });
      assert.deepEqual(effective.blockItems, [offer.items[0].id]);
      assert.deepEqual(effective.allowDomains, ["a.example"]);
      assert.deepEqual(effective.blockDomains, ["b.example"]);
    },
  },
  {
    name: "a filter left out of the next sync loses its effect, and the others keep theirs",
    applies: (offer) => offer.blockDomains,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const first = filter(offer, "a", { blockDomains: ["one.example"] });
      await fixture.plugin.sync([first, filter(offer, "b", { blockDomains: ["two.example"] })]);
      await fixture.plugin.sync([first]);
      assert.deepEqual((await fixture.effective({ mac: MAC })).blockDomains, ["one.example"]);
    },
  },
  {
    name: "syncing an empty set removes everything the plugin made",
    applies: hasItem,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      await fixture.plugin.sync([filter(offer, "a")]);
      await fixture.plugin.sync([]);
      assert.deepEqual(await fixture.effective({ mac: MAC }), {
        blockItems: [],
        blockDomains: [],
        allowDomains: [],
        safeSearch: false,
        youtubeRestricted: false,
      });
    },
  },
  {
    name: "an object someone else made is never changed or removed",
    applies: always,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const foreign = await fixture.addForeign();
      await fixture.plugin.sync([filter(offer, "a")]);
      await fixture.plugin.sync([]);
      assert.equal(await foreign.stillThere(), true);
    },
  },
  {
    name: "an object deleted outside FamilyFi is made again by the next sync",
    applies: hasItem,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const set = [filter(offer, "a")];
      await fixture.plugin.sync(set);
      await fixture.deleteOutside("a");
      await fixture.plugin.sync(set);
      assert.deepEqual((await fixture.effective({ mac: MAC })).blockItems, [offer.items[0].id]);
    },
  },
  {
    name: "a failed write is reported on its filter, the others apply, and the next sync finishes",
    applies: (offer) => offer.blockDomains,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const set = [
        filter(offer, "a", { blockDomains: ["one.example"] }),
        filter(offer, "b", { blockDomains: ["two.example"] }),
      ];
      fixture.failNextWrite();
      const outcomes = await fixture.plugin.sync(set);
      assert.notEqual(outcomes[0].error, null);
      assert.equal(outcomes[1].error, null);
      assert.ok((await fixture.effective({ mac: MAC })).blockDomains.includes("two.example"));
      const again = await fixture.plugin.sync(set);
      assert.deepEqual(again.map((outcome) => outcome.error), [null, null]);
      assert.deepEqual((await fixture.effective({ mac: MAC })).blockDomains, ["one.example", "two.example"]);
    },
  },
  {
    name: "a filter the plugin refuses is reported and is not applied",
    applies: (offer) => offer.blockDomains,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const problem: FilterProblem = { field: "blockDomains", message: "This filter is refused." };
      fixture.refuse("a", problem);
      const outcomes = await fixture.plugin.sync([
        filter(offer, "a", { blockDomains: ["one.example"] }),
        filter(offer, "b", { blockDomains: ["two.example"] }),
      ]);
      assert.equal(outcomes[0].error, problem.message);
      assert.equal(outcomes[1].error, null);
      assert.deepEqual((await fixture.effective({ mac: MAC })).blockDomains, ["two.example"]);
    },
  },
  {
    name: "a filter the offer doesn't cover is reported and is not applied",
    applies: always,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const writes = fixture.writes();
      const [outcome] = await fixture.plugin.sync([filter(offer, "a", { blockItems: ["no-such-item"] })]);
      assert.notEqual(outcome.error, null);
      assert.equal(fixture.writes(), writes);
    },
  },
  {
    name: "Safe Search and the YouTube restriction reach the device's effective state",
    applies: (offer) => offer.safeSearch !== null && offer.youtubeRestricted,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      await fixture.plugin.sync([filter(offer, "a", { safeSearch: true, youtubeRestricted: true })]);
      const effective = await fixture.effective({ mac: MAC });
      assert.equal(effective.safeSearch, true);
      assert.equal(effective.youtubeRestricted, true);
    },
  },
  {
    name: "with no device or network targets, a filter covers every device",
    applies: (offer) => !offer.targets.devices && !offer.targets.networks && hasItem(offer),
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      await fixture.plugin.sync([filter(offer, "a", { devices: [] })]);
      assert.deepEqual((await fixture.effective({ mac: OTHER_MAC })).blockItems, [offer.items[0].id]);
    },
  },
  {
    name: "plan writes nothing, and lists what sync then does",
    applies: always,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const set = [filter(offer, "a")];
      const writes = fixture.writes();
      const planned = await fixture.plugin.plan(set);
      assert.equal(planned.length, 1);
      assert.equal(planned[0].change, "new");
      assert.ok(planned[0].kind.length > 0);
      assert.equal(planned[0].ruleId, "a");
      assert.equal(fixture.writes(), writes);
      await fixture.plugin.sync(set);
      assert.deepEqual(await fixture.plugin.plan(set), []);
      const removing = await fixture.plugin.plan([]);
      assert.equal(removing.length, 1);
      assert.equal(removing[0].change, "removed");
    },
  },
  {
    name: "two filters for one rule each cover their own devices",
    applies: (offer) => offer.targets.devices && offer.blockDomains,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const outcomes = await fixture.plugin.sync([
        filter(offer, "a", { ruleId: "rule", devices: [MAC], blockDomains: ["one.example"] }),
        filter(offer, "b", { ruleId: "rule", devices: [OTHER_MAC], blockDomains: ["two.example"] }),
      ]);
      assert.deepEqual(outcomes.map((outcome) => outcome.ruleId), ["rule", "rule"]);
      assert.deepEqual((await fixture.effective({ mac: MAC })).blockDomains, ["one.example"]);
      assert.deepEqual((await fixture.effective({ mac: OTHER_MAC })).blockDomains, ["two.example"]);
    },
  },
];
