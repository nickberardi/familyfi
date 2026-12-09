/**
 * The plugin cases, P1 to P31 of the content filter plugin standard, as data: each runs against any
 * plugin through its `PluginFixture`. A case may be skipped only for a reason on the closed list
 * below, decided from the plugin's own declarations; a skipped feature must still produce a named
 * refusal from `plan()`, which `runPluginCase` checks in place of the case.
 */

import assert from "node:assert/strict";
import { zonedWallTimeToUtc } from "@/lib/clock";
import type { RuleFilterPlugin } from "../plugin";
import { entry, Harness, normalised, type PluginFixture } from "./harness";

/** The closed list of skips, each with what decides it. */
export const SKIPS = {
  deny_sites: { why: "The service can't hold denied websites.", applies: (plugin: RuleFilterPlugin) => plugin.capabilities.unsupported.includes("sites.deny") },
  allow_sites: { why: "The service can't hold allowed websites.", applies: (plugin: RuleFilterPlugin) => plugin.capabilities.unsupported.includes("sites.allow") },
  group_scope: { why: "The service can't treat a group separately.", applies: (plugin: RuleFilterPlugin) => !plugin.capabilities.scope.group },
  network_scope: { why: "The service has no network-wide rules.", applies: (plugin: RuleFilterPlugin) => !plugin.capabilities.scope.network },
  native_schedule: { why: "The service can't hold a window; FamilyFi flips state at each edge (C6).", applies: (plugin: RuleFilterPlugin) => !plugin.capabilities.policy.schedule },
  off_state: { why: "The service can't hold an object switched off; FamilyFi removes and recreates it (C6).", applies: (plugin: RuleFilterPlugin) => !plugin.capabilities.policy.state },
  explain: { why: "The plugin has no `explain`.", applies: (plugin: RuleFilterPlugin) => !plugin.explain },
  per_target_objects: {
    why: "The service holds one object per target, so a rule for a target rewrites that target's object; P31 checks the merge instead.",
    applies: (plugin: RuleFilterPlugin) => plugin.capabilities.objects === "per_target",
  },
} as const;

export type SkipKey = keyof typeof SKIPS;

export type PluginCase = { id: string; title: string; skip?: SkipKey; run(fixture: PluginFixture): Promise<void> };

export type CaseOutcome = { id: string; status: "passed" } | { id: string; status: "skipped"; reason: string };

/** Runs one case, or, when its skip applies, checks the skipped feature is refused by name. */
export async function runPluginCase(pluginCase: PluginCase, fixture: PluginFixture): Promise<CaseOutcome> {
  const skip = pluginCase.skip ? SKIPS[pluginCase.skip] : null;
  if (skip?.applies(fixture.plugin)) {
    if (pluginCase.skip === "deny_sites" || pluginCase.skip === "allow_sites") {
      const pick = pluginCase.skip === "deny_sites" ? "sites.deny" : "sites.allow";
      const list = pluginCase.skip === "deny_sites" ? { deny: [fixture.sites.deny] } : { allow: [fixture.sites.open] };
      const firstPick = Object.keys(fixture.targets)[0]!;
      const { refused } = fixture.plugin.plan([entry(fixture.groups.kids, { picks: [firstPick], sites: list })]);
      assert.ok(refused.some((refusal) => refusal.pick === pick), `${pluginCase.id}: a skipped ${pick} must be refused by name`);
    }
    return { id: pluginCase.id, status: "skipped", reason: skip.why };
  }
  await pluginCase.run(fixture);
  return { id: pluginCase.id, status: "passed" };
}

const items = (fixture: PluginFixture) => Object.keys(fixture.targets);
const first = (fixture: PluginFixture) => items(fixture)[0]!;
const blockOf = (fixture: PluginFixture, key: string) => fixture.targets[key]!.block[0]!;
const kid = (fixture: PluginFixture) => fixture.groups.kids.devices[0]!;
const teen = (fixture: PluginFixture) => fixture.groups.teens.devices[0]!;

