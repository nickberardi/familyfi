/**
 * The core entry compiler (issue 618, PR2 of its plan): every rule FamilyFi holds, built-ins
 * included, as connection and name entries, with item lifts subtracted and each entry aimed at one
 * target. Pure: the same rules, groups, devices and moment always give the same entries.
 *
 * Rules' firewall policies are enforced from these entries: the UniFi network blocking provider
 * (`plugins/unifi/network-blocking.ts`, over `plugins/unifi/plan-entries.ts`) plans them, and the
 * equivalence test (`tests/unit/compile-entries.test.ts`) holds them to the keys and payloads of
 * today's planners, so moving UniFi behind the interface recreates nothing. Quarantine's policies
 * are enforced from them too (`plugins/unifi/internet-objects.ts`); content is still planned the old way.
 *
 * What each rule compiles to:
 * - internet (a group's pause block rule too): `everything`;
 * - Block countries: one `country` entry per region code;
 * - Block workarounds and Lock DNS (until handed over): `port` 53 and 853, `address` for the DNS
 *   services' addresses, and `domain` for their names and Private Relay's, one window per part;
 * - categories and apps (the gateway's own lists): `catalog` name entries, `unifi.category:<id>` and
 *   `unifi.app:<id>`; websites: `domain` name entries, with the Categories page's websites beside a
 *   category rule's;
 * - a filter rule's content picks and allowed websites: `catalog` block and `domain` allow entries;
 * - quarantine: `everything` for each quarantined device.
 * Allows are name entries only: FamilyFi never allows a connection, and the compiler throws first.
 */

import { AssignmentState } from "@prisma/client";
import { PRIVATE_RELAY_HOSTS } from "@/lib/encrypted-dns";
import { ruleParts, WORKAROUNDS_PICK } from "@/lib/filter-rules";
import { lockDnsParts, type LockDnsPart, type NamedRule } from "@/lib/policy-names";
import { PROTECTIONS_RULE_ID, QUARANTINE_RULE_ID, ruleCategoryWebsites, type CategoryWebsites } from "@/lib/rules";
import { subtractItemLifts, type ItemLift } from "../filters/item-lifts";
import type { FilterSchedule, GroupRef, Reason } from "../filters/plugin";
import type { ConnectionEntry, Entry, NameEntry, Target } from "../plugins/interface";
import { quarantineOn, ruleHasEntries, ruleOn, ruleOnForGroup } from "./state";
import { lockDnsTargets, type LockDnsExemptions, type LockDnsTargets } from "./dns-exemptions";
import { DNS_PORTS } from "../unifi/payloads";
import {
  ALWAYS_WINDOW,
  blocksWorkarounds,
  firewallParts,
  NETWORK_GROUP_KEY,
  WEBSITES_WINDOW_SUFFIX,
  type PlannedRulePolicy,
  type PlanRule,
  type PlanRuleDevice,
  type PlanRuleGroup,
} from "../unifi/plan-rules";

/** The window key suffix of a filter rule's content-filter policy (the same as `CONTENT_WINDOW_SUFFIX` in the UniFi plugin). */
export const CONTENT_SUFFIX = "+content";

/** The catalog key of one of the gateway's app categories or apps. */
export const UNIFI_CATEGORY_PREFIX = "unifi.category:";
export const UNIFI_APP_PREFIX = "unifi.app:";

/** The group key of quarantine's entries, which have no group. */
export const QUARANTINE_GROUP_KEY = "quarantine";

/**
 * Where an entry sits in what FamilyFi records today: its rule, window and group, the parts of
 * `plannedRuleKey` and `plannedKey` other than the zone, which only the gateway's provider knows.
 * It also carries what a policy's name and Lock DNS's exemptions need, which an entry can't say:
 * Lock DNS leaves the household's own DNS open, and FamilyFi never allows a connection.
 */
export type EntrySlot = {
  holder: "firewall" | "content" | "quarantine";
  windowKey: string;
  groupKey: string;
  /** The firewall policy kind the entry's policy is: what a firewall entry names. */
  firewallKind?: PlannedRulePolicy["kind"];
  naming?: { rule: NamedRule; index: number; websites: boolean } | { lockDns: LockDnsPart; workarounds: boolean };
  /** Lock DNS's parts: the household's own DNS addresses, left open. */
  leaveOpen?: string[];
};

export type CompiledEntry = Entry & { slot: EntrySlot };

export type CompileInput = {
  /** The rules as saved, with their pause, built-in and lifted groups worked out (`reconciliation.ts`). */
  rules: readonly PlanRule[];
  itemLifts?: readonly ItemLift[];
  now: Date;
  timezone: string;
  groups: readonly PlanRuleGroup[];
  devices: readonly PlanRuleDevice[];
  lockDnsExemptions?: LockDnsExemptions;
  familyfiMac?: string | null;
  categoryWebsites?: CategoryWebsites;
  /** Quarantine's switch. */
  quarantineEnforced: boolean;
  /** The built-in quarantine rule is paused: its entries are off. */
  quarantinePaused: boolean;
  reason: (ruleId: string) => Reason;
};

type Window = { id: string; name: string; schedule: FilterSchedule };

