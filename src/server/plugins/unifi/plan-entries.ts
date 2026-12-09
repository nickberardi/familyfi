/**
 * Compiled entries planned as UniFi objects, the way today's planners plan rules (issue 618). The
 * network blocking provider (`network-blocking.ts`) enforces rules' firewall policies from it; its
 * quarantine and content plans are compared with this pass's in shadow mode in `dev` and `test`.
 * The equivalence test holds it to the same keys and payloads as `planRulePolicies`,
 * `planPolicies` and `ruleContentEntries`.
 */

import { AssignmentState } from "@prisma/client";
import { rulePolicyNames, lockDnsPolicyName, websitesPolicyName } from "@/lib/policy-names";
import { COUNTRIES_RULE_ID, LOCK_DNS_RULE_ID, PROTECTIONS_RULE_ID } from "@/lib/rules";
import type { FilterEntry, GroupRef, Reason } from "../../filters/plugin";
import type { LockDnsTargets } from "@/server/entries/dns-exemptions";
import { quarantinePolicyName } from "../../unifi/names";
import type { PlannedPolicy } from "../../unifi/plan";
import { NETWORK_GROUP_KEY, plannedRuleKey, type PlannedRulePolicy, type PlanRuleDevice, type PlanRuleNetwork } from "../../unifi/plan-rules";
import { toUnifiSchedule } from "../../unifi/schedule-map";
import { networkInScope, type NetworkScope } from "../../unifi/scope";
import { compileEntries, targetKey, UNIFI_APP_PREFIX, UNIFI_CATEGORY_PREFIX, type CompiledEntry, type CompileInput } from "../../entries/compile";

export type EntryTopology = {
  destinationZoneId: string;
  zoneNames?: Record<string, string>;
  devices: readonly PlanRuleDevice[];
  networks?: readonly PlanRuleNetwork[];
  networkScope?: NetworkScope;
  familyfiMac?: string | null;
};

/** Entries of one holder, in order, grouped by rule, window and group: one object each, before zones. */
function slots(entries: readonly CompiledEntry[], holder: CompiledEntry["slot"]["holder"]): CompiledEntry[][] {
  const out = new Map<string, CompiledEntry[]>();
  for (const entry of entries) {
    if (entry.slot.holder !== holder) continue;
    const key = `${entry.ruleId}\u0000${entry.slot.windowKey}\u0000${entry.slot.groupKey}`;
    out.set(key, [...(out.get(key) ?? []), entry]);
  }
  return [...out.values()];
}

/** What an object names: its first target's entries, since every target of one object names the same. */
const named = (slot: readonly CompiledEntry[]) => slot.filter((entry) => targetKey(entry.target) === targetKey(slot[0]!.target));

const valuesOf = (entries: readonly CompiledEntry[], kind: CompiledEntry["kind"]) =>
  named(entries).filter((entry) => entry.kind === kind && entry.value).map((entry) => entry.value!);

const unique = <T>(items: readonly T[]) => [...new Set(items)];

