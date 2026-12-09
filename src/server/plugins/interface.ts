/**
 * The plugin interface, version 2 (issue 618): four capabilities a provider can offer, each with a
 * declaration of what it can hold. FamilyFi hosts a version 2 content filtering provider
 * (`filters/adapters.ts`), and wraps a version 1 content filter plugin (`filters/plugin.ts`, unchanged)
 * as one.
 */

import type {
  CatalogItem,
  DeviceRef,
  FilterObject,
  FilterSchedule,
  GroupRef,
  ManageLink,
  ManagePlace,
  PlannedPolicy,
  Reason,
  Refusal,
  ServiceStatus,
  Capabilities,
  SettingsForm,
} from "../filters/plugin";

export type { FilterSchedule, Reason };

export type Capability = "discovery" | "network_blocking" | "content_filtering" | "health";

/** A device, identified by its MAC address, its IP address, or both. */
export type TargetDevice = { id: string } & ({ mac: string; ip?: string } | { mac?: string; ip: string });

/** Who an entry applies to. */
export type Target =
  | { kind: "device"; device: TargetDevice }
  | { kind: "group"; group: GroupRef }
  | { kind: "network"; networkId: string }
  | { kind: "household" };

/** What every entry carries, whichever capability holds it. */
type EntryCommon = {
  key: string;
  ruleId: string;
  name: string;
  target: Target;
  state: "on" | "off";
  schedule: FilterSchedule;
  reason: Reason;
};

/** Connections a network blocking provider stops. Blocking only: FamilyFi never allows a connection. */
export type ConnectionEntry = EntryCommon & {
  kind: "everything" | "address" | "country" | "port";
  /** The address, country code or port; absent for `everything`. */
  value?: string;
  effect: "block";
};

/** Names a content filtering provider blocks or allows: a domain, or a catalog item key. */
export type NameEntry = EntryCommon & {
  kind: "domain" | "catalog";
  value: string;
  effect: "block" | "allow";
  /**
   * The set the entry belongs to: one rule's names for one target and window. FamilyFi gives every
   * entry of a set the same `name`, `ruleId`, `target`, `state`, `schedule` and `reason`, and a provider
   * that keeps names together holds a set in one object, keyed by it, so its objects keep their keys.
   */
  set?: string;
};

export type Entry = ConnectionEntry | NameEntry;

export type DiscoveredDevice = { id: string; mac: string; ip?: string; name?: string; networkId?: string };
export type DiscoveredNetwork = { id: string; name: string };

export interface DiscoveryProvider {
  devices(): Promise<DiscoveredDevice[]>;
  networks(): Promise<DiscoveredNetwork[]>;
  /** Devices that changed since `cursor`, and the cursor to ask from next. */
  changesSince(cursor: string | null): Promise<{ devices: DiscoveredDevice[]; cursor: string }>;
}

/** A DNS server a target is pointed at. */
export type DnsEndpoint = { addresses: readonly string[]; dohUrl?: string };

export interface NetworkBlockingProvider {
  /** Pure: the same entries always give the same plan. */
  plan(entries: ConnectionEntry[]): { policies: PlannedPolicy[]; refused: Refusal[] };
  list(): Promise<FilterObject[]>;
  create(policy: PlannedPolicy): Promise<FilterObject>;
  update(id: string, policy: PlannedPolicy): Promise<FilterObject>;
  remove(id: string, reason: Reason): Promise<void>;
  /** Removes every object the provider created, and nothing else. */
  deregister(reason: Reason): Promise<void>;
  /** Points `target` at another provider's DNS, when the declaration says `can_steer`. */
  steer?(target: Target, endpoint: DnsEndpoint | null, reason: Reason): Promise<void>;
}

/** The version 1 content filter methods, over `NameEntry`. */
export interface ContentFilteringProvider {
  /** Pure: the same entries always give the same plan. */
  plan(entries: NameEntry[]): { policies: PlannedPolicy[]; refused: Refusal[] };
  status(): Promise<ServiceStatus>;
  observe(group: GroupRef): Promise<"observed" | "not_observed" | "unknown">;
  catalog(): Promise<CatalogItem[]>;
  manage(place: ManagePlace): ManageLink | null;
  list(): Promise<FilterObject[]>;
  create(policy: PlannedPolicy): Promise<FilterObject>;
  update(id: string, policy: PlannedPolicy): Promise<FilterObject>;
  remove(id: string, reason: Reason): Promise<void>;
  deregister(reason: Reason): Promise<void>;
  explain?(device: DeviceRef, target: string): Promise<{ entryKey: string } | null>;
  /** The DNS server `target` must use for this provider to see it, when it can be steered. */
  dnsEndpoint?(target: Target): Promise<DnsEndpoint | null>;
}

export type HealthFinding = {
  code: string;
  severity: "info" | "warning" | "critical";
  text: string;
  fix?: string;
  /** What a finding is about, so the same finding updates in place; `code` when omitted. */
  key?: string;
  /** A fingerprint of what was seen, so a dismissal holds only while it is about the same thing. */
  subject?: string;
  /** The structured facts behind `text`, for clients that word findings themselves. */
  details?: Record<string, unknown>;
};

export interface HealthProvider {
  status(): Promise<ServiceStatus>;
  findings(): Promise<HealthFinding[]>;
}

type DeclarationCommon = {
  targets: readonly Target["kind"][];
  /** How the provider identifies a device. */
  deviceIdentity: readonly ("mac" | "ip")[];
  /** Whether the service holds a window itself, and an object switched off. */
  schedules: boolean;
  state: boolean;
  writes: { perMinute: number };
  typicalApplySeconds: number;
};

export type DiscoveryDeclaration = DeclarationCommon & { granularity: "device" | "network" };
export type NetworkBlockingDeclaration = DeclarationCommon & {
  entryKinds: readonly ConnectionEntry["kind"][];
  dnsSteering: "can_steer" | "none";
  perGroupDns: boolean;
};
export type ContentFilteringDeclaration = DeclarationCommon & {
  entryKinds: readonly NameEntry["kind"][];
  effects: readonly NameEntry["effect"][];
  dnsSteering: "can_be_steered" | "none";
  /** How the service tells devices apart, and what it lacks, as version 1 says it. */
  identity: Capabilities["identity"];
  unsupported: Capabilities["unsupported"];
  failure: Capabilities["failure"];
  resists: Capabilities["resists"];
  /** The only hosts the provider reaches. */
  hosts: readonly string[];
  /** One object per entry (the default), or one per target holding all its entries, as version 1 says it. */
  objects?: Capabilities["objects"];
};
export type HealthDeclaration = DeclarationCommon;

export type Declaration = {
  discovery: DiscoveryDeclaration;
  network_blocking: NetworkBlockingDeclaration;
  content_filtering: ContentFilteringDeclaration;
  health: HealthDeclaration;
};

export type Provider = {
  discovery: DiscoveryProvider;
  network_blocking: NetworkBlockingProvider;
  content_filtering: ContentFilteringProvider;
  health: HealthProvider;
};

/** A version 2 plugin: the capabilities it offers, each with its declaration. */
export type PluginV2 = {
  readonly id: string;
  readonly interfaceVersion: 2;
  readonly declarations: Partial<Declaration>;
  readonly providers: Partial<Provider>;
  /** A settings form FamilyFi draws for the plugin, as in version 1. */
  readonly settings?: SettingsForm;
};
