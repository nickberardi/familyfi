import { AssignmentState, type GroupKind, type RuleMode, type RuleScope } from "@prisma/client";
import { dpiCategoryItem } from "@/lib/filter-items";
import { lockDnsParts, lockDnsPolicyName, rulePolicyNames, websitesPolicyName, type LockDnsPart } from "@/lib/policy-names";
import { COUNTRIES_RULE_ID, LOCK_DNS_RULE_ID, ruleCategoryWebsites, type CategoryWebsites } from "@/lib/rules";
import { lockDnsTargets, type LockDnsExemptions, type LockDnsTargets } from "./lock-dns";
import { networkInScope, type NetworkScope } from "./scope";
import { toUnifiSchedule } from "./schedule-map";
import {
  dpiAppBlockPolicy,
  dpiAppNetworkBlockPolicy,
  dpiCategoryBlockPolicy,
  dpiCategoryNetworkBlockPolicy,
  domainBlockPolicy,
  internetBlockPolicy,
  lockDnsBlockPolicy,
  regionBlockPolicy,
} from "./payloads";
import type { FirewallPolicyWrite, UnifiFirewallSchedule } from "./types";

export type PlanRuleWindow = { id: string; position: number; name: string; days: number[]; start: string; end: string };

/** What one policy matches: everything, gateway categories, gateway apps, or websites. */
export type PolicyKind = "internet" | "category" | "app" | "domain";

export type PlanRule = {
  id: string;
  name: string;
  useGeneratedName: boolean;
  kind: PolicyKind;
  scope: RuleScope;
  groupIds: string[];
  networkIds: string[];
  targetIds: number[];
  domains: string[];
  /** Block countries' region codes: when set, the rule's policies block by region, not by its kind. */
  countries?: string[];
  /** Lock DNS also turns off iCloud Private Relay, as one more policy (experimental). */
  blockPrivateRelay?: boolean;
  enabled: boolean;
  /** A pause is active: the rule's policies stay, disabled, until it ends. */
  paused: boolean;
  /** A group's built-in pause rule: it has policies only while it is enabled or blocks a device on its own. */
  system: boolean;
  /** Groups the rule is lifted for alone: their devices leave its policies. */
  liftedGroupIds: string[];
  /** Devices the rule is lifted for alone: they leave its policies while the rest of their group stays. */
  liftedMacs: string[];
  /** Devices a group's built-in pause rule blocks on their own, whether or not the group is paused. */
  blockedMacs: string[];
  mode: RuleMode;
  windows: PlanRuleWindow[];
};

export type PlanRuleGroup = {
  id: string;
  kind: GroupKind;
};

export type PlanRuleDevice = {
  mac: string;
  assignment: AssignmentState;
  groupId: string | null;
  zoneId: string | null;
  inScope?: boolean;
};

export type PlanRuleNetwork = {
  id: string;
  name: string;
  zoneId: string | null;
};

/** The window a policy enforces, or this for an always-on rule's one policy. */
export const ALWAYS_WINDOW = "always";

export type PlannedRulePolicy = {
  key: string;
  ruleId: string;
  windowKey: string;
  zoneId: string;
  destinationZoneId: string;
  kind: PolicyKind;
  targetIds: number[];
  domains: string[];
  countries: string[];
  macAddresses: string[];
  networkIds: string[];
  sourceType: "MAC_ADDRESS" | "NETWORK";
  enabled: boolean;
  schedule?: UnifiFirewallSchedule;
  name: string;
  /** Set on the built-in Lock DNS rule's policies: which of its parts this one is. */
  lockDns?: LockDnsPart;
  /** And what it blocks, leaving out the household's own DNS. */
  lockDnsTargets?: LockDnsTargets;
};

/** A category rule's websites policy sits beside its category policy, keyed by the window with this. */
export const WEBSITES_WINDOW_SUFFIX = "+websites";

export function plannedRuleKey(ruleId: string, windowKey: string, zoneId: string): string {
  return `rule:${ruleId}:${windowKey}|${zoneId}`;
}

/**
 * Desired UniFi policies for every rule: one per window (or one for an always-on rule)
 * in each source zone its devices or networks are in. A rule covering several groups
 * puts all their devices in the same policy. A group or device the rule is lifted for
 * alone is left out of it; when that leaves no one, the policy stays with its devices but
 * disabled, so ending the lift does not create it again. A paused rule keeps every
 * policy the same way, disabled. A device blocked on its own is always in its group's
 * built-in pause rule, and is all that rule names while the group is not paused.
 */
