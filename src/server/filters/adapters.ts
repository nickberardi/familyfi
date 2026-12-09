/**
 * Interface version adapters. FamilyFi drives every plugin through one shape, `HostedPlugin`: the
 * current interface with every call asynchronous, since a third-party plugin answers from its own
 * process. Each interface version FamilyFi supports has an adapter from that version to this shape;
 * a plugin built for any other version is refused with a plain message (core case C16), and FamilyFi
 * gives notice before dropping one.
 */

import type {
  Capabilities,
  CatalogItem,
  DeviceRef,
  FilterEntry,
  FilterObject,
  GroupRef,
  ManageLink,
  ManagePlace,
  PlannedPolicy,
  Reason,
  Refusal,
  RuleFilterPlugin,
  ServiceStatus,
  SettingsForm,
} from "./plugin";
import type { ContentFilteringDeclaration, ContentFilteringProvider, DnsEndpoint, NameEntry, PluginV2, Target } from "../plugins/interface";

/** What a plugin says about itself before FamilyFi runs it. */
export type PluginManifest = {
  id: string;
  interfaceVersion: number;
  capabilities: Capabilities;
  settings?: SettingsForm;
};

/** What a version 2 plugin says about itself: its declarations, from which FamilyFi reads its capabilities. */
export type PluginManifestV2 = { id: string; interfaceVersion: 2; declarations: PluginV2["declarations"]; settings?: SettingsForm };

/** A plugin as FamilyFi drives it, whichever interface version it was built for. */
export type HostedPlugin = {
  readonly id: string;
  readonly interfaceVersion: number;
  readonly capabilities: Capabilities;
  readonly settings?: SettingsForm;
  plan(entries: FilterEntry[]): Promise<{ policies: PlannedPolicy[]; refused: Refusal[] }>;
  status(): Promise<ServiceStatus>;
  observe(group: GroupRef): Promise<"observed" | "not_observed" | "unknown">;
  catalog(): Promise<CatalogItem[]>;
  manage(place: ManagePlace): Promise<ManageLink | null>;
  list(): Promise<FilterObject[]>;
  create(policy: PlannedPolicy): Promise<FilterObject>;
  update(id: string, policy: PlannedPolicy): Promise<FilterObject>;
  remove(id: string, reason: Reason): Promise<void>;
  deregister(reason: Reason): Promise<void>;
  explain(device: DeviceRef, target: string): Promise<{ entryKey: string } | null>;
  /** The DNS server a target must use for a filter that answers DNS to see it (issue 618, section 5). */
  dnsEndpoint?(target: Target): Promise<DnsEndpoint | null>;
  /** Ends the plugin's process, if it has one. */
  close(): void;
};

/** The interface versions FamilyFi runs, oldest first. */
export const SUPPORTED_INTERFACE_VERSIONS: readonly number[] = [1, 2];

export class UnsupportedInterfaceVersion extends Error {
  constructor(readonly version: unknown) {
    super(unsupportedVersionText(version));
    this.name = "UnsupportedInterfaceVersion";
  }
}

/** The plain message a parent sees for a plugin built for a version FamilyFi doesn't run. */
export function unsupportedVersionText(version: unknown): string {
  const supported = SUPPORTED_INTERFACE_VERSIONS.join(" or ");
  const named = typeof version === "number" && Number.isInteger(version) ? `interface version ${version}` : "an interface version FamilyFi can't read";
  return `This plugin was built for ${named}. This version of FamilyFi runs plugins built for version ${supported}, so it can't use this one.`;
}

/** Version 1: the interface in `plugin.ts`, with `plan` and `manage` made asynchronous. */
function adaptV1(plugin: RuleFilterPlugin, close: () => void = () => {}): HostedPlugin {
  return {
    id: plugin.id,
    interfaceVersion: plugin.interfaceVersion,
    capabilities: plugin.capabilities,
    ...(plugin.settings ? { settings: plugin.settings } : {}),
    plan: async (entries) => plugin.plan(entries),
    status: () => plugin.status(),
    observe: (group) => plugin.observe(group),
    catalog: () => plugin.catalog(),
    manage: async (place) => plugin.manage(place),
    list: () => plugin.list(),
    create: (policy) => plugin.create(policy),
    update: (id, policy) => plugin.update(id, policy),
    remove: (id, reason) => plugin.remove(id, reason),
    deregister: (reason) => plugin.deregister(reason),
    explain: async (device, target) => (plugin.explain ? plugin.explain(device, target) : null),
    close,
  };
}

