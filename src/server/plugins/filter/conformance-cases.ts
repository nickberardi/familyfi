/**
 * The behaviour FamilyFi relies on from every content filtering plugin, as cases that run against
 * any plugin through a fixture. `tests/unit/content-filter-unifi.test.ts` runs them against
 * the UniFi and CyberSecure plugins. A case that needs something the plugin doesn't offer says so in
 * `applies`, and is skipped for that plugin. A case picks its items from the offer by type, never by
 * id, so it runs against any plugin.
 */

import assert from "node:assert/strict";
import { ENGLISH } from "@/i18n/english";
import { messageText } from "@/i18n/message";
import type {
  FilterItem,
  FilterPlugin,
  FilterPluginOffer,
  FilterValue,
  Rule,
  RulePolicyProblem,
  RuleSchedule,
} from "./plugin";

/** A plugin, and the levers a case needs to make things happen around it. */
export type ConformanceFixture = {
  plugin: FilterPlugin;
  writes(): number;
  addForeign(): Promise<{ stillThere(): Promise<boolean> }>;
  deleteOutside(key: string): Promise<void>;
  failNextWrite(): void;
  /** Makes the plugin's check refuse the rule with this key from now on. */
  refuse(key: string, problem: RulePolicyProblem): void;
  /** What a device ends up with: each item that is on, and each list that isn't empty, sorted. */
  effective(device: { mac: string; networkId?: string }): Promise<Record<string, FilterValue>>;
};

export type ConformanceCase = {
  name: string;
  /** Whether the case applies to a plugin with this offer. */
  applies(offer: FilterPluginOffer): boolean;
  run(fixture: ConformanceFixture): Promise<void>;
};

const MAC = "02:00:00:00:00:01";
const OTHER_MAC = "02:00:00:00:00:02";
const ALL_MODES: Exclude<RuleSchedule["mode"], "always">[] = ["daily", "weekly", "once", "custom"];

const ofType = (offer: FilterPluginOffer, type: FilterItem["type"]) => offer.items.filter((item) => item.type === type);
/** The offer's items that are on or off, in order. */
const toggles = (offer: FilterPluginOffer) => offer.items.filter((item) => item.type !== "enter");

/** A rule for the offer with these values, covering these devices. */
function rule(
  offer: FilterPluginOffer,
  key: string,
  values: Record<string, FilterValue>,
  macs: string[] | (() => string[]) = [MAC],
  overrides: Partial<Rule> = {},
): Rule {
  const items = new Map(offer.items.map((item) => [item.id, item]));
  return {
    key,
    ruleId: key,
    name: key,
    enabled: true,
    impact: { mode: "groups", groupIds: ["group-1"] },
    schedule: [{ mode: "always" }],
    values: Object.fromEntries(
      Object.entries(values).map(([id, value]) => [
        id,
        { ...(items.get(id) ?? { id, name: id, section: "more", type: "switch", defaultValue: false, pluginValue: null }), value },
      ]),
    ),
    devicesImpacted: async () => (typeof macs === "function" ? macs() : macs),
    ...overrides,
  };
}