export function planRulePolicies(input: {
  destinationZoneId: string;
  zoneNames?: Record<string, string>;
  groups: PlanRuleGroup[];
  devices: PlanRuleDevice[];
  networks?: PlanRuleNetwork[];
  networkScope?: NetworkScope;
  rules: PlanRule[];
  /** The household's own DNS, which Lock DNS leaves alone. */
  lockDnsExemptions?: LockDnsExemptions;
  /** The computer FamilyFi runs on, which no policy names by its MAC (src/server/familyfi-computer.ts). */
  familyfiMac?: string | null;
  /** Websites each curated slot blocks too, from the Categories page (`categoryWebsites`). */
  categoryWebsites?: CategoryWebsites;
}): { policies: PlannedRulePolicy[]; retainRuleIds: Set<string>; orphanRuleIds: Set<string> } {
  const groups = new Map(input.groups.map((group) => [group.id, group]));
  const networks = new Map((input.networks ?? []).map((network) => [network.id, network]));
  const networkScope = input.networkScope ?? { manageAllNetworks: true, managedNetworkIds: [] };
  const retainRuleIds = new Set<string>();
  const orphanRuleIds = new Set<string>();
  const policies: PlannedRulePolicy[] = [];
  const zoneName = (zoneId: string) => input.zoneNames?.[zoneId] ?? zoneId;
  const lockDnsBlocks = lockDnsTargets(input.lockDnsExemptions);

  for (const rule of input.rules) {
    const ownBlocksOnly = rule.system && !rule.enabled;
    if (ownBlocksOnly && rule.blockedMacs.length === 0) continue;
    const windows = ruleWindows(rule, lockDnsBlocks);
    if (windows.length === 0) continue;
    const buckets = new Map<string, { macs: string[]; live: string[]; networkIds: string[]; networkNames: string[] }>();
    const bucket = (zoneId: string) => {
      const found = buckets.get(zoneId) ?? { macs: [], live: [], networkIds: [], networkNames: [] };
      buckets.set(zoneId, found);
      return found;
    };

    const lockDns = rule.id === LOCK_DNS_RULE_ID;
    if (rule.scope === "network") {
      if (rule.kind === "internet") continue;
      const inScopeIds = [...new Set(rule.networkIds)].filter((id) => networkInScope(networkScope, id)).sort();
      if (inScopeIds.length === 0) {
        // Desired state still lists unmanaged-only networks → treat as orphan for Sync cleanup.
        // A built-in rule is never deleted: it just has no policies.
        if (rule.id !== LOCK_DNS_RULE_ID && rule.id !== COUNTRIES_RULE_ID) orphanRuleIds.add(rule.id);
        continue;
      }
      // Partial descope: still plan remaining managed nets; caller should prune DB.
      if (inScopeIds.length < rule.networkIds.length) retainRuleIds.add(rule.id);
      for (const networkId of inScopeIds) {
        const network = networks.get(networkId);
        if (!network?.zoneId) {
          retainRuleIds.add(rule.id);
          continue;
        }
        const found = bucket(network.zoneId);
        found.networkIds.push(networkId);
        found.networkNames.push(network.name);
      }
    } else {
      const covered = new Set(rule.groupIds.filter((id) => groups.has(id)));
      const devices = input.devices.filter(
        (device) =>
          device.groupId &&
          covered.has(device.groupId) &&
          device.assignment === AssignmentState.assigned &&
          device.mac &&
          device.mac !== input.familyfiMac &&
          (!ownBlocksOnly || rule.blockedMacs.includes(device.mac)),
      );
      // No devices left: the policies go, rather than keep blocking MACs that moved on.
      for (const device of devices) {
        if (device.inScope === false || !device.zoneId) {
          retainRuleIds.add(rule.id);
          continue;
        }
        const found = bucket(device.zoneId);
        found.macs.push(device.mac);
        const lifted = rule.liftedGroupIds.includes(device.groupId!) || rule.liftedMacs.includes(device.mac);
        // During a break in the group's pause, only the devices blocked on their own stay blocked.
        const live = rule.system ? rule.blockedMacs.includes(device.mac) || (!rule.paused && !lifted) : !lifted;
        if (live) found.live.push(device.mac);
      }
    }

    for (const [zoneId, found] of buckets) {
      const names = lockDns
        ? windows.map((window) => lockDnsPolicyName(window.id as LockDnsPart, zoneName(zoneId)))
        : rulePolicyNames(
            { ...rule, windows: rule.mode === "always" ? [] : windows.map((window) => ({ name: window.name })) },
            zoneName(zoneId),
          );
      const isNetwork = rule.scope === "network";
      if (isNetwork ? found.networkIds.length === 0 : found.macs.length === 0) continue;
      windows.forEach((window, index) => {
        const windowKey = window.id;
        policies.push({
          key: plannedRuleKey(rule.id, windowKey, zoneId),
          ruleId: rule.id,
          windowKey,
          zoneId,
          destinationZoneId: input.destinationZoneId,
          kind: rule.kind,
          targetIds: [...rule.targetIds],
          domains: [...rule.domains],
          countries: [...(rule.countries ?? [])],
          macAddresses: isNetwork ? [] : found.live.length ? found.live : found.macs,
          networkIds: isNetwork ? [...found.networkIds].sort() : [],
          sourceType: isNetwork ? "NETWORK" : "MAC_ADDRESS",
          enabled: rule.system ? found.live.length > 0 : rule.enabled && !rule.paused && (isNetwork || found.live.length > 0),
          schedule: window.schedule,
          name: names[index]!,
          ...(lockDns ? { lockDns: window.id as LockDnsPart, lockDnsTargets: lockDnsBlocks } : {}),
        });
      });
      // The websites the gateway's categories miss go with the rule: same devices, windows, pause and lifts.
      const websites = lockDns || rule.countries?.length || rule.kind !== "category" ? [] : ruleCategoryWebsites({ filterValues: Object.fromEntries(rule.targetIds.map((id) => [dpiCategoryItem(id), true])) }, input.categoryWebsites ?? {});
      if (websites.length === 0) continue;
      for (const planned of policies.filter((item) => item.ruleId === rule.id && item.zoneId === zoneId && item.kind === "category")) {
        const windowKey = `${planned.windowKey}${WEBSITES_WINDOW_SUFFIX}`;
        policies.push({
          ...planned,
          key: plannedRuleKey(rule.id, windowKey, zoneId),
          windowKey,
          kind: "domain",
          targetIds: [],
          domains: websites,
          name: websitesPolicyName(planned.name),
        });
      }
    }
  }

  return { policies, retainRuleIds, orphanRuleIds };
}