/** The firewall policies `planRulePolicies` plans, from compiled entries. */
export function planFirewallFromEntries(
  entries: readonly CompiledEntry[],
  topology: EntryTopology,
): { policies: PlannedRulePolicy[]; retainRuleIds: Set<string>; orphanRuleIds: Set<string> } {
  const networks = new Map((topology.networks ?? []).map((network) => [network.id, network]));
  const scope = topology.networkScope ?? { manageAllNetworks: true, managedNetworkIds: [] };
  const zoneName = (zoneId: string) => topology.zoneNames?.[zoneId] ?? zoneId;
  const retainRuleIds = new Set<string>();
  const orphanRuleIds = new Set<string>();
  const policies: PlannedRulePolicy[] = [];

  for (const slot of slots(entries, "firewall")) {
    const first = slot[0]!;
    const { windowKey, groupKey, firewallKind, naming, leaveOpen } = first.slot;
    const ruleId = first.ruleId;
    const isNetwork = groupKey === NETWORK_GROUP_KEY;
    const buckets = new Map<string, { macs: string[]; networkIds: string[] }>();
    const bucket = (zoneId: string) => {
      const found = buckets.get(zoneId) ?? { macs: [], networkIds: [] };
      buckets.set(zoneId, found);
      return found;
    };
    if (isNetwork) {
      const all = unique(slot.flatMap((entry) => (entry.target.kind === "network" ? [entry.target.networkId] : [])));
      const inScope = all.filter((id) => networkInScope(scope, id)).sort();
      if (inScope.length === 0) {
        if (ruleId !== LOCK_DNS_RULE_ID && ruleId !== COUNTRIES_RULE_ID && ruleId !== PROTECTIONS_RULE_ID) orphanRuleIds.add(ruleId);
        continue;
      }
      if (inScope.length < all.length) retainRuleIds.add(ruleId);
      for (const id of inScope) {
        const network = networks.get(id);
        if (!network?.zoneId) retainRuleIds.add(ruleId);
        else bucket(network.zoneId).networkIds.push(id);
      }
    } else {
      const devices = topology.devices.filter(
        (device) => device.groupId === groupKey && device.assignment === AssignmentState.assigned && device.mac && device.mac !== topology.familyfiMac,
      );
      for (const device of devices) {
        if (device.inScope === false || !device.zoneId) retainRuleIds.add(ruleId);
        else bucket(device.zoneId).macs.push(device.mac);
      }
    }

    const catalog = valuesOf(slot, "catalog");
    const prefixed = (prefix: string) => catalog.filter((value) => value.startsWith(prefix)).map((value) => Number(value.slice(prefix.length)));
    const lockDnsTargets: LockDnsTargets | undefined =
      naming && "lockDns" in naming
        ? {
            allowed: [...(leaveOpen ?? [])],
            ipv4: naming.lockDns === "addresses" ? valuesOf(slot, "address") : [],
            ipv6: naming.lockDns === "addresses-v6" ? valuesOf(slot, "address") : [],
            hosts: naming.lockDns === "names" ? valuesOf(slot, "domain") : [],
          }
        : undefined;
    for (const [zoneId, found] of buckets) {
      if (isNetwork ? found.networkIds.length === 0 : found.macs.length === 0) continue;
      let name: string;
      if (naming && "lockDns" in naming) name = lockDnsPolicyName(naming.lockDns, zoneName(zoneId), naming.workarounds);
      else {
        const base = rulePolicyNames(naming!.rule, zoneName(zoneId))[naming!.index]!;
        name = naming!.websites ? websitesPolicyName(base) : base;
      }
      policies.push({
        key: plannedRuleKey(ruleId, windowKey, zoneId, groupKey),
        ruleId,
        windowKey,
        zoneId,
        groupKey,
        destinationZoneId: topology.destinationZoneId,
        kind: firewallKind!,
        targetIds: firewallKind === "app" ? prefixed(UNIFI_APP_PREFIX) : prefixed(UNIFI_CATEGORY_PREFIX),
        domains: lockDnsTargets ? [] : valuesOf(slot, "domain"),
        countries: valuesOf(slot, "country"),
        macAddresses: isNetwork ? [] : found.macs,
        networkIds: isNetwork ? [...found.networkIds].sort() : [],
        sourceType: isNetwork ? "NETWORK" : "MAC_ADDRESS",
        enabled: first.state === "on",
        schedule: first.schedule.kind === "window" ? toUnifiSchedule({ enabled: true, days: first.schedule.days, start: first.schedule.start, end: first.schedule.end }) : undefined,
        name,
        ...(lockDnsTargets && naming && "lockDns" in naming ? { lockDns: naming.lockDns, lockDnsTargets } : {}),
      });
    }
  }
  return { policies, retainRuleIds, orphanRuleIds };
}