const always = () => true;
const hasToggle = (offer: FilterPluginOffer) => toggles(offer).length > 0;
const hasTwoToggles = (offer: FilterPluginOffer) => toggles(offer).length > 1;
/** A valid rule with the offer's first on-or-off item on. */
const basic = (offer: FilterPluginOffer, key: string, overrides: Partial<Rule> = {}) =>
  rule(offer, key, { [toggles(offer)[0].id]: true }, [MAC], overrides);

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
    applies: hasToggle,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      await fixture.plugin.sync([basic(offer, "a")]);
      assert.deepEqual(await fixture.effective({ mac: MAC }), { [toggles(offer)[0].id]: true });
      assert.deepEqual(await fixture.effective({ mac: OTHER_MAC }), {});
    },
  },
  {
    name: "syncing the same set again writes nothing",
    applies: hasToggle,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const set = [basic(offer, "a")];
      await fixture.plugin.sync(set);
      const writes = fixture.writes();
      await fixture.plugin.sync(set);
      assert.equal(fixture.writes(), writes);
    },
  },
  {
    name: "a changed filter's effect follows it",
    applies: hasTwoToggles,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const [one, two] = toggles(offer);
      await fixture.plugin.sync([rule(offer, "a", { [one.id]: true })]);
      await fixture.plugin.sync([rule(offer, "a", { [one.id]: true, [two.id]: true })]);
      assert.deepEqual(await fixture.effective({ mac: MAC }), { [one.id]: true, [two.id]: true });
    },
  },
  {
    name: "a filter switched off has no effect, and switching it on brings the effect back",
    applies: hasToggle,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      await fixture.plugin.sync([basic(offer, "a", { enabled: false })]);
      assert.deepEqual(await fixture.effective({ mac: MAC }), {});
      await fixture.plugin.sync([basic(offer, "a")]);
      assert.deepEqual(await fixture.effective({ mac: MAC }), { [toggles(offer)[0].id]: true });
    },
  },
  {
    name: "two filters on one device add up",
    applies: hasTwoToggles,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const [one, two] = toggles(offer);
      const list = ofType(offer, "enter")[0];
      const outcomes = await fixture.plugin.sync([
        rule(offer, "a", { [one.id]: true, ...(list ? { [list.id]: ["one.example"] } : {}) }),
        rule(offer, "b", { [one.id]: true, [two.id]: true, ...(list ? { [list.id]: ["two.example"] } : {}) }),
      ]);
      assert.deepEqual(outcomes.map((outcome) => outcome.error), [null, null]);
      const effective = await fixture.effective({ mac: MAC });
      assert.equal(effective[one.id], true);
      assert.equal(effective[two.id], true);
      if (list) assert.deepEqual(effective[list.id], ["one.example", "two.example"]);
    },
  },
  {
    name: "a filter left out of the next sync loses its effect, and the others keep theirs",
    applies: hasTwoToggles,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const [one, two] = toggles(offer);
      const first = rule(offer, "a", { [one.id]: true });
      await fixture.plugin.sync([first, rule(offer, "b", { [one.id]: true, [two.id]: true })]);
      await fixture.plugin.sync([first]);
      assert.deepEqual(await fixture.effective({ mac: MAC }), { [one.id]: true });
    },
  },
  {
    name: "syncing an empty set removes everything the plugin made",
    applies: hasToggle,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      await fixture.plugin.sync([basic(offer, "a")]);
      await fixture.plugin.sync([]);
      assert.deepEqual(await fixture.effective({ mac: MAC }), {});
    },
  },
  {
    name: "an object someone else made is never changed or removed",
    applies: hasToggle,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const foreign = await fixture.addForeign();
      await fixture.plugin.sync([basic(offer, "a")]);
      await fixture.plugin.sync([]);
      assert.equal(await foreign.stillThere(), true);
    },
  },
  {
    name: "an object deleted outside FamilyFi is made again by the next sync",
    applies: hasToggle,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const set = [basic(offer, "a")];
      await fixture.plugin.sync(set);
      await fixture.deleteOutside("a");
      await fixture.plugin.sync(set);
      assert.deepEqual(await fixture.effective({ mac: MAC }), { [toggles(offer)[0].id]: true });
    },
  },
  {
    name: "a failed write is reported on its filter, the others apply, and the next sync finishes",
    applies: hasToggle,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const set = [basic(offer, "a"), rule(offer, "b", { [toggles(offer)[0].id]: true }, [OTHER_MAC])];
      fixture.failNextWrite();
      const outcomes = await fixture.plugin.sync(set);
      assert.notEqual(outcomes[0].error, null);
      assert.equal(outcomes[1].error, null);
      assert.deepEqual(await fixture.effective({ mac: MAC }), {});
      assert.deepEqual(await fixture.effective({ mac: OTHER_MAC }), { [toggles(offer)[0].id]: true });
      const again = await fixture.plugin.sync(set);
      assert.deepEqual(again.map((outcome) => outcome.error), [null, null]);
      assert.deepEqual(await fixture.effective({ mac: MAC }), { [toggles(offer)[0].id]: true });
    },
  },
  {
    name: "a filter the plugin refuses is reported and is not applied",
    applies: hasToggle,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const problem: RulePolicyProblem = { field: toggles(offer)[0].id, message: "This filter is refused." };
      fixture.refuse("a", problem);
      const outcomes = await fixture.plugin.sync([
        basic(offer, "a"),
        rule(offer, "b", { [toggles(offer)[0].id]: true }, [OTHER_MAC]),
      ]);
      assert.equal(outcomes[0].error, problem.message);
      assert.equal(outcomes[1].error, null);
      assert.deepEqual(await fixture.effective({ mac: MAC }), {});
      assert.deepEqual(await fixture.effective({ mac: OTHER_MAC }), { [toggles(offer)[0].id]: true });
    },
  },
  {
    name: "a filter the offer doesn't cover is reported and is not applied",
    applies: always,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const writes = fixture.writes();
      const [outcome] = await fixture.plugin.sync([rule(offer, "a", { "no-such-item": true })]);
      assert.notEqual(outcome.error, null);
      assert.equal(fixture.writes(), writes);
    },
  },
  {
    name: "a schedule mode the offer doesn't list is reported and is not applied",
    applies: (offer) => hasToggle(offer) && ALL_MODES.some((mode) => !offer.schedules.includes(mode)),
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const writes = fixture.writes();
      const schedules: RuleSchedule[] = [
        { mode: "daily", time: null },
        { mode: "weekly", days: [1], time: null },
        { mode: "once", date: "2030-01-01", time: null },
        { mode: "custom", from: "2030-01-01", until: "2030-01-31", days: [], time: null },
      ];
      const missing = schedules.find((entry) => !offer.schedules.some((mode) => mode === entry.mode))!;
      const [outcome] = await fixture.plugin.sync([basic(offer, "a", { schedule: [missing] })]);
      assert.notEqual(outcome.error, null);
      assert.equal(fixture.writes(), writes);
    },
  },
  {
    name: "a switch, a pick and an entered list each reach the device's effective state",
    applies: (offer) => offer.items.length > 0,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const values: Record<string, FilterValue> = {};
      const aSwitch = ofType(offer, "switch")[0];
      const aPick = ofType(offer, "pick")[0];
      const aList = ofType(offer, "enter")[0];
      if (aSwitch) values[aSwitch.id] = true;
      if (aPick) values[aPick.id] = true;
      if (aList) values[aList.id] = ["one.example"];
      const [outcome] = await fixture.plugin.sync([rule(offer, "a", values)]);
      assert.equal(outcome.error, null);
      assert.deepEqual(await fixture.effective({ mac: MAC }), values);
    },
  },
  {
    name: "a rule whose groups gain a device covers it after the next sync",
    applies: hasToggle,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const macs = [MAC];
      const set = [rule(offer, "a", { [toggles(offer)[0].id]: true }, () => macs)];
      await fixture.plugin.sync(set);
      assert.deepEqual(await fixture.effective({ mac: OTHER_MAC }), {});
      macs.push(OTHER_MAC);
      await fixture.plugin.sync(set);
      assert.deepEqual(await fixture.effective({ mac: OTHER_MAC }), { [toggles(offer)[0].id]: true });
    },
  },
  {
    name: "plan writes nothing, and lists what sync then does",
    applies: hasToggle,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const set = [basic(offer, "a")];
      const writes = fixture.writes();
      const planned = await fixture.plugin.plan(set);
      assert.equal(planned.length, 1);
      assert.equal(planned[0].change, "new");
      assert.ok(messageText(planned[0].kind, ENGLISH).length > 0);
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
    applies: hasTwoToggles,
    async run(fixture) {
      const offer = await fixture.plugin.offer();
      const [one, two] = toggles(offer);
      const outcomes = await fixture.plugin.sync([
        rule(offer, "a", { [one.id]: true }, [MAC], { ruleId: "rule" }),
        rule(offer, "b", { [one.id]: true, [two.id]: true }, [OTHER_MAC], { ruleId: "rule" }),
      ]);
      assert.deepEqual(outcomes.map((outcome) => outcome.ruleId), ["rule", "rule"]);
      assert.deepEqual(await fixture.effective({ mac: MAC }), { [one.id]: true });
      assert.deepEqual(await fixture.effective({ mac: OTHER_MAC }), { [one.id]: true, [two.id]: true });
    },
  },
];