/**
 * Version 2 (issue 618): the plugin's content filtering provider. FamilyFi translates entries as it
 * does for version 1, then hands the provider each translated entry as the name entries it holds,
 * one set per entry, so a provider that keeps a set in one object keeps today's keys.
 */
function adaptV2(plugin: PluginV2, close: () => void = () => {}): HostedPlugin {
  const provider = plugin.providers.content_filtering;
  const declaration = plugin.declarations.content_filtering;
  if (!provider || !declaration) throw new Error("This plugin offers no content filtering.");
  return {
    id: plugin.id,
    interfaceVersion: plugin.interfaceVersion,
    capabilities: capabilitiesOf(declaration),
    ...(plugin.settings ? { settings: plugin.settings } : {}),
    plan: async (entries) => provider.plan(entries.flatMap(nameEntriesOf)),
    status: () => provider.status(),
    observe: (group) => provider.observe(group),
    catalog: () => provider.catalog(),
    manage: async (place) => provider.manage(place),
    list: () => provider.list(),
    create: (policy) => provider.create(policy),
    update: (id, policy) => provider.update(id, policy),
    remove: (id, reason) => provider.remove(id, reason),
    deregister: (reason) => provider.deregister(reason),
    explain: async (device, target) => (provider.explain ? provider.explain(device, target) : null),
    ...(provider.dnsEndpoint ? { dnsEndpoint: (target: Target) => provider.dnsEndpoint!(target) } : {}),
    close,
  };
}

/** Throws `UnsupportedInterfaceVersion` unless FamilyFi runs plugins built for `version`. */
export function checkInterfaceVersion(version: unknown): void {
  if (typeof version !== "number" || !SUPPORTED_INTERFACE_VERSIONS.includes(version)) throw new UnsupportedInterfaceVersion(version);
}

/** A plugin, through the adapter for the interface version it declares. */
export function adapt(plugin: RuleFilterPlugin | PluginV2, close?: () => void): HostedPlugin {
  checkInterfaceVersion(plugin.interfaceVersion);
  return plugin.interfaceVersion === 2 ? adaptV2(plugin as PluginV2, close) : adaptV1(plugin as RuleFilterPlugin, close);
}

/** What version 1 calls a content filtering provider's declaration. */
export function capabilitiesOf(declaration: ContentFilteringDeclaration): Capabilities {
  return {
    identity: declaration.identity,
    scope: { group: declaration.targets.includes("group"), network: declaration.targets.includes("network") },
    policy: { schedule: declaration.schedules, state: declaration.state },
    unsupported: declaration.unsupported,
    failure: declaration.failure,
    resists: declaration.resists,
    typicalApplySeconds: declaration.typicalApplySeconds,
    writes: declaration.writes,
    hosts: declaration.hosts,
    ...(declaration.objects ? { objects: declaration.objects } : {}),
  };
}

/** A version 1 plugin's capabilities as a version 2 content filtering declaration; `capabilitiesOf` reads it back unchanged. */
export function declarationOf(capabilities: Capabilities): ContentFilteringDeclaration {
  const unsupported: readonly string[] = capabilities.unsupported;
  const denies = !unsupported.includes("sites.deny");
  const allows = !unsupported.includes("sites.allow");
  return {
    targets: ["device", ...(capabilities.scope.group ? (["group"] as const) : []), ...(capabilities.scope.network ? (["network"] as const) : [])],
    deviceIdentity: ["mac"],
    schedules: capabilities.policy.schedule,
    state: capabilities.policy.state,
    writes: capabilities.writes,
    typicalApplySeconds: capabilities.typicalApplySeconds,
    entryKinds: denies || allows ? ["catalog", "domain"] : ["catalog"],
    effects: allows ? ["block", "allow"] : ["block"],
    dnsSteering: "none",
    identity: capabilities.identity,
    unsupported: capabilities.unsupported,
    failure: capabilities.failure,
    resists: capabilities.resists,
    hosts: capabilities.hosts,
    ...(capabilities.objects ? { objects: capabilities.objects } : {}),
  };
}

/**
 * Core's side: a translated entry as the name entries it holds, all in its set: each pick a catalog
 * block, each denied website a domain block, each allowed one a domain allow.
 */