function ruleWindows(rule: PlanRule, blocks: LockDnsTargets, timezone: string): Window[] {
  if (blocksWorkarounds(rule)) {
    const list: Record<LockDnsPart, keyof LockDnsTargets | null> = { ports: null, addresses: "ipv4", "addresses-v6": "ipv6", names: "hosts", "private-relay": null };
    return lockDnsParts(Boolean(rule.blockPrivateRelay))
      .filter((part) => list[part] === null || blocks[list[part]!].length > 0)
      .map((part) => ({ id: part, name: "", schedule: { kind: "always" } }));
  }
  if (rule.mode === "always") return [{ id: ALWAYS_WINDOW, name: "", schedule: { kind: "always" } }];
  return [...rule.windows]
    .sort((a, b) => a.position - b.position)
    .map((window) => ({ id: window.id, name: window.name, schedule: { kind: "window", days: [...window.days], start: window.start, end: window.end, timezone } }));
}

export type Value = { kind: Entry["kind"]; value: string; effect: "block" | "allow" };

function lockDnsValues(part: LockDnsPart, blocks: LockDnsTargets): Value[] {
  const block = (kind: Entry["kind"]) => (value: string) => ({ kind, value, effect: "block" as const });
  switch (part) {
    case "ports":
      return DNS_PORTS.map((port) => block("port")(String(port)));
    case "addresses":
      return blocks.ipv4.map(block("address"));
    case "addresses-v6":
      return blocks.ipv6.map(block("address"));
    case "names":
      return blocks.hosts.map(block("domain"));
    case "private-relay":
      return PRIVATE_RELAY_HOSTS.map(block("domain"));
  }
}

/** What one firewall part blocks. A part naming nothing still has its policy today, so it keeps one empty entry. */
function firewallValues(rule: PlanRule & { kind: PlannedRulePolicy["kind"] }): Value[] {
  const block = (kind: Entry["kind"]) => (value: string) => ({ kind, value, effect: "block" as const });
  let values: Value[];
  if (rule.countries?.length) values = rule.countries.map(block("country"));
  else if (rule.kind === "internet") return [{ kind: "everything", value: "", effect: "block" }];
  else if (rule.kind === "category") values = rule.targetIds.map((id) => block("catalog")(`${UNIFI_CATEGORY_PREFIX}${id}`));
  else if (rule.kind === "app") values = rule.targetIds.map((id) => block("catalog")(`${UNIFI_APP_PREFIX}${id}`));
  else values = rule.domains.map(block("domain"));
  if (values.length) return values;
  return [{ kind: rule.countries?.length ? "country" : rule.kind === "domain" ? "domain" : "catalog", value: "", effect: "block" }];
}

/** One entry from what it is and where it sits; throws on a connection allow. */
export function toEntry(common: Omit<CompiledEntry, "kind" | "value" | "effect">, value: Value): CompiledEntry {
  const key = `${common.key}|${value.kind}:${value.value}`;
  if (value.kind === "domain" || value.kind === "catalog") return { ...common, key, kind: value.kind, value: value.value, effect: value.effect } satisfies NameEntry & { slot: EntrySlot };
  if (value.effect !== "block") throw new Error(`A connection entry can only block: ${key} asks to allow.`);
  return { ...common, key, kind: value.kind, ...(value.value ? { value: value.value } : {}), effect: "block" } satisfies ConnectionEntry & { slot: EntrySlot };
}

/** A target as one string: its kind and id. */
export function targetKey(target: Target): string {
  if (target.kind === "group") return target.group.id;
  if (target.kind === "network") return `network:${target.networkId}`;
  if (target.kind === "device") return `device:${target.device.id}`;
  return "household";
}

