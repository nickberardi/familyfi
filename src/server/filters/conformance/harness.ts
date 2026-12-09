/**
 * The conformance harness. It plays FamilyFi's part: translates entries, asks the plugin to plan,
 * then creates, updates and removes objects it has on record, and asks the plugin's service (real or
 * simulated) "can this device reach this target right now?" through a `ServiceProbe`.
 *
 * Ownership works as it does in FamilyFi: an object is ours only by a recorded id, or by a create
 * FamilyFi started whose answer was lost and whose whole payload matches. Never by name.
 */

import { isDeepStrictEqual } from "node:util";
import type { CatalogItem, DeviceRef, FilterEntry, FilterObject, GroupRef, PlannedPolicy, Reason, Refusal, RuleFilterPlugin } from "../plugin";
import { normalised, translateEntries, type AddedPick } from "../translate";
import { capabilitiesOf, contentFilteringProvider, nameEntriesOf } from "../adapters";
import type { ContentFilteringProvider, PluginV2 } from "../../plugins/interface";

export { normalised };

/**
 * "Can this device reach this target right now?" `target` is a domain for name entries, or for
 * connection entries (issue 618, step 2) what `connectionTarget` names: `address:198.51.100.7`,
 * `country:XX`, `port:53`, or `*` for anything. A connection probe may also be told the device's
 * address and network.
 */
export type ServiceProbe = { reachable(device: DeviceRef & { ip?: string; networkId?: string }, target: string, at: Date): Promise<boolean> };

export type FaultKind = "unreachable" | "not_authorised" | "rate_limited";

/** What a plugin author hands the suite. */
export type PluginFixture = {
  plugin: RuleFilterPlugin;
  probe: ServiceProbe;
  /** The service's clock, which the suite moves. */
  clock: { now(): Date; set(at: Date): void };
  /** The household's time zone, which windows are written in. */
  timezone: string;
  /** Two device groups (kids has at least two devices) and a network-wide group. */
  groups: { kids: GroupRef; teens: GroupRef; network: GroupRef };
  /** A device on the network group's network, in no device group. */
  deviceOnNetwork: DeviceRef;
  /** A device the service has never seen. */
  unknownDevice: DeviceRef;
  /** Per catalog category: domains that must be blocked when picked, and nearby ones that must stay open. */
  targets: Record<string, { block: string[]; open: string[] }>;
  /** A domain to deny in website cases, and one beside it that must stay open. */
  sites: { deny: string; open: string };
  limits: { sitesPerList: number };
  /** Whether the service, as set up, has a plan limit `status()` must report. */
  planLimited: boolean;
  /** Writes the service has received so far. */
  writes(): number;
  /** Hosts the plugin reached. */
  hostsReached(): string[];
  /** Make the next `times` calls (of `method`, or any) fail with `kind`, before or `after` the service acts. */
  fail(next: { kind: FaultKind; method?: string; after?: boolean; times?: number } | null): void;
  /** The service stops offering a catalog item. */
  withdraw(key: string): void;
  /** Creates an object in the service the way a parent would, outside the plugin. */
  parentObject(): Promise<string>;
  /** Changes an object in the service directly, as the service or a person would. */
  tamper(id: string, change: (body: Record<string, unknown>) => Record<string, unknown>): Promise<void>;
  /** The catalog keys a planned policy holds. */
  picksOf(policy: PlannedPolicy): string[];
  /** The simulator's own contract cases against recorded behaviour of the real service (P29). */
  contract?(): Promise<void>;
};

/**
 * How the suite reaches a plugin (issue 618): `v1` calls it directly; `v2` through its own version 2
 * content filtering provider, which FamilyFi hands name entries; `adapted` through the adapter that
 * wraps a version 1 plugin as one. Every case runs the same on each.
 */
export type PluginRoute = "v1" | "v2" | "adapted";
export const PLUGIN_ROUTES: readonly PluginRoute[] = ["v1", "v2", "adapted"];

