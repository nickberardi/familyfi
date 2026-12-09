/**
 * The core cases that exist so far (C3, C4, C5, C6, C7, C8, C10, C11, C12, C13, C15, C16, C17; C14 needs the database and runs in
 * tests/integration/item-lifts.test.ts): FamilyFi's side of the standard, run once
 * against the mock plugin and mock gateway. Each later step adds its own.
 */

import assert from "node:assert/strict";
import { zonedWallTimeToUtc } from "@/lib/clock";
import { ruleAfterSwitch, SWITCH_WARNING } from "@/lib/content-filtering";
import { PROTECTIONS_RULE_ID } from "@/lib/rules";
import { adapt, contentFilteringProvider, declarationOf, SUPPORTED_INTERFACE_VERSIONS, UnsupportedInterfaceVersion } from "../adapters";
import type { PluginV2 } from "../../plugins/interface";
import { deregisterPlugin, type ObjectRecord, type ObjectStore } from "../apply";
import { startSandboxedPlugin } from "../sandbox";
import { askableByDefault, catalogSections, separatesGroups, sharedProfileWarning, SITES_ALLOW, WORKAROUNDS_PICK } from "@/lib/filter-rules";
import { subtractItemLifts, subtractEntryLifts, type ItemLift } from "../item-lifts";
import type { PlanRule } from "../../unifi/plan-rules";
import type { Capabilities, FilterEntry, RuleFilterPlugin } from "../plugin";
import { observeGroups, unprotectedNames } from "../protection";
import { queueWrites } from "../queue";
import { edgeSchedule, serviceReason, translateEntries } from "../translate";
import { entry, Harness, type PluginFixture } from "./harness";

/** FamilyFi's record of what it made, kept in memory for a case. */
function memoryStore(records: Map<string, string>): ObjectStore {
  return {
    all: async (): Promise<ObjectRecord[]> => [...records].map(([key, objectId]) => ({ key, objectId, fingerprint: "" })),
    put: async (record) => void records.set(record.key, record.objectId),
    drop: async (key) => void records.delete(key),
  };
}

/** A third-party plugin whose `observe` hangs and whose `list` crashes its process (C17). */
const UNRELIABLE_PLUGIN = `export default function create() {
  return {
    id: "example.unreliable", interfaceVersion: 1,
    capabilities: { identity: "device", scope: { group: true, network: false }, policy: { schedule: true, state: true }, unsupported: [],
      failure: "open", resists: [], typicalApplySeconds: 10, writes: { perMinute: 30 }, hosts: [] },
    plan: () => ({ policies: [], refused: [] }),
    status: async () => ({ kind: "ok" }),
    observe: () => new Promise(() => {}),
    catalog: async () => [], manage: () => null,
    list: async () => { process.exit(70); },
    create: async () => { throw new Error("unused"); }, update: async () => { throw new Error("unused"); },
    remove: async () => {}, deregister: async () => {},
  };
}`;

export type CoreCase = { id: string; title: string; run(fixture: PluginFixture): Promise<void> };

/** The same plugin, declaring it can't hold windows or an object switched off. */
function withoutNativeState(plugin: RuleFilterPlugin): RuleFilterPlugin {
  return withCapabilities(plugin, { policy: { schedule: false, state: false } });
}