export function nameEntriesOf(entry: FilterEntry): NameEntry[] {
  const common = { ruleId: entry.ruleId, name: entry.name, target: { kind: "group" as const, group: entry.group }, state: entry.state, schedule: entry.schedule, reason: entry.reason, set: entry.key };
  const names: { kind: NameEntry["kind"]; value: string; effect: NameEntry["effect"] }[] = [
    ...entry.what.picks.map((value) => ({ kind: "catalog" as const, value, effect: "block" as const })),
    ...(entry.what.sites?.deny ?? []).map((value) => ({ kind: "domain" as const, value, effect: "block" as const })),
    ...(entry.what.sites?.allow ?? []).map((value) => ({ kind: "domain" as const, value, effect: "allow" as const })),
  ];
  return names.map((name) => ({ ...common, ...name, key: `${entry.key}#${name.kind}:${name.effect}:${name.value}` }));
}

/**
 * A version 1 content filter plugin as a version 2 `ContentFilteringProvider` (issue 618). Name
 * entries of one set become one version 1 entry, keyed by the set; an entry with no set becomes one
 * of its own. What version 1 can't hold (a catalog allow, a household target, a device without a
 * MAC) is refused by name. The first-party plugins' own version 2 providers are this over their planners.
 */
export function contentFilteringProvider(plugin: RuleFilterPlugin): ContentFilteringProvider {
  return {
    plan(entries) {
      const refused: Refusal[] = [];
      const planned = plugin.plan(entriesOfSets(entries, refused));
      return { policies: planned.policies, refused: [...refused, ...planned.refused] };
    },
    status: () => plugin.status(),
    observe: (group) => plugin.observe(group),
    catalog: () => plugin.catalog(),
    manage: (place) => plugin.manage(place),
    list: () => plugin.list(),
    create: (policy) => plugin.create(policy),
    update: (id, policy) => plugin.update(id, policy),
    remove: (id, reason) => plugin.remove(id, reason),
    deregister: (reason) => plugin.deregister(reason),
    ...(plugin.explain ? { explain: (device: DeviceRef, target: string) => plugin.explain!(device, target) } : {}),
  };
}

/** A provider's side: name entries as version 1 entries, one per set, in the order sets first appear; what version 1 can't hold goes to `refused`. */
export function entriesOfSets(entries: readonly NameEntry[], refused: Refusal[]): FilterEntry[] {
  const sets = new Map<string, FilterEntry>();
  for (const entry of entries) {
    const converted = v1Entry(entry);
    if (typeof converted === "string") {
      refused.push({ entryKey: entry.set ?? entry.key, code: "unsupported", text: converted });
      continue;
    }
    const key = entry.set ?? entry.key;
    const found = sets.get(key);
    if (!found) {
      sets.set(key, { ...converted, key, what: { picks: [...converted.what.picks], sites: { deny: [...(converted.what.sites?.deny ?? [])], allow: [...(converted.what.sites?.allow ?? [])] } } });
      continue;
    }
    found.what.picks.push(...converted.what.picks);
    found.what.sites!.deny.push(...(converted.what.sites?.deny ?? []));
    found.what.sites!.allow.push(...(converted.what.sites?.allow ?? []));
  }
  return [...sets.values()];
}

/** The version 1 entry for `entry`, or why version 1 can't hold it. */
function v1Entry(entry: NameEntry): FilterEntry | string {
  const target = entry.target;
  let group: GroupRef;
  if (target.kind === "group") group = target.group;
  else if (target.kind === "network") group = { id: `network:${target.networkId}`, devices: [], networkIds: [target.networkId] };
  else if (target.kind === "device" && target.device.mac) group = { id: `device:${target.device.id}`, devices: [{ id: target.device.id, mac: target.device.mac }], networkIds: [] };
  else if (target.kind === "device") return "This filter identifies devices by MAC address only.";
  else return "This filter can't apply a rule to the whole household.";
  let what: FilterEntry["what"];
  if (entry.kind === "catalog" && entry.effect === "block") what = { picks: [entry.value] };
  else if (entry.kind === "domain") what = { picks: [], sites: entry.effect === "block" ? { deny: [entry.value], allow: [] } : { deny: [], allow: [entry.value] } };
  else return "This filter can't allow a catalog item.";
  return { key: entry.key, ruleId: entry.ruleId, group, name: entry.name, what, state: entry.state, schedule: entry.schedule, reason: entry.reason };
}
