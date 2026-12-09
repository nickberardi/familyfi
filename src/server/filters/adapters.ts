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