/** The fixture with its plugin reached by `route`: `plan` goes through the provider, over each entry's names. */
export function throughRoute(fixture: PluginFixture, route: PluginRoute): PluginFixture {
  if (route === "v1") return fixture;
  const plugin = fixture.plugin;
  let provider: ContentFilteringProvider;
  let capabilities = plugin.capabilities;
  if (route === "v2") {
    const v2 = (plugin as RuleFilterPlugin & { v2?: () => PluginV2 }).v2?.();
    if (!v2?.providers.content_filtering || !v2.declarations.content_filtering) throw new Error(`${plugin.id} has no version 2 content filtering provider.`);
    provider = v2.providers.content_filtering;
    capabilities = capabilitiesOf(v2.declarations.content_filtering);
  } else provider = contentFilteringProvider(plugin);
  const through = new Proxy(plugin, {
    get(target, property, receiver) {
      if (property === "capabilities") return capabilities;
      if (property === "plan") return (entries: FilterEntry[]) => provider.plan(entries.flatMap(nameEntriesOf));
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { ...fixture, plugin: through };
}

export type SyncResult = { created: string[]; updated: string[]; removed: string[]; refused: Refusal[]; added: AddedPick[] };

export function ownedEqual(policy: PlannedPolicy, object: FilterObject): boolean {
  return policy.owned.every((field) => isDeepStrictEqual(normalised(policy.body[field]), normalised(object.body[field])));
}

export class Harness {
  /** FamilyFi's record: planned policy key to object id. */
  readonly record = new Map<string, string>();
  /** Creates started whose answer never came: key to the payload sent. */
  readonly pendingCreates = new Map<string, PlannedPolicy>();
  /** Every reason the plugin was handed. */
  readonly reasons: Reason[] = [];
  private catalogItems: CatalogItem[] | null = null;

  constructor(readonly fixture: PluginFixture) {}

  get plugin(): RuleFilterPlugin {
    return this.fixture.plugin;
  }

  async catalog(refresh = false): Promise<CatalogItem[]> {
    if (!this.catalogItems || refresh) this.catalogItems = await this.plugin.catalog();
    return this.catalogItems;
  }

  /** The plan for these entries after FamilyFi's translation, at the clock's time. */
  async plan(entries: FilterEntry[]) {
    const translation = translateEntries(entries, this.plugin.capabilities, await this.catalog(), this.fixture.clock.now());
    return { ...this.plugin.plan(translation.entries), added: translation.added };
  }

  /**
   * One sync: creates and updates first, removals last, so no block goes before its replacement
   * exists. Stops at the first failure; the next sync converges. With `settle`, the clock then moves
   * on by the plugin's `typicalApplySeconds`.
   */
  async sync(entries: FilterEntry[], options: { settle?: boolean } = {}): Promise<SyncResult> {
    const { policies, refused, added } = await this.plan(entries);
    const listed = await this.plugin.list();
    const byId = new Map(listed.map((object) => [object.id, object]));
    const result: SyncResult = { created: [], updated: [], removed: [], refused, added };
    for (const policy of policies) {
      const id = this.record.get(policy.key);
      const current = id ? byId.get(id) : undefined;
      if (id && current) {
        if (!ownedEqual(policy, current)) {
          this.reasons.push(policy.reason);
          await this.plugin.update(id, policy);
          result.updated.push(id);
        }
        continue;
      }
      // A lost create: adopt the object it made, matched by its whole payload, never by name.
      const lost = this.pendingCreates.get(policy.key);
      const adopted = lost && listed.find((object) => ![...this.record.values()].includes(object.id) && ownedEqual(lost, object));
      if (adopted) {
        this.record.set(policy.key, adopted.id);
        this.pendingCreates.delete(policy.key);
        if (!ownedEqual(policy, adopted)) {
          this.reasons.push(policy.reason);
          await this.plugin.update(adopted.id, policy);
          result.updated.push(adopted.id);
        }
        continue;
      }
      this.pendingCreates.set(policy.key, policy);
      this.reasons.push(policy.reason);
      const created = await this.plugin.create(policy);
      this.pendingCreates.delete(policy.key);
      this.record.set(policy.key, created.id);
      result.created.push(created.id);
    }
    const planned = new Set(policies.map((policy) => policy.key));
    for (const [key, id] of [...this.record]) {
      if (planned.has(key)) continue;
      const reason: Reason = { code: "sync", serviceText: "FamilyFi: no longer needed", changeId: `remove-${key}` };
      this.reasons.push(reason);
      await this.plugin.remove(id, reason);
      this.record.delete(key);
      result.removed.push(id);
    }
    if (options.settle ?? true) this.settle();
    return result;
  }

  /** Moves the clock past the plugin's typical apply time. */
  settle(): void {
    this.at(new Date(this.fixture.clock.now().getTime() + this.plugin.capabilities.typicalApplySeconds * 1000));
  }

  at(when: Date): void {
    this.fixture.clock.set(when);
  }

  async reachable(device: DeviceRef, target: string): Promise<boolean> {
    return this.fixture.probe.reachable(device, target, this.fixture.clock.now());
  }

  async deregister(): Promise<void> {
    const reason: Reason = { code: "deregister", serviceText: "FamilyFi: service switched off", changeId: "deregister" };
    this.reasons.push(reason);
    await this.plugin.deregister(reason);
    this.record.clear();
  }
}

let changes = 0;

/** An entry for the suite: rule and group ids, never a person's name. */
export function entry(
  group: GroupRef,
  options: {
    rule?: string;
    picks?: string[];
    sites?: { deny?: string[]; allow?: string[] };
    state?: "on" | "off";
    schedule?: FilterEntry["schedule"];
    window?: string;
  } = {},
): FilterEntry {
  const rule = options.rule ?? "rule-1";
  changes += 1;
  return {
    key: `rule:${rule}:${options.window ?? "always"}|${group.id}`,
    ruleId: rule,
    group,
    name: `Rule ${rule}`,
    what: {
      picks: options.picks ?? [],
      ...(options.sites ? { sites: { deny: options.sites.deny ?? [], allow: options.sites.allow ?? [] } } : {}),
    },
    state: options.state ?? "on",
    schedule: options.schedule ?? { kind: "always" },
    reason: { code: "rule_saved", serviceText: `FamilyFi rule ${rule}`, changeId: `change-${changes}` },
  };
}