/** Every rule and quarantine as entries. */
export function compileEntries(input: CompileInput): CompiledEntry[] {
  const groups = new Set(input.groups.map((group) => group.id));
  const blocks = lockDnsTargets(input.lockDnsExemptions);
  const rules = subtractItemLifts([...input.rules], input.itemLifts ?? [], input.now);
  // A group target names its devices on managed networks only; the provider still works out which are out of view.
  const groupDevices = (groupId: string) =>
    input.devices
      .filter((device) => device.groupId === groupId && device.assignment === AssignmentState.assigned && device.mac && device.mac !== input.familyfiMac && device.inScope !== false)
      .map((device) => ({ id: device.mac, mac: device.mac }));
  const groupTarget = (id: string): Target => ({ kind: "group", group: { id, devices: groupDevices(id), networkIds: [] } satisfies GroupRef });
  const out: CompiledEntry[] = [];

  for (const source of rules) {
    // Firewall policies: one per window per part, for each group the rule covers or each of its networks.
    for (const { rule, part } of firewallParts(source)) {
      // A group's pause block rule compiles only while the group is paused (core state, issue 618).
      if (!ruleHasEntries(rule)) continue;
      if (rule.scope === "network" && rule.kind === "internet") continue;
      const windows = ruleWindows(rule, blocks, input.timezone);
      const lockDns = blocksWorkarounds(rule);
      const targets: { target: Target; groupKey: string; on: boolean }[] =
        rule.scope === "network"
          ? [...new Set(rule.networkIds)].map((networkId) => ({ target: { kind: "network", networkId }, groupKey: NETWORK_GROUP_KEY, on: ruleOn(rule) }))
          : [...new Set(rule.groupIds)]
              .filter((id) => groups.has(id))
              .map((id) => ({ target: groupTarget(id), groupKey: id, on: ruleOnForGroup(rule, id) }));
      const naming = { id: rule.id, name: rule.name, useGeneratedName: rule.useGeneratedName, mode: rule.mode, windows: rule.mode === "always" ? [] : windows.map((window) => ({ name: window.name })) };
      const websites = lockDns || rule.countries?.length || rule.kind !== "category" ? [] : ruleCategoryWebsites(rule, input.categoryWebsites ?? {});
      for (const { target, groupKey, on } of targets) {
        windows.forEach((window, index) => {
          const windowKey = window.id + part;
          const common = {
            ruleId: rule.id,
            name: rule.name,
            target,
            state: on ? ("on" as const) : ("off" as const),
            schedule: window.schedule,
            reason: input.reason(rule.id),
          };
          const slot: EntrySlot = {
            holder: "firewall",
            windowKey,
            groupKey,
            firewallKind: rule.kind,
            naming: lockDns ? { lockDns: window.id as LockDnsPart, workarounds: rule.id === PROTECTIONS_RULE_ID } : { rule: naming, index, websites: false },
            ...(lockDns ? { leaveOpen: blocks.allowed } : {}),
          };
          const values = lockDns ? lockDnsValues(window.id as LockDnsPart, blocks) : firewallValues(rule);
          for (const value of values) out.push(toEntry({ ...common, key: `${rule.id}:${windowKey}|${targetKey(target)}`, slot }, value));
          // The websites the gateway's categories miss go beside a category policy: same devices, window, pause and lifts.
          const sitesKey = `${windowKey}${WEBSITES_WINDOW_SUFFIX}`;
          const sitesSlot: EntrySlot = { holder: "firewall", windowKey: sitesKey, groupKey, firewallKind: "domain", naming: { rule: naming, index, websites: true } };
          for (const site of websites) out.push(toEntry({ ...common, key: `${rule.id}:${sitesKey}|${targetKey(target)}`, slot: sitesSlot }, { kind: "domain", value: site, effect: "block" }));
        });
      }
    }

    // A filter rule's content picks and allowed websites: the gateway's content filter.
    if (source.kind !== "filter" || source.system) continue;
    const parts = ruleParts(source);
    const picks = parts.content.filter((pick) => pick !== WORKAROUNDS_PICK);
    if (!picks.length && !parts.allow.length) continue;
    const windows = ruleWindows({ ...source, id: "", picks: [] }, blocks, input.timezone);
    const targets: { target: Target; groupKey: string }[] =
      source.scope === "network"
        ? [...new Set(source.networkIds)].map((networkId) => ({ target: { kind: "network", networkId }, groupKey: NETWORK_GROUP_KEY }))
        : [...new Set(source.groupIds)].sort().map((id) => ({ target: groupTarget(id), groupKey: id }));
    for (const { target, groupKey } of targets) {
      const on = groupKey === NETWORK_GROUP_KEY ? ruleOn(source) : ruleOnForGroup(source, groupKey);
      for (const window of windows) {
        const windowKey = `${window.id}${CONTENT_SUFFIX}`;
        const common = {
          ruleId: source.id,
          name: source.name,
          target,
          state: on ? ("on" as const) : ("off" as const),
          schedule: window.schedule,
          reason: input.reason(source.id),
          key: `${source.id}:${windowKey}|${targetKey(target)}`,
          slot: { holder: "content" as const, windowKey, groupKey },
        };
        for (const pick of picks) out.push(toEntry(common, { kind: "catalog", value: pick, effect: "block" }));
        for (const site of parts.allow) out.push(toEntry(common, { kind: "domain", value: site, effect: "allow" }));
      }
    }
  }

  // Quarantine: every device in no group (or a group that is gone), never the computer FamilyFi runs on.
  for (const device of input.devices) {
    if (input.familyfiMac && device.mac === input.familyfiMac) continue;
    const quarantined = device.assignment === AssignmentState.quarantined || !device.groupId || !groups.has(device.groupId);
    if (!quarantined || device.inScope === false) continue;
    const target: Target = { kind: "device", device: { id: device.mac, mac: device.mac } };
    out.push(
      toEntry(
        {
          ruleId: QUARANTINE_RULE_ID,
          name: "Quarantine",
          target,
          state: quarantineOn(input.quarantineEnforced, input.quarantinePaused) ? "on" : "off",
          schedule: { kind: "always" },
          reason: input.reason(QUARANTINE_RULE_ID),
          key: `${QUARANTINE_RULE_ID}:${ALWAYS_WINDOW}|${targetKey(target)}`,
          slot: { holder: "quarantine", windowKey: ALWAYS_WINDOW, groupKey: QUARANTINE_GROUP_KEY },
        },
        { kind: "everything", value: "", effect: "block" },
      ),
    );
  }
  return out;
}