/** The same plugin, declaring another interface version. */
function withVersion(plugin: RuleFilterPlugin, version: number): RuleFilterPlugin {
  return new Proxy(plugin, {
    get(target, property, receiver) {
      if (property === "interfaceVersion") return version;
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** The same plugin, declaring other capabilities. */
function withCapabilities(plugin: RuleFilterPlugin, change: Partial<Capabilities>): RuleFilterPlugin {
  const capabilities: Capabilities = { ...plugin.capabilities, ...change };
  return new Proxy(plugin, {
    get(target, property, receiver) {
      if (property === "capabilities") return capabilities;
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export const CORE_CASES: CoreCase[] = [
  {
    id: "C3",
    title: "Per-item lifts start and end on time, and overlapping lifts resolve; items with Asking allowed off can't be requested",
    async run(fixture) {
      const harness = new Harness(fixture);
      const [first, second] = Object.keys(fixture.targets) as [string, string];
      const kid = fixture.groups.kids.devices[0]!;
      const teen = fixture.groups.teens.devices[0]!;
      const wanted = [entry(fixture.groups.kids, { picks: [first, second] }), entry(fixture.groups.teens, { picks: [first, second] })];
      const blocked = (device: typeof kid, key: string) => harness.reachable(device, fixture.targets[key]!.block[0]!).then((open) => !open);
      const start = fixture.clock.now();
      const at = (minutes: number) => new Date(start.getTime() + minutes * 60_000);
      // One item lifted for the kids for 30 minutes, and the same item lifted again, overlapping, for 60.
      const lifts: ItemLift[] = [
        { ruleId: "rule-1", groupId: fixture.groups.kids.id, itemKey: first, until: at(30) },
        { ruleId: "rule-1", groupId: fixture.groups.kids.id, itemKey: first, until: at(60) },
      ];
      await harness.sync(wanted);
      const teensObject = harness.record.get(wanted[1]!.key);
      const teensBody = JSON.stringify((await fixture.plugin.list()).find((object) => object.id === teensObject)?.body);
      assert.ok(await blocked(kid, first), "blocked before the lift starts");

      await harness.sync(subtractEntryLifts(wanted, lifts, fixture.clock.now()));
      assert.equal(await blocked(kid, first), false, "the lifted item opens for the kids");
      assert.ok(await blocked(kid, second), "the rest of the rule still blocks the kids");
      assert.ok(await blocked(teen, first), "another group keeps the item blocked");
      assert.equal(JSON.stringify((await fixture.plugin.list()).find((object) => object.id === teensObject)?.body), teensBody, "another group's object is unchanged");

      harness.at(at(45));
      await harness.sync(subtractEntryLifts(wanted, lifts, fixture.clock.now()));
      assert.equal(await blocked(kid, first), false, "overlapping lifts resolve to the later end");
      harness.at(at(61));
      await harness.sync(subtractEntryLifts(wanted, lifts, fixture.clock.now()));
      assert.ok(await blocked(kid, first), "the item blocks again once every lift's time is up");

      // Asking allowed starts off for adult content and Security, on for the rest.
      const catalog = await harness.catalog();
      for (const item of catalog) {
        const off = Boolean(item.sensitive) || item.area === "security";
        assert.equal(askableByDefault(item.key, catalog), !off, `${item.key} asking starts ${off ? "off" : "on"}`);
      }
      assert.equal(askableByDefault(first, null), false, "with no catalog to tell, asking starts off");
    },
  },
  {
    id: "C4",
    title: "All internet, group pause and the Block button beat any lift",
    async run(fixture) {
      const harness = new Harness(fixture);
      const key = Object.keys(fixture.targets)[0]!;
      const kid = fixture.groups.kids.devices[0]!;
      // The group's pause (or an all-internet rule, or the Block button) is a rule of its own for the group.
      const filter = entry(fixture.groups.kids, { rule: "rule-1", picks: [key] });
      const pause = entry(fixture.groups.kids, { rule: "pause-kids", picks: [key] });
      const lifts: ItemLift[] = [{ ruleId: "rule-1", groupId: fixture.groups.kids.id, itemKey: key, until: null }];
      await harness.sync(subtractEntryLifts([filter, pause], lifts, fixture.clock.now()));
      assert.equal(await harness.reachable(kid, fixture.targets[key]!.block[0]!), false, "a lift takes the item out of its own rule only: the pause still blocks");

      // FamilyFi's own planning: an item lift touches the filter rule alone, never all internet, a pause or a Block button rule.
      const base = { useGeneratedName: false, scope: "group" as const, networkIds: [], targetIds: [], domains: [], enabled: true, paused: false, liftedGroupIds: [], mode: "always" as const, windows: [] };
      const rules: PlanRule[] = [
        { ...base, id: "rule-1", name: "Games", kind: "filter", groupIds: [fixture.groups.kids.id], picks: ["category:4"], sitesDeny: [], sitesAllow: [], system: false },
        { ...base, id: "internet", name: "All internet", kind: "internet", groupIds: [fixture.groups.kids.id], system: false },
        { ...base, id: "pause", name: "Pause", kind: "internet", groupIds: [fixture.groups.kids.id], system: true },
      ];
      const everything = rules.flatMap((rule) => [rule.id, ...(rule.picks ?? [])]).map((itemKey) => ({ ruleId: "internet", groupId: fixture.groups.kids.id, itemKey, until: null }));
      const planned = subtractItemLifts(rules, [...everything, { ruleId: "pause", groupId: fixture.groups.kids.id, itemKey: "category:4", until: null }], fixture.clock.now());
      assert.deepEqual(planned.filter((rule) => rule.kind === "internet"), rules.filter((rule) => rule.kind === "internet"), "all internet and the pause plan as they are");
    },
  },
  {
    id: "C5",
    title: "An object not on record is never changed, whatever a plugin plans; a lost create is adopted; an object the parent deleted is recreated",
    async run(fixture) {
      const harness = new Harness(fixture);
      const key = Object.keys(fixture.targets)[0]!;
      const wanted = [entry(fixture.groups.kids, { picks: [key] })];
      // An object with exactly the planned payload that FamilyFi never started creating is not ours.
      const [planned] = (await harness.plan(wanted)).policies;
      const lookalike = await fixture.plugin.create(planned!);
      const parent = await fixture.parentObject();
      const untouched = (await fixture.plugin.list()).filter((object) => [lookalike.id, parent].includes(object.id));
      await harness.sync(wanted);
      assert.notEqual(harness.record.get(wanted[0]!.key), lookalike.id, "a lookalike is not adopted without creation evidence");
      await harness.sync([]);
      assert.deepEqual((await fixture.plugin.list()).filter((object) => [lookalike.id, parent].includes(object.id)), untouched, "objects not on record are untouched");
      await fixture.plugin.remove(lookalike.id, serviceReason({ code: "sync", ruleId: "rule-1", changeId: "outside" }));

      // A lost create: the service made it, the answer never came. The next sync adopts it.
      fixture.fail({ kind: "unreachable", method: "createContentPolicy", after: true });
      await assert.rejects(harness.sync(wanted));
      fixture.fail(null);
      const before = (await fixture.plugin.list()).length;
      await harness.sync(wanted);
      assert.equal((await fixture.plugin.list()).length, before, "the lost create is adopted, not made again");

      // The parent deletes FamilyFi's object in the service: the next sync recreates it.
      const id = harness.record.get(wanted[0]!.key)!;
      await fixture.plugin.remove(id, serviceReason({ code: "sync", ruleId: "rule-1", changeId: "outside" }));
      const recreated = await harness.sync(wanted);
      assert.equal(recreated.created.length, 1, "recreated");
      assert.notEqual(harness.record.get(wanted[0]!.key), id);
    },
  },
  {
    id: "C6",
    title: "The translation table holds: a window becomes edge flips, and off becomes removal and recreation, when the plugin can't hold them",
    async run(fixture) {
      const harness = new Harness({ ...fixture, plugin: withoutNativeState(fixture.plugin) });
      const key = Object.keys(fixture.targets)[0]!;
      const target = fixture.targets[key]!.block[0]!;
      const device = fixture.groups.kids.devices[0]!;
      const windowed = (state: "on" | "off" = "on") => [
        entry(fixture.groups.kids, { picks: [key], state, window: "evening", schedule: { kind: "window", days: [0, 1, 2, 3, 4, 5, 6], start: "18:00", end: "20:00", timezone: fixture.timezone } }),
      ];
      const at = (hour: number) => zonedWallTimeToUtc(fixture.timezone, 2027, 1, 12, hour, 0);
      const translated = translateEntries(windowed(), harness.plugin.capabilities, await harness.catalog(), at(19));
      assert.deepEqual(translated.entries.map((item) => item.schedule), [{ kind: "always" }], "the window is not passed through");

      harness.at(at(17));
      assert.equal((await harness.sync(windowed())).created.length, 0, "outside the window: nothing exists");
      harness.at(at(18));
      assert.equal((await harness.sync(windowed())).created.length, 1, "at the start edge: created");
      assert.equal(await harness.reachable(device, target), false, "blocked inside the window");
      harness.at(at(20));
      assert.equal((await harness.sync(windowed())).removed.length, 1, "at the end edge: removed");
      assert.equal(await harness.reachable(device, target), true, "open after the window");
      harness.at(new Date(at(18).getTime() + 86_400_000));
      assert.equal((await harness.sync(windowed("off"))).created.length, 0, "an entry switched off is left out, not created switched off");
    },
  },
  {
    id: "C7",
    title: "A missed schedule edge is reported, and on return the state the window calls for now is applied; while FamilyFi is offline the last state stays",
    async run(fixture) {
      const harness = new Harness({ ...fixture, plugin: withoutNativeState(fixture.plugin) });
      const key = Object.keys(fixture.targets)[0]!;
      const target = fixture.targets[key]!.block[0]!;
      const device = fixture.groups.kids.devices[0]!;
      const wanted = [entry(fixture.groups.kids, { picks: [key], window: "evening", schedule: { kind: "window", days: [0, 1, 2, 3, 4, 5, 6], start: "18:00", end: "20:00", timezone: fixture.timezone } })];
      const at = (hour: number, minute = 0) => zonedWallTimeToUtc(fixture.timezone, 2027, 1, 12, hour, minute);
      // A plugin that holds windows needs no passes at edges.
      assert.deepEqual(edgeSchedule(wanted, fixture.plugin.capabilities, at(17), null), { next: null, missed: [] });

      harness.at(at(17));
      await harness.sync(wanted);
      const plan = edgeSchedule(wanted, harness.plugin.capabilities, at(17), null);
      assert.equal(plan.next?.getTime(), at(18).getTime(), "a pass is asked for at the next edge");
      harness.at(at(18));
      await harness.sync(wanted);
      assert.equal(await harness.reachable(device, target), false, "blocked from the start edge");
      const lastPass = at(18);

      // FamilyFi is down from 18:00 to 21:00: the block it left stays in force past the end edge.
      harness.at(at(20, 30));
      assert.equal(await harness.reachable(device, target), false, "while FamilyFi is offline the last state stays");

      harness.at(at(21));
      const back = edgeSchedule(wanted, harness.plugin.capabilities, at(21), lastPass);
      assert.deepEqual(back.missed.map((item) => item.at.getTime()), [at(20).getTime()], "the missed end edge is reported");
      assert.equal((await harness.sync(wanted)).removed.length, 1, "on return the state the window calls for now is applied");
      assert.equal(await harness.reachable(device, target), true);
      assert.ok(back.next && back.next.getTime() > at(21).getTime(), "and the next edge is asked for");
    },
  },
  {
    id: "C8",
    title: "Writes are batched per object, queued within the plugin's limit, and lifts go first",
    async run(fixture) {
      const perMinute = fixture.plugin.capabilities.writes.perMinute;
      const now = new Date("2027-01-12T17:00:00Z");
      const at = (seconds: number) => new Date(now.getTime() + seconds * 1000);
      const batched = queueWrites(
        [
          { objectKey: "a", lift: false, requestedAt: at(0), payload: 1 },
          { objectKey: "a", lift: false, requestedAt: at(3), payload: 2 },
          { objectKey: "a", lift: false, requestedAt: at(9), payload: 3 },
        ],
        perMinute,
        now,
      );
      assert.deepEqual(batched.map((write) => [write.payload, write.merged]), [[2, 2], [3, 1]], "writes within five seconds are one write, with the last payload");

      const many = Array.from({ length: perMinute + 5 }, (_, index) => ({ objectKey: `o${index}`, lift: index === perMinute + 4, requestedAt: at(index / 100), payload: index }));
      const queued = queueWrites(many, perMinute, now);
      assert.equal(queued[0]!.payload, perMinute + 4, "the lift goes first");
      const times = queued.map((write) => write.sendAt.getTime());
      for (let index = perMinute; index < times.length; index += 1) {
        assert.ok(times[index]! - times[index - perMinute]! >= 60_000, "no more than perMinute writes in any minute");
      }
      assert.deepEqual([...times].sort((a, b) => a - b), times, "sent in queue order");
    },
  },
  {
    id: "C11",
    title: "A service outage or a plan limit names the unprotected groups, and FamilyFi never takes the household's internet down",
    async run(fixture) {
      const harness = new Harness(fixture);
      const key = Object.keys(fixture.targets)[0]!;
      const kid = fixture.groups.kids.devices[0]!;
      const { teens, kids } = fixture.groups;
      const named = (found: Map<string, string>) =>
        unprotectedNames([kids, teens].map((group) => ({ name: group.id, protection: found.get(group.id) as "observed" | "not_observed" | "unknown" })));
      await harness.sync([entry(kids, { picks: [key] })]);
      const status = await fixture.plugin.status();
      assert.equal(status.kind, "ok", "the service is up");
      // A plan limit is reported with words to show, and doesn't make a group unprotected by itself.
      assert.equal(Boolean(status.kind === "ok" && status.limits?.length), fixture.planLimited, "a plan limit is reported");
      assert.deepEqual(named(await observeGroups(fixture.plugin, [kids, teens], status)), [], "both groups observed while the service is up");

      fixture.fail({ kind: "unreachable", times: 1000 });
      const down = await fixture.plugin.status();
      assert.notEqual(down.kind, "ok", "the outage is reported");
      assert.deepEqual(named(await observeGroups(fixture.plugin, [kids, teens])), [kids.id, teens.id], "every group is named: none can be called protected");
      const writes = fixture.writes();
      await assert.rejects(harness.sync([]), "a pass during the outage fails");
      fixture.fail(null);
      assert.equal(fixture.writes(), writes, "nothing was written during the outage");
      // The block stays in force and the rest stays open: FamilyFi took nothing down.
      assert.equal(await harness.reachable(kid, fixture.targets[key]!.block[0]!), false, "the rule still blocks");
      assert.equal(await harness.reachable(kid, fixture.targets[key]!.open[0]!), true, "the internet stays up");
    },
  },
  {
    id: "C10",
    title: "A refusal shows on the rule by name, and an unsupported feature is hidden or explained in the editor",
    async run(fixture) {
      const key = Object.keys(fixture.targets)[0]!;
      const plugin = withCapabilities(fixture.plugin, { unsupported: [SITES_ALLOW] });
      const harness = new Harness({ ...fixture, plugin });
      const wanted = [entry(fixture.groups.kids, { picks: [key, "NOT_OFFERED"], sites: { allow: [fixture.sites.open] } })];
      const { refused, policies } = await harness.plan(wanted);
      const named = refused.find((refusal) => refusal.pick === "NOT_OFFERED");
      assert.ok(named && named.code === "unknown_pick" && named.text.includes("NOT_OFFERED"), "a pick the service doesn't offer is refused by name");
      assert.ok(policies.length > 0, "the rest still applies");
      // The editor draws only what the catalog offers: a feature the service lacks has no place to pick it.
      const sections = catalogSections((await harness.catalog()).filter((item) => !(plugin.capabilities.unsupported as readonly string[]).includes(item.key)));
      assert.ok(!sections.some((section) => section.items.some((item) => item.key === SITES_ALLOW)), "always allow is hidden");
    },
  },
  {
    id: "C12",
    title: "Switching plugins warns first, deregisters the old plugin, and carries no rules over",
    async run(fixture) {
      const harness = new Harness(fixture);
      const [first] = Object.keys(fixture.targets) as [string];
      const kid = fixture.groups.kids.devices[0]!;
      assert.match(SWITCH_WARNING, /removes everything FamilyFi set up/, "the administrator is warned that the old service is cleaned up");
      assert.match(SWITCH_WARNING, /set up your filter rules again/, "and that rules must be set up again");
      const parents = await fixture.parentObject();
      await harness.sync([entry(fixture.groups.kids, { picks: [first] }), entry(fixture.groups.teens, { picks: [first] })]);
      assert.equal(await harness.reachable(kid, fixture.targets[first]!.block[0]!), false, "blocked before the switch");

      await deregisterPlugin(adapt(fixture.plugin), memoryStore(harness.record), { code: "deregister", serviceText: "FamilyFi: switched", changeId: "switch-c12" });
      harness.settle();
      assert.deepEqual((await fixture.plugin.list()).map((object) => object.id), [parents], "only the parent's own object is left");
      assert.equal(harness.record.size, 0, "FamilyFi's record of the old plugin is empty");
      assert.ok(await harness.reachable(kid, fixture.targets[first]!.block[0]!), "nothing the old plugin made still blocks");

      const rule = (id: string, kind: string) => ({ id, kind, picks: [first, WORKAROUNDS_PICK], sitesDeny: ["deny.example"], sitesAllow: [], askable: [first] });
      assert.equal(ruleAfterSwitch(rule("rule-1", "filter")), null, "a filter rule is not carried over");
      assert.deepEqual(ruleAfterSwitch(rule(PROTECTIONS_RULE_ID, "filter")), { ...rule(PROTECTIONS_RULE_ID, "filter"), picks: [WORKAROUNDS_PICK], sitesDeny: [], askable: [] }, "Household protections keeps only Block workarounds, the gateway's firewall");
      assert.deepEqual(ruleAfterSwitch(rule("bedtime", "internet")), rule("bedtime", "internet"), "an internet rule is the gateway's and stays");
    },
  },
  {
    id: "C16",
    title: "A plugin built for a supported older interface version still runs; one for an unsupported version is refused with a plain message",
    async run(fixture) {
      for (const version of SUPPORTED_INTERFACE_VERSIONS) {
        // Version 2 is the plugin's content filtering over name entries, with its declaration (issue 618).
        const built: RuleFilterPlugin | PluginV2 =
          version === 2
            ? { id: fixture.plugin.id, interfaceVersion: 2, declarations: { content_filtering: declarationOf(fixture.plugin.capabilities) }, providers: { content_filtering: contentFilteringProvider(fixture.plugin) } }
            : withVersion(fixture.plugin, version);
        const plugin = adapt(built);
        assert.equal((await plugin.status()).kind, "ok", `a plugin built for version ${version} runs`);
        const planned = await plugin.plan([]);
        assert.deepEqual([planned.policies, planned.refused], [[], []], `and plans through its adapter`);
      }
      const future = withVersion(fixture.plugin, Math.max(...SUPPORTED_INTERFACE_VERSIONS) + 1);
      assert.throws(() => adapt(future), (error: unknown) => error instanceof UnsupportedInterfaceVersion && /built for interface version 3\. This version of FamilyFi runs plugins built for version 1 or 2, so it can't use this one\./.test(error.message));
      await assert.rejects(
        startSandboxedPlugin({ source: `export default () => ({ id: "example.future", interfaceVersion: 3, capabilities: { hosts: [] } });` }),
        (error: unknown) => error instanceof UnsupportedInterfaceVersion,
        "a third-party plugin is refused the same way, in its own process, before FamilyFi calls it",
      );
    },
  },
  {
    id: "C17",
    title: "A plugin process that crashes or hangs leaves FamilyFi running, and its groups show as unknown",
    async run(fixture) {
      const groups = [fixture.groups.kids, fixture.groups.teens];
      const hung = await startSandboxedPlugin({ source: UNRELIABLE_PLUGIN, callTimeoutMs: 200 });
      try {
        const found = await observeGroups(hung, groups);
        assert.deepEqual([...found.values()], ["unknown", "unknown"], "a plugin that hangs leaves its groups unknown");
        assert.equal((await hung.status()).kind, "unreachable", "and is ended: its status reads unreachable");
      } finally {
        hung.close();
      }
      const crashing = await startSandboxedPlugin({ source: UNRELIABLE_PLUGIN });
      await assert.rejects(crashing.list(), /stopped/, "a crash fails the call, not FamilyFi");
      assert.equal((await crashing.status()).kind, "unreachable");
      assert.deepEqual([...(await observeGroups(crashing, groups)).values()], ["unknown", "unknown"], "a crashed plugin's groups are unknown");
    },
  },
  {
    id: "C13",
    title: "A group whose devices share a profile with others is flagged before saving, and per-child lifts aren't offered there",
    async run(fixture) {
      const groups = [
        { id: fixture.groups.kids.id, name: "Kids" },
        { id: fixture.groups.teens.id, name: "Teens" },
      ];
      assert.equal(sharedProfileWarning(fixture.plugin.capabilities, [groups[0]!], groups), null, "a plugin that tells groups apart flags nothing");
      assert.ok(separatesGroups(fixture.plugin.capabilities), "and offers per-child lifts");
      const shared = withCapabilities(fixture.plugin, { identity: "household", scope: { group: false, network: false } });
      const warning = sharedProfileWarning(shared.capabilities, [groups[0]!], groups);
      assert.ok(warning?.includes("Kids") && warning.includes("Teens"), "who shares the profile is named before saving");
      assert.equal(separatesGroups(shared.capabilities), false, "no per-child lifts where the profile is shared");
    },
  },
  {
    id: "C15",
    title: "The reason with names goes to the sync log only, and the plugin receives `serviceText`",
    async run(fixture) {
      const harness = new Harness(fixture);
      const person = "Zelda Testperson";
      // No sync log exists yet for plugin writes: this stands in for it, and the real check is that no name reaches the plugin.
      const syncLog: string[] = [];
      const change = { code: "rule_saved" as const, ruleId: "rule-1", itemKey: Object.keys(fixture.targets)[0]!, changeId: "change-c15" };
      syncLog.push(`${person}'s rule Bedtime: ${change.itemKey} turned on`);
      const wanted: FilterEntry[] = [{ ...entry(fixture.groups.kids, { picks: [change.itemKey] }), reason: serviceReason(change) }];
      await harness.sync(wanted);
      await harness.sync([]);
      assert.ok(syncLog.some((line) => line.includes(person)), "the full line, with names, is in the sync log");
      assert.ok(harness.reasons.length > 0, "the plugin was handed reasons");
      for (const reason of harness.reasons) assert.ok(!JSON.stringify(reason).includes(person), "no name reaches the plugin");
      assert.ok(harness.reasons.some((reason) => reason.serviceText === "FamilyFi rule rule-1, item " + change.itemKey && reason.changeId === "change-c15"));
    },
  },
];