/** The quarantine policies `planPolicies` plans, from compiled entries: one per zone. */
export function planQuarantineFromEntries(entries: readonly CompiledEntry[], topology: EntryTopology): { policies: PlannedPolicy[]; retainOwners: Set<string> } {
  const byMac = new Map(topology.devices.map((device) => [device.mac, device]));
  const retainOwners = new Set<string>();
  const buckets = new Map<string, { macs: string[]; on: boolean }>();
  for (const entry of entries) {
    if (entry.slot.holder !== "quarantine" || entry.target.kind !== "device") continue;
    const mac = entry.target.device.mac!;
    const zoneId = byMac.get(mac)?.zoneId;
    if (!zoneId) {
      retainOwners.add("quarantine");
      continue;
    }
    const found = buckets.get(zoneId) ?? { macs: [], on: entry.state === "on" };
    found.macs.push(mac);
    buckets.set(zoneId, found);
  }
  const policies = [...buckets].map(([zoneId, found]) => ({
    key: `quarantine|${zoneId}`,
    ownerScope: "quarantine" as const,
    groupId: null,
    zoneId,
    destinationZoneId: topology.destinationZoneId,
    macAddresses: found.macs,
    enabled: found.on,
    name: quarantinePolicyName(topology.zoneNames?.[zoneId] ?? zoneId),
  }));
  return { policies, retainOwners };
}

/** The content-filter entries `ruleContentEntries` gives, from compiled entries. */
export function contentEntriesFromEntries(entries: readonly CompiledEntry[], topology: EntryTopology): (FilterEntry & { content: { windowKey: string } })[] {
  const scope = topology.networkScope ?? { manageAllNetworks: true, managedNetworkIds: [] };
  return slots(entries, "content").map((slot) => {
    const first = slot[0]!;
    const { windowKey, groupKey } = first.slot;
    const group: GroupRef =
      groupKey === NETWORK_GROUP_KEY
        ? {
            id: NETWORK_GROUP_KEY,
            devices: [],
            networkIds: unique(slot.flatMap((entry) => (entry.target.kind === "network" ? [entry.target.networkId] : [])))
              .filter((id) => networkInScope(scope, id))
              .sort(),
          }
        : {
            id: groupKey,
            networkIds: [],
            devices: topology.devices
              .filter((device) => device.groupId === groupKey && device.assignment === AssignmentState.assigned && device.mac && device.mac !== topology.familyfiMac && device.inScope !== false)
              .map((device) => ({ id: device.mac, mac: device.mac })),
          };
    const reason: Reason = first.reason;
    return {
      key: plannedRuleKey(first.ruleId, windowKey, "", groupKey),
      ruleId: first.ruleId,
      group,
      name: first.name,
      what: {
        picks: named(slot).filter((entry) => entry.kind === "catalog").map((entry) => entry.value!),
        sites: { deny: [], allow: named(slot).filter((entry) => entry.kind === "domain" && entry.effect === "allow").map((entry) => entry.value!) },
      },
      state: first.state,
      schedule: first.schedule,
      reason,
      content: { windowKey },
    };
  });
}

/**
 * Shadow mode (issue 618, PR2): the keys compiled entries plan to, against the keys a sync pass
 * planned (firewall and quarantine). Null when they agree; otherwise what each side lacks, or the
 * error a compiler that threw gave, which never fails the pass.
 */
export function shadowDifference(input: CompileInput, topology: EntryTopology, planned: readonly string[]): { missing: string[]; extra: string[] } | { error: string } | null {
  try {
    const entries = compileEntries(input);
    const compiled = new Set([...planFirewallFromEntries(entries, topology).policies, ...planQuarantineFromEntries(entries, topology).policies].map((policy) => policy.key));
    const today = new Set(planned);
    const missing = [...today].filter((key) => !compiled.has(key));
    const extra = [...compiled].filter((key) => !today.has(key));
    return missing.length || extra.length ? { missing, extra } : null;
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
