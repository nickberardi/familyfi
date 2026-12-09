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
import type { ContentFilteringProvider, NameEntry } from "../plugins/interface";

/** What a plugin says about itself before FamilyFi runs it. */
export type PluginManifest = {
  id: string;
  interfaceVersion: number;
  capabilities: Capabilities;
  settings?: SettingsForm;
};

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
  /** Ends the plugin's process, if it has one. */
  close(): void;
};

/** The interface versions FamilyFi runs, oldest first. */
export const SUPPORTED_INTERFACE_VERSIONS: readonly number[] = [1];

export class UnsupportedInterfaceVersion extends Error {
  constructor(readonly version: unknown) {
    super(unsupportedVersionText(version));
    this.name = "UnsupportedInterfaceVersion";
  }
}

/** The plain message a parent sees for a plugin built for a version FamilyFi doesn't run. */
export function unsupportedVersionText(version: unknown): string {
  const supported = SUPPORTED_INTERFACE_VERSIONS.join(", ");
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

const ADAPTERS: Record<number, (plugin: RuleFilterPlugin, close?: () => void) => HostedPlugin> = { 1: adaptV1 };

/** Throws `UnsupportedInterfaceVersion` unless FamilyFi runs plugins built for `version`. */
export function checkInterfaceVersion(version: unknown): void {
  if (typeof version !== "number" || !SUPPORTED_INTERFACE_VERSIONS.includes(version)) throw new UnsupportedInterfaceVersion(version);
}

/** A plugin, through the adapter for the interface version it declares. */
export function adapt(plugin: RuleFilterPlugin, close?: () => void): HostedPlugin {
  checkInterfaceVersion(plugin.interfaceVersion);
  return ADAPTERS[plugin.interfaceVersion]!(plugin, close);
}

/**
 * A version 1 content filter plugin as a version 2 `ContentFilteringProvider` (issue 618). Each name
 * entry becomes one version 1 entry: a catalog block is a pick, a domain block or allow a site.
 * What version 1 can't hold (a catalog allow, a household target, a device without a MAC) is
 * refused by name. Nothing calls this yet; hosted plugins still go through `adapt()`.
 */
export function contentFilteringProvider(plugin: RuleFilterPlugin): ContentFilteringProvider {
  return {
    plan(entries) {
      const v1: FilterEntry[] = [];
      const refused: Refusal[] = [];
      for (const entry of entries) {
        const converted = v1Entry(entry);
        if (typeof converted === "string") refused.push({ entryKey: entry.key, code: "unsupported", text: converted });
        else v1.push(converted);
      }
      const planned = plugin.plan(v1);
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
