/**
 * The content filter plugin interface, version 1. A plugin turns the filter entries FamilyFi wants
 * into objects in one filtering service, and reports what the service can do. FamilyFi translates
 * each entry before `plan()` (`translate.ts`): a plugin never sees a lift, a membership change, or a
 * schedule or state it said it can't hold.
 *
 * Nothing in FamilyFi calls a plugin yet; the conformance suite (`conformance/`) and the mock plugin
 * are the only users until the UniFi plugin takes over rule enforcement.
 */

export type PluginId = string;

/** A device as the plugin sees it: the address the service identifies it by. */
export type DeviceRef = { id: string; mac: string };

/**
 * Who an entry applies to. A group is its devices; `networkIds`, when not empty, makes it a
 * network-wide group that covers every device on those networks.
 */
export type GroupRef = { id: string; devices: readonly DeviceRef[]; networkIds: readonly string[] };

/** Features a service can lack, from a closed list. `plan()` refuses each one by name. */
export type Unsupported = "sites.deny" | "sites.allow" | "safe_search";

export type Capabilities = {
  identity: "device" | "network" | "profile" | "household";
  scope: { group: boolean; network: boolean };
  /** Whether the service holds a window itself, and an object switched off. */
  policy: { schedule: boolean; state: boolean };
  unsupported: readonly Unsupported[];
  failure: "open" | "closed";
  resists: readonly ("other_dns" | "encrypted_dns" | "private_relay" | "vpn" | "away_from_home")[];
  typicalApplySeconds: number;
  writes: { perMinute: number };
  hosts: readonly string[];
  /**
   * How the service holds entries: one object per entry (the default), or one object per target
   * that merges every entry for it (`per_target`, as NextDNS holds one profile per network).
   */
  objects?: "per_entry" | "per_target";
};

/** A settings form FamilyFi draws for the plugin; plugins ship no UI code. */
export type SettingsForm = {
  fields: readonly { key: string; label: string; kind: "text" | "secret" | "boolean"; help?: string }[];
};

export type ServiceStatus =
  | { kind: "ok"; limits?: { kind: "quota" | "tier"; text: string }[] }
  | { kind: "unreachable" | "not_authorised" | "rate_limited"; text: string };

export type CatalogItem = {
  /** Includes "sites.deny", "sites.allow" and "safe_search.*". */
  key: string;
  area: "parental" | "privacy" | "security" | "more" | "websites";
  name: string;
  /** Adult content: shown under a neutral name, and asking starts off. */
  sensitive?: boolean;
  /** Items that share sites with this one. */
  overlaps?: readonly string[];
  requires?: {
    /** Any one satisfies it, e.g. ["FAMILY", "ADVERTISEMENT"]. */
    anyOf: readonly string[];
    /** Added if none is picked, e.g. "FAMILY". */
    default: string;
    /** Shown to the parent. */
    why: string;
  };
};

export type FilterSchedule =
  | { kind: "always" }
  /** `days` are 0 (Sunday) to 6; `start` and `end` are "HH:MM"; an end at or before the start runs overnight. */
  | { kind: "window"; days: number[]; start: string; end: string; timezone: string };

export type ReasonCode = "rule_saved" | "rule_deleted" | "schedule_edge" | "lift" | "put_back" | "sync" | "deregister";

/**
 * Why a write happens. FamilyFi keeps the full line, with names, in rule activity and the sync log;
 * the plugin gets only `serviceText` (the rule and item, never a person's name) and a change id.
 */
export type Reason = { code: ReasonCode; serviceText: string; changeId: string };

export type FilterEntry = {
  key: string;
  ruleId: string;
  group: GroupRef;
  name: string;
  what: { picks: string[]; sites?: { deny: string[]; allow: string[] } };
  state: "on" | "off";
  schedule: FilterSchedule;
  reason: Reason;
};

export type PlannedPolicy = {
  key: string;
  entryKeys: string[];
  kind: string;
  name: string;
  body: Record<string, unknown>;
  /** Fields of `body` FamilyFi owns: compared for drift and put back. */
  owned: readonly string[];
  reason: Reason;
};

export type FilterObject = {
  id: string;
  kind: string;
  name: string;
  body: Record<string, unknown>;
  appliesAt?: string;
};

export type RefusalCode = "unsupported" | "unknown_pick" | "too_large" | "requires";

/** Something `plan()` will not apply, named so the parent is told exactly what. The rest still applies. */
export type Refusal = { entryKey: string; pick?: string; code: RefusalCode; text: string };

export type ManagePlace = "home" | "catalog" | "object";
export type ManageLink = { url: string; label: string };

export interface RuleFilterPlugin {
  readonly id: PluginId;
  readonly interfaceVersion: 1;
  readonly capabilities: Capabilities;
  readonly settings?: SettingsForm;

  /** Pure: the same entries always give the same plan. */
  plan(entries: FilterEntry[]): { policies: PlannedPolicy[]; refused: Refusal[] };

  status(): Promise<ServiceStatus>;
  observe(group: GroupRef): Promise<"observed" | "not_observed" | "unknown">;
  catalog(): Promise<CatalogItem[]>;
  manage(place: ManagePlace): ManageLink | null;

  /** Every object in the service, the plugin's own and anyone else's. */
  list(): Promise<FilterObject[]>;
  create(policy: PlannedPolicy): Promise<FilterObject>;
  update(id: string, policy: PlannedPolicy): Promise<FilterObject>;
  remove(id: string, reason: Reason): Promise<void>;
  /** Removes every object the plugin created, and nothing else. */
  deregister(reason: Reason): Promise<void>;

  explain?(device: DeviceRef, target: string): Promise<{ entryKey: string } | null>;
}

export const INTERFACE_VERSION = 1 as const;

/** Interface version 2 (issue 618), defined beside version 1. Version 1 above is unchanged. */
export type * as V2 from "../plugins/interface";