const LOCK_DNS_PART_LIST: Record<LockDnsPart, keyof LockDnsTargets | null> = {
  ports: null,
  addresses: "ipv4",
  "addresses-v6": "ipv6",
  names: "hosts",
  "private-relay": null,
};

function ruleWindows(rule: PlanRule, lockDnsBlocks: LockDnsTargets): { id: string; name: string; schedule?: UnifiFirewallSchedule }[] {
  // Lock DNS is always on, one policy per part, each keyed by the part where a window's id would be.
  // A part left with nothing to block, once the household's own DNS is out, has no policy.
  if (rule.id === LOCK_DNS_RULE_ID) {
    return lockDnsParts(Boolean(rule.blockPrivateRelay)).filter((part) => {
      const list = LOCK_DNS_PART_LIST[part];
      return list === null || lockDnsBlocks[list].length > 0;
    }).map((part) => ({ id: part, name: "" }));
  }
  if (rule.mode === "always") {
    // One unscheduled policy; for an internet rule, an allowance still takes a group out.
    return [{ id: ALWAYS_WINDOW, name: "" }];
  }
  return [...rule.windows]
    .sort((a, b) => a.position - b.position)
    .map((window) => ({
      id: window.id,
      name: window.name,
      schedule: toUnifiSchedule({ enabled: true, days: window.days, start: window.start, end: window.end }),
    }));
}

/** The full UniFi write for a planned rule policy. */
export function rulePolicyWrite(planned: PlannedRulePolicy): FirewallPolicyWrite {
  const common = {
    name: planned.name,
    sourceZoneId: planned.zoneId,
    destinationZoneId: planned.destinationZoneId,
    enabled: planned.enabled,
    schedule: planned.schedule,
  };
  const network = planned.sourceType === "NETWORK";
  const source = network ? { networkIds: planned.networkIds } : { macAddresses: planned.macAddresses };
  if (planned.lockDns) {
    return lockDnsBlockPolicy({ ...common, ...source, part: planned.lockDns, targets: planned.lockDnsTargets });
  }
  if (planned.countries.length > 0) return regionBlockPolicy({ ...common, ...source, regions: planned.countries });
  switch (planned.kind) {
    case "internet":
      return internetBlockPolicy({ ...common, macAddresses: planned.macAddresses });
    case "domain":
      return network
        ? domainBlockPolicy({ ...common, networkIds: planned.networkIds, domains: planned.domains })
        : domainBlockPolicy({ ...common, macAddresses: planned.macAddresses, domains: planned.domains });
    case "category":
      return network
        ? dpiCategoryNetworkBlockPolicy({ ...common, networkIds: planned.networkIds, applicationCategoryIds: planned.targetIds })
        : dpiCategoryBlockPolicy({ ...common, macAddresses: planned.macAddresses, applicationCategoryIds: planned.targetIds });
    case "app":
      return network
        ? dpiAppNetworkBlockPolicy({ ...common, networkIds: planned.networkIds, applicationIds: planned.targetIds })
        : dpiAppBlockPolicy({ ...common, macAddresses: planned.macAddresses, applicationIds: planned.targetIds });
  }
}