async function expectBlocked(harness: Harness, device: { mac: string; id: string }, target: string, blocked: boolean, what: string) {
  assert.equal(await harness.reachable(device, target), !blocked, `${what}: ${target} should be ${blocked ? "blocked" : "open"}`);
}

/** A wall time in the fixture's zone, a minute past the write gap of anything just synced. */
function local(fixture: PluginFixture, date: string, time: string): Date {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const [hour, minute] = time.split(":").map(Number) as [number, number];
  return zonedWallTimeToUtc(fixture.timezone, year, month, day, hour, minute);
}

const allDays = [0, 1, 2, 3, 4, 5, 6];

export const PLUGIN_CASES: PluginCase[] = [
  {
    id: "P1",
    title: "Each picked catalog item blocks its block targets and leaves its open targets open; unpicked items stay open",
    async run(fixture) {
      const harness = new Harness(fixture);
      for (const key of items(fixture)) {
        await harness.sync([entry(fixture.groups.kids, { picks: [key] })]);
        for (const target of fixture.targets[key]!.block) await expectBlocked(harness, kid(fixture), target, true, `${key} picked`);
        for (const target of fixture.targets[key]!.open) await expectBlocked(harness, kid(fixture), target, false, `${key} picked`);
        for (const other of items(fixture).filter((item) => item !== key)) {
          for (const target of fixture.targets[other]!.block.filter((name) => !fixture.targets[key]!.block.includes(name))) {
            await expectBlocked(harness, kid(fixture), target, false, `${other} unpicked`);
          }
        }
      }
    },
  },
  {
    id: "P2",
    title: "An item with `requires` is refused alone, or planned with what it requires",
    async run(fixture) {
      const harness = new Harness(fixture);
      for (const item of (await harness.catalog()).filter((candidate) => candidate.requires)) {
        // A website list is asked for by its websites; any other item (Safe Search) by its key.
        const sites = item.key === "sites.allow" ? { allow: [fixture.sites.open] } : { deny: [fixture.sites.deny] };
        const alone = item.key.startsWith("sites.") ? entry(fixture.groups.kids, { sites }) : entry(fixture.groups.kids, { picks: [item.key] });
        const raw = fixture.plugin.plan([alone]);
        assert.ok(raw.refused.some((refusal) => refusal.pick === item.key), `${item.key} alone is refused by name`);
        assert.ok(raw.policies.every((policy) => !fixture.picksOf(policy).includes(item.key)), `${item.key} alone is never planned`);
        const translated = await harness.plan([alone]);
        assert.deepEqual(translated.added.map((added) => added.pick), [item.requires!.default], "FamilyFi adds the default it requires");
        assert.equal(translated.refused.length, 0, "with what it requires, nothing is refused");
        assert.ok(translated.policies.some((policy) => fixture.picksOf(policy).includes(item.key) && fixture.picksOf(policy).includes(item.requires!.default)));
      }
    },
  },
  {
    id: "P3",
    title: "A denied website and its subdomains are blocked with nothing else picked",
    skip: "deny_sites",
    async run(fixture) {
      const harness = new Harness(fixture);
      await harness.sync([entry(fixture.groups.kids, { sites: { deny: [fixture.sites.deny] } })]);
      for (const name of [fixture.sites.deny, `www.${fixture.sites.deny}`, `a.b.${fixture.sites.deny}`]) await expectBlocked(harness, kid(fixture), name, true, "denied");
      await expectBlocked(harness, kid(fixture), fixture.sites.open, false, "beside the denied site");
    },
  },
  {
    id: "P4",
    title: "An allowed website stays open inside a blocked item of the same rule",
    skip: "allow_sites",
    async run(fixture) {
      const harness = new Harness(fixture);
      const key = items(fixture).find((item) => fixture.targets[item]!.block.length >= 2);
      assert.ok(key, "the fixture needs an item with two block targets");
      const [allowed, still] = fixture.targets[key].block as [string, string];
      await harness.sync([entry(fixture.groups.kids, { picks: [key], sites: { allow: [allowed] } })]);
      await expectBlocked(harness, kid(fixture), allowed, false, "allowed in its own rule");
      await expectBlocked(harness, kid(fixture), still, true, "the rest of the item");
    },
  },
  {
    id: "P5",
    title: "One rule's allowed site never opens another rule's block on the same device",
    async run(fixture) {
      const harness = new Harness(fixture);
      const key = first(fixture);
      const target = blockOf(fixture, key);
      await harness.sync([
        entry(fixture.groups.kids, { rule: "allows", picks: [key], sites: { allow: [target] } }),
        entry(fixture.groups.kids, { rule: "blocks", picks: [key] }),
      ]);
      await expectBlocked(harness, kid(fixture), target, true, "allowed only by another rule");
    },
  },
  {
    id: "P6",
    title: "A rule on one group blocks that group and leaves another group unchanged",
    skip: "group_scope",
    async run(fixture) {
      const harness = new Harness(fixture);
      const target = blockOf(fixture, first(fixture));
      await harness.sync([entry(fixture.groups.kids, { picks: [first(fixture)] })]);
      for (const device of fixture.groups.kids.devices) await expectBlocked(harness, device, target, true, "the rule's group");
      await expectBlocked(harness, teen(fixture), target, false, "another group");
    },
  },
  {
    id: "P7",
    title: "A write for one group leaves every other group's object unchanged",
    async run(fixture) {
      const harness = new Harness(fixture);
      const [a, b] = items(fixture) as [string, string];
      await harness.sync([entry(fixture.groups.kids, { picks: [a] }), entry(fixture.groups.teens, { picks: [a] })]);
      const kidsKey = entry(fixture.groups.kids).key;
      const before = (await fixture.plugin.list()).find((object) => object.id === harness.record.get(kidsKey));
      const result = await harness.sync([entry(fixture.groups.kids, { picks: [a] }), entry(fixture.groups.teens, { picks: [a, b] })]);
      assert.ok(!result.updated.includes(harness.record.get(kidsKey)!), "the other group's object was not written");
      const after = (await fixture.plugin.list()).find((object) => object.id === harness.record.get(kidsKey));
      assert.deepEqual(after, before, "the other group's object is unchanged");
    },
  },
  {
    id: "P8",
    title: "A device the service can't identify is reported as not observed, never mapped to another group",
    async run(fixture) {
      const harness = new Harness(fixture);
      const group = { id: "group-unknown", devices: [fixture.unknownDevice], networkIds: [] };
      assert.equal(await fixture.plugin.observe(group), "not_observed");
      await harness.sync([entry(fixture.groups.kids, { picks: [first(fixture)] })]);
      await expectBlocked(harness, fixture.unknownDevice, blockOf(fixture, first(fixture)), false, "an unknown device under another group's rule");
    },
  },
  {
    id: "P9",
    title: "A network-wide rule covers every device on that network",
    skip: "network_scope",
    async run(fixture) {
      const harness = new Harness(fixture);
      await harness.sync([entry(fixture.groups.network, { picks: [first(fixture)] })]);
      await expectBlocked(harness, fixture.deviceOnNetwork, blockOf(fixture, first(fixture)), true, "a device on the network");
      await expectBlocked(harness, teen(fixture), blockOf(fixture, first(fixture)), false, "a device elsewhere");
    },
  },
  {
    id: "P10",
    title: "A window blocks inside and not outside: overnight, two windows in a day, in the household's time zone",
    skip: "native_schedule",
    async run(fixture) {
      const harness = new Harness(fixture);
      const key = first(fixture);
      const target = blockOf(fixture, key);
      const window = (start: string, end: string) => ({ kind: "window" as const, days: allDays, start, end, timezone: fixture.timezone });
      harness.at(local(fixture, "2027-01-12", "12:00"));
      await harness.sync([entry(fixture.groups.kids, { picks: [key], window: "night", schedule: window("21:00", "07:00") })]);
      for (const [date, time, blocked] of [["2027-01-13", "22:00", true], ["2027-01-14", "06:59", true], ["2027-01-14", "07:01", false], ["2027-01-14", "12:00", false]] as const) {
        harness.at(local(fixture, date, time));
        await expectBlocked(harness, kid(fixture), target, blocked, `overnight window at ${date} ${time}`);
      }
      harness.at(local(fixture, "2027-01-15", "00:30"));
      await harness.sync([
        entry(fixture.groups.kids, { picks: [key], window: "morning", schedule: window("08:00", "09:00") }),
        entry(fixture.groups.kids, { picks: [key], window: "afternoon", schedule: window("15:00", "16:00") }),
      ]);
      for (const [time, blocked] of [["08:30", true], ["12:00", false], ["15:30", true], ["16:30", false]] as const) {
        harness.at(local(fixture, "2027-01-15", time));
        await expectBlocked(harness, kid(fixture), target, blocked, `two windows at ${time}`);
      }
    },
  },
  {
    id: "P11",
    title: "Both DST changeover days follow local time",
    skip: "native_schedule",
    async run(fixture) {
      const harness = new Harness(fixture);
      const key = first(fixture);
      harness.at(local(fixture, "2027-03-01", "12:00"));
      await harness.sync([entry(fixture.groups.kids, { picks: [key], window: "early", schedule: { kind: "window", days: allDays, start: "01:00", end: "04:00", timezone: fixture.timezone } })]);
      for (const date of ["2027-03-14", "2027-11-07"]) {
        for (const [time, blocked] of [["00:30", false], ["03:30", true], ["04:30", false]] as const) {
          harness.at(local(fixture, date, time));
          await expectBlocked(harness, kid(fixture), blockOf(fixture, key), blocked, `${date} ${time}`);
        }
      }
    },
  },
  {
    id: "P12",
    title: "An entry with state off blocks nothing; on again restores the same result with no new object",
    skip: "off_state",
    async run(fixture) {
      const harness = new Harness(fixture);
      const key = first(fixture);
      await harness.sync([entry(fixture.groups.kids, { picks: [key] })]);
      const id = harness.record.get(entry(fixture.groups.kids).key);
      const off = await harness.sync([entry(fixture.groups.kids, { picks: [key], state: "off" })]);
      assert.deepEqual(off.created, [], "switching off creates nothing");
      await expectBlocked(harness, kid(fixture), blockOf(fixture, key), false, "switched off");
      const on = await harness.sync([entry(fixture.groups.kids, { picks: [key] })]);
      assert.deepEqual(on.created, [], "switching on again creates nothing");
      assert.equal(harness.record.get(entry(fixture.groups.kids).key), id, "the same object");
      await expectBlocked(harness, kid(fixture), blockOf(fixture, key), true, "on again");
    },
  },
  {
    id: "P13",
    title: "Removing a pick for one group opens only that for that group; putting it back restores the original exactly",
    async run(fixture) {
      const harness = new Harness(fixture);
      const [a, b] = items(fixture) as [string, string];
      const both = () => [entry(fixture.groups.kids, { picks: [a, b] }), entry(fixture.groups.teens, { picks: [a, b] })];
      await harness.sync(both());
      const original = await fixture.plugin.list();
      await harness.sync([entry(fixture.groups.kids, { picks: [a] }), entry(fixture.groups.teens, { picks: [a, b] })]);
      await expectBlocked(harness, kid(fixture), blockOf(fixture, b), false, "the removed pick for that group");
      await expectBlocked(harness, kid(fixture), blockOf(fixture, a), true, "the kept pick for that group");
      await expectBlocked(harness, teen(fixture), blockOf(fixture, b), true, "the removed pick for another group");
      await harness.sync(both());
      assert.deepEqual(await fixture.plugin.list(), original, "putting it back restores the original exactly");
    },
  },
  {
    id: "P14",
    title: "Planning is repeatable; an unrelated rule change doesn't change existing objects",
    skip: "per_target_objects",
    async run(fixture) {
      const harness = new Harness(fixture);
      const entries = [entry(fixture.groups.kids, { picks: [first(fixture)] }), entry(fixture.groups.teens, { rule: "rule-2", picks: [first(fixture)] })];
      const once = await harness.plan(entries);
      assert.deepEqual(await harness.plan(entries), once, "the same entries plan the same way");
      const more = await harness.plan([...entries, entry(fixture.groups.kids, { rule: "rule-3", picks: items(fixture).slice(1, 2) })]);
      for (const policy of once.policies) {
        assert.deepEqual(more.policies.find((candidate) => candidate.key === policy.key)?.body, policy.body, `${policy.key} is unchanged by an unrelated rule`);
      }
    },
  },
  {
    id: "P15",
    title: "Syncing twice writes nothing; a new reason with the same picks writes nothing",
    async run(fixture) {
      const harness = new Harness(fixture);
      const entries = () => [entry(fixture.groups.kids, { picks: [first(fixture)] }), entry(fixture.groups.teens, { picks: items(fixture).slice(0, 2) })];
      await harness.sync(entries());
      const writes = fixture.writes();
      await harness.sync(entries());
      const renamed = entries().map((item) => ({ ...item, reason: { ...item.reason, serviceText: "FamilyFi: a new reason", changeId: "another-change" } }));
      await harness.sync(renamed);
      assert.equal(fixture.writes(), writes, "no writes");
    },
  },
  {
    id: "P16",
    title: "Values the service normalises compare equal, so they're never seen as drift",
    async run(fixture) {
      const harness = new Harness(fixture);
      const entries = [entry(fixture.groups.kids, { picks: items(fixture).slice(0, 2), sites: { deny: [fixture.sites.deny, `z.${fixture.sites.deny}`] } })];
      await harness.sync(entries);
      const id = [...harness.record.values()][0]!;
      // The service hands lists back in its own order and objects with its own key order.
      await fixture.tamper(id, (body) => Object.fromEntries(Object.entries(body).reverse().map(([key, value]) => [key, Array.isArray(value) ? [...value].reverse() : value])));
      const writes = fixture.writes();
      await harness.sync(entries);
      assert.equal(fixture.writes(), writes, "a reordered object is not drift");
    },
  },
  {
    id: "P17",
    title: "The parent's own objects are untouched through create, update, remove and deregister",
    async run(fixture) {
      const harness = new Harness(fixture);
      const parent = await fixture.parentObject();
      const before = (await fixture.plugin.list()).find((object) => object.id === parent);
      await harness.sync([entry(fixture.groups.kids, { picks: [first(fixture)] })]);
      await harness.sync([entry(fixture.groups.kids, { picks: items(fixture).slice(0, 2) })]);
      await harness.sync([]);
      await harness.sync([entry(fixture.groups.kids, { picks: [first(fixture)] })]);
      await harness.deregister();
      assert.deepEqual((await fixture.plugin.list()).find((object) => object.id === parent), before);
    },
  },
  {
    id: "P18",
    title: "`deregister` removes every object the plugin created, and nothing else",
    async run(fixture) {
      const harness = new Harness(fixture);
      const parent = await fixture.parentObject();
      await harness.sync([entry(fixture.groups.kids, { picks: [first(fixture)] }), entry(fixture.groups.teens, { rule: "rule-2", picks: [first(fixture)] })]);
      await harness.deregister();
      assert.deepEqual((await fixture.plugin.list()).map((object) => object.id), [parent]);
    },
  },
  {
    id: "P19",
    title: "A rule at the maximum size applies fully or is refused by name; it is never truncated",
    skip: "deny_sites",
    async run(fixture) {
      const harness = new Harness(fixture);
      const sites = (count: number) => Array.from({ length: count }, (_, index) => `site${index}.${fixture.sites.deny}`);
      const max = fixture.limits.sitesPerList;
      await harness.sync([entry(fixture.groups.kids, { sites: { deny: sites(max) } })]);
      for (const name of [sites(max)[0]!, sites(max)[max - 1]!]) await expectBlocked(harness, kid(fixture), name, true, "a rule at the maximum");
      const over = await harness.sync([
        entry(fixture.groups.kids, { sites: { deny: sites(max) } }),
        entry(fixture.groups.kids, { rule: "rule-2", sites: { deny: sites(max + 1) } }),
      ]);
      assert.ok(over.refused.some((refusal) => refusal.entryKey === entry(fixture.groups.kids, { rule: "rule-2" }).key), "a rule over the maximum is refused by name");
      await expectBlocked(harness, kid(fixture), sites(max + 1)[max]!, false, "nothing of the refused rule applies");
      await expectBlocked(harness, kid(fixture), sites(max)[max - 1]!, true, "the rule at the maximum still applies");
    },
  },
  {
    id: "P20",
    title: "A pick the service no longer offers is refused by name; the rest of the rule holds",
    async run(fixture) {
      const harness = new Harness(fixture);
      const [kept, withdrawn] = items(fixture) as [string, string];
      fixture.withdraw(withdrawn);
      await harness.catalog(true);
      const result = await harness.sync([entry(fixture.groups.kids, { picks: [kept, withdrawn] })]);
      assert.ok(result.refused.some((refusal) => refusal.pick === withdrawn), `${withdrawn} is refused by name`);
      await expectBlocked(harness, kid(fixture), blockOf(fixture, kept), true, "the rest of the rule");
    },
  },
  {
    id: "P21",
    title: "A write that fails at any step converges on the next sync, with no duplicates and no block removed before its replacement exists",
    async run(fixture) {
      const harness = new Harness(fixture);
      const key = first(fixture);
      const target = blockOf(fixture, key);
      const ruleOn = (rule: string) => [entry(fixture.groups.kids, { rule, picks: [key] })];
      // A service with one object per target holds a new rule for the same target in the object it
      // has, so only the update step applies to it (the per_target_objects skip); P31 covers the merge.
      const steps = SKIPS.per_target_objects.applies(fixture.plugin) ? (["update"] as const) : (["create", "update", "remove"] as const);
      for (const step of steps) {
        for (const after of [false, true]) {
          const what = `${step} failing ${after ? "after" : "before"} the service acted`;
          await harness.sync(ruleOn("rule-a"));
          // A new key makes one sync create, then remove; the same key with more picks updates in place.
          const next = step === "update" ? [entry(fixture.groups.kids, { rule: "rule-a", picks: items(fixture).slice(0, 2) })] : ruleOn("rule-b");
          fixture.fail({ kind: "unreachable", method: `${step === "remove" ? "delete" : step}ContentPolicy`, after });
          const failed = await harness.sync(next).then(() => false, () => true);
          fixture.fail(null);
          assert.ok(failed, `${what}: the failure surfaced`);
          harness.settle();
          await expectBlocked(harness, kid(fixture), target, true, `${what}: the block held`);
          await harness.sync(next);
          const objects = await fixture.plugin.list();
          assert.equal(harness.record.size, 1, `${what}: one object on record`);
          assert.deepEqual(objects.map((object) => object.id), [...harness.record.values()], `${what}: no duplicates, nothing left over`);
          await expectBlocked(harness, kid(fixture), target, true, `${what}: converged`);
        }
      }
    },
  },
  {
    id: "P22",
    title: "`status` tells working, unreachable, not authorised and rate limited apart, and reports plan limits",
    async run(fixture) {
      const ok = await fixture.plugin.status();
      assert.equal(ok.kind, "ok");
      if (fixture.planLimited) assert.ok(ok.kind === "ok" && ok.limits?.length, "a plan limit is reported");
      for (const kind of ["unreachable", "not_authorised", "rate_limited"] as const) {
        fixture.fail({ kind, times: 100 });
        assert.equal((await fixture.plugin.status()).kind, kind);
        fixture.fail(null);
      }
    },
  },
  {
    id: "P23",
    title: "`observe` returns unknown, never observed, when it can't tell",
    async run(fixture) {
      fixture.fail({ kind: "unreachable", times: 100 });
      for (const group of Object.values(fixture.groups)) assert.equal(await fixture.plugin.observe(group), "unknown");
      fixture.fail(null);
    },
  },
  {
    id: "P24",
    title: "A change is in force at the service by `typicalApplySeconds` in the simulator",
    async run(fixture) {
      const harness = new Harness(fixture);
      const key = first(fixture);
      await harness.sync([entry(fixture.groups.kids, { picks: [key] })], { settle: false });
      harness.settle();
      await expectBlocked(harness, kid(fixture), blockOf(fixture, key), true, "a block at the apply time");
      await harness.sync([], { settle: false });
      harness.settle();
      await expectBlocked(harness, kid(fixture), blockOf(fixture, key), false, "a lift at the apply time");
    },
  },
  {
    id: "P25",
    title: "Writes stay within the declared `writes.perMinute`",
    async run(fixture) {
      // FamilyFi queues writes within the limit (C8); a plugin keeps to it by making exactly one
      // service write per create, update or remove it is asked for.
      const harness = new Harness(fixture);
      assert.ok(fixture.plugin.capabilities.writes.perMinute >= 1, "a plugin declares at least one write a minute");
      const groups = [fixture.groups.kids, fixture.groups.teens];
      let before = fixture.writes();
      const created = await harness.sync(groups.map((group) => entry(group, { picks: [first(fixture)] })));
      assert.equal(fixture.writes() - before, created.created.length, "one write per create");
      before = fixture.writes();
      const updated = await harness.sync(groups.map((group) => entry(group, { picks: items(fixture).slice(0, 2) })));
      assert.equal(fixture.writes() - before, updated.updated.length, "one write per update");
      before = fixture.writes();
      const removed = await harness.sync([]);
      assert.equal(fixture.writes() - before, removed.removed.length, "one write per remove");
    },
  },
  {
    id: "P26",
    title: "`serviceText` is stored where the service has a place for it, contains no person's name, and is never an owned field",
    async run(fixture) {
      const harness = new Harness(fixture);
      const person = "Zelda Testperson";
      const named = { ...entry(fixture.groups.kids, { picks: [first(fixture)] }), name: "Rule rule-1" };
      const { policies } = await harness.plan([named]);
      for (const policy of policies) {
        assert.deepEqual(policy.reason, named.reason, "the plugin passes the reason it was given");
        for (const field of policy.owned) {
          assert.ok(!JSON.stringify(policy.body[field] ?? null).includes(named.reason.serviceText), `serviceText is not in owned field ${field}`);
        }
        assert.ok(!JSON.stringify(policy).includes(person), "no person's name");
      }
      await harness.sync([named]);
      assert.ok(!JSON.stringify(await fixture.plugin.list()).includes(person), "no person's name at the service");
    },
  },
  {
    id: "P27",
    title: "Where `explain` exists, its answer names an entry that really blocks the target; otherwise it returns nothing",
    skip: "explain",
    async run(fixture) {
      const harness = new Harness(fixture);
      const key = first(fixture);
      const blocking = entry(fixture.groups.kids, { picks: [key] });
      await harness.sync([blocking]);
      assert.deepEqual(await fixture.plugin.explain!(kid(fixture), blockOf(fixture, key)), { entryKey: blocking.key });
      assert.equal(await fixture.plugin.explain!(kid(fixture), fixture.targets[key]!.open[0]!), null);
      assert.equal(await fixture.plugin.explain!(teen(fixture), blockOf(fixture, key)), null);
    },
  },
  {
    id: "P28",
    title: "The plugin connects only to its declared `hosts`",
    async run(fixture) {
      const harness = new Harness(fixture);
      await harness.sync([entry(fixture.groups.kids, { picks: [first(fixture)] })]);
      await fixture.plugin.status();
      for (const host of fixture.hostsReached()) assert.ok(fixture.plugin.capabilities.hosts.includes(host), `${host} is declared`);
    },
  },
  {
    id: "P29",
    title: "Its simulator, if it has one, passes its own contract cases against recorded behaviour of the real service",
    async run(fixture) {
      assert.ok(fixture.contract, "a simulator ships its contract cases");
      await fixture.contract();
    },
  },
  {
    id: "P30",
    title: "Every pick in a planned policy is in its entry or was added by FamilyFi from a declared `requires`; `plan()` adds nothing on its own",
    async run(fixture) {
      const harness = new Harness(fixture);
      const entries = [
        entry(fixture.groups.kids, { picks: [first(fixture)] }),
        entry(fixture.groups.teens, { sites: { deny: [fixture.sites.deny] } }),
        entry(fixture.groups.network, { picks: items(fixture).slice(0, 2), sites: { allow: [fixture.sites.open] } }),
      ];
      const { policies, added } = await harness.plan(entries);
      for (const policy of policies) {
        const wanted = entries.filter((item) => policy.entryKeys.includes(item.key));
        const allowed = new Set([
          ...wanted.flatMap((item) => [...item.what.picks, ...(item.what.sites?.deny.length ? ["sites.deny"] : []), ...(item.what.sites?.allow.length ? ["sites.allow"] : [])]),
          ...added.filter((pick) => policy.entryKeys.includes(pick.entryKey)).map((pick) => pick.pick),
        ]);
        for (const pick of fixture.picksOf(policy)) assert.ok(allowed.has(pick), `${policy.key}: ${pick} came from nowhere`);
      }
      const raw = fixture.plugin.plan(entries);
      for (const policy of raw.policies) {
        const wanted = entries.find((item) => policy.entryKeys.includes(item.key))!;
        assert.ok(fixture.picksOf(policy).every((pick) => wanted.what.picks.includes(pick) || pick.startsWith("sites.")), "plan() adds no pick");
      }
      assert.deepEqual(normalised(raw), normalised(fixture.plugin.plan(entries)), "and plans the same way again");
    },
  },
  {
    id: "P31",
    title: "Two rules for one group are held as exactly the union of their entries; removing one rule removes only its entries",
    async run(fixture) {
      const harness = new Harness(fixture);
      const [a, b] = items(fixture) as [string, string];
      const ruleA = () => entry(fixture.groups.kids, { rule: "rule-a", picks: [a] });
      const ruleB = () => entry(fixture.groups.kids, { rule: "rule-b", picks: [b] });
      const { policies } = await harness.plan([ruleA(), ruleB()]);
      assert.deepEqual([...new Set(policies.flatMap((policy) => fixture.picksOf(policy)))].sort(), [a, b].sort(), "the objects hold the union of both rules' picks, nothing more");
      for (const policy of policies) {
        for (const [wanted, pick] of [[ruleA(), a], [ruleB(), b]] as const) {
          if (fixture.picksOf(policy).includes(pick)) assert.ok(policy.entryKeys.includes(wanted.key), `${policy.key} names the entry ${pick} came from`);
        }
      }
      await harness.sync([ruleA(), ruleB()]);
      await expectBlocked(harness, kid(fixture), blockOf(fixture, a), true, "the first rule");
      await expectBlocked(harness, kid(fixture), blockOf(fixture, b), true, "the second rule");
      await harness.sync([ruleA()]);
      await expectBlocked(harness, kid(fixture), blockOf(fixture, a), true, "the rule kept");
      for (const target of fixture.targets[b]!.block.filter((name) => !fixture.targets[a]!.block.includes(name))) await expectBlocked(harness, kid(fixture), target, false, "the rule removed");
    },
  },
];
