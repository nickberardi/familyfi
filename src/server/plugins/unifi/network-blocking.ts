/**
 * Network blocking through a UniFi gateway's firewall (issue 618, issue 620 PR6): internet,
 * quarantine, pause block, countries, Block workarounds and Lock DNS. It plans compiled
 * `ConnectionEntry`s as firewall policies whose keys are today's `plannedKey`/`plannedRuleKey`, so
 * moving behind the interface recreates nothing on the gateway (`tests/unit/compile-entries.test.ts`).
 *
 * The sync pass reaches the UniFi firewall modules only through this file; their helpers are
 * re-exported below for the parts of the pass that still write `AppPolicy`/`RulePolicy` themselves.
 * Writes go through the UniFi plugin, which records every create before it is sent.
 */

import { PolicyObjectKind } from "@prisma/client";
import type { CompiledEntry, CompileInput } from "@/server/entries/compile";
import { compileEntries } from "@/server/entries/compile";
import type { FilterObject, PlannedPolicy, Reason, Refusal } from "@/server/filters/plugin";
import { FIREWALL_KIND, type UnifiFilterPlugin, type UnifiPlan, type UnifiPlannedPolicy } from "@/server/filters/plugins/unifi/plugin";
import { policyFingerprint } from "@/server/unifi/fingerprint";
import { internetBlockPolicy, toPolicyUpdate } from "@/server/unifi/payloads";
import type { PlannedPolicy as InternetPlannedPolicy } from "@/server/unifi/plan";
import { rulePolicyWrite } from "@/server/unifi/plan-rules";
import type { FirewallPolicy, FirewallPolicyWrite } from "@/server/unifi/types";
import type { ConnectionEntry, NetworkBlockingDeclaration, NetworkBlockingProvider } from "../interface";
import { planFirewallFromEntries, planQuarantineFromEntries, type EntryTopology } from "./plan-entries";

export { policyFingerprint, toPolicyUpdate };
export { planPolicies, plannedKey } from "@/server/unifi/plan";
export { plannedRuleKey } from "@/server/unifi/plan-rules";
export { mapClientsToZones, selectExternalZone } from "@/server/unifi/mapping";
export { lockDnsExemptionsOf, lockDnsOpenDns } from "@/server/unifi/lock-dns";
export { expireDeleteConfirmations, withPolicyOwnership } from "@/server/unifi/policy-ownership";
export type { EntryTopology };

/** The firewall write of an internet or quarantine policy, and its fingerprint. */
export function internetWrite(planned: InternetPlannedPolicy): { write: FirewallPolicyWrite; fingerprint: string } {
  const write = internetBlockPolicy({
    name: planned.name,
    sourceZoneId: planned.zoneId,
    destinationZoneId: planned.destinationZoneId,
    macAddresses: planned.macAddresses,
    enabled: planned.enabled,
  });
  return { write, fingerprint: policyFingerprint(write) };
}

const hasSlot = (entry: ConnectionEntry): entry is ConnectionEntry & CompiledEntry => "slot" in entry;

/**
 * What UniFi's firewall declares as a network blocking provider (issue 618): every connection kind,
 * for devices by MAC or whole networks. Its DNS settings are per network, so no per-group DNS.
 */
export const UNIFI_NETWORK_BLOCKING: NetworkBlockingDeclaration = {
  targets: ["device", "network"],
  deviceIdentity: ["mac"],
  schedules: true,
  state: true,
  writes: { perMinute: 120 },
  typicalApplySeconds: 20,
  entryKinds: ["everything", "address", "country", "port"],
  dnsSteering: "can_steer",
  perGroupDns: false,
};

export class UnifiNetworkBlocking implements NetworkBlockingProvider {
  constructor(
    /** Writes and the ownership record go through the UniFi plugin. */
    private readonly plugin: UnifiFilterPlugin,
    readonly topology: EntryTopology,
  ) {}

  /**
   * The firewall policies for rules' compiled entries, as the sync pass records them, beside the
   * rules whose policies stay while devices are out of view and the whole-network rules left with
   * no managed network.
   */
  planRules(entries: readonly CompiledEntry[]): Omit<UnifiPlan, "refused"> {
    const planned = planFirewallFromEntries(entries, this.topology);
    const policies = planned.policies.map((policy): UnifiPlannedPolicy => {
      const holders = entries.filter(
        (entry) => entry.slot.holder === "firewall" && entry.ruleId === policy.ruleId && entry.slot.windowKey === policy.windowKey && entry.slot.groupKey === policy.groupKey,
      );
      const body = rulePolicyWrite(policy) as unknown as Record<string, unknown>;
      return {
        key: policy.key,
        entryKeys: [...new Set(holders.map((entry) => entry.key))],
        kind: FIREWALL_KIND,
        name: policy.name,
        body,
        owned: Object.keys(body),
        reason: holders[0]!.reason,
        record: { ruleId: policy.ruleId, windowKey: policy.windowKey, zoneId: policy.zoneId, groupKey: policy.groupKey, objectKind: PolicyObjectKind.firewall },
        firewall: policy,
      };
    });
    return { policies, retainRuleIds: planned.retainRuleIds, orphanRuleIds: planned.orphanRuleIds };
  }

  /** Compiles the rules and plans their firewall policies (`planRules`). */
  compileRules(input: CompileInput): Omit<UnifiPlan, "refused"> {
    return this.planRules(compileEntries(input));
  }

  /** Pure: compiled entries as firewall and quarantine policies. An entry the compiler did not place is refused. */
  plan(entries: ConnectionEntry[]): { policies: PlannedPolicy[]; refused: Refusal[] } {
    const compiled = entries.filter(hasSlot);
    const refused: Refusal[] = entries
      .filter((entry) => !hasSlot(entry))
      .map((entry) => ({ entryKey: entry.key, code: "unsupported", text: "The UniFi firewall plans only entries FamilyFi compiled." }));
    const quarantine = planQuarantineFromEntries(compiled, this.topology).policies.map((planned): PlannedPolicy => {
      const body = internetWrite(planned).write as unknown as Record<string, unknown>;
      const holders = compiled.filter((entry) => entry.slot.holder === "quarantine");
      return { key: planned.key, entryKeys: holders.map((entry) => entry.key), kind: FIREWALL_KIND, name: planned.name, body, owned: Object.keys(body), reason: holders[0]!.reason };
    });
    return { policies: [...this.planRules(compiled).policies, ...quarantine], refused };
  }

  async list(): Promise<FilterObject[]> {
    return (await this.plugin.list()).filter((object) => object.kind === FIREWALL_KIND);
  }

  create(policy: PlannedPolicy): Promise<FilterObject> {
    return this.plugin.create(policy);
  }

  update(id: string, policy: PlannedPolicy): Promise<FilterObject> {
    return this.plugin.update(id, policy);
  }

  remove(id: string, reason: Reason): Promise<void> {
    return this.plugin.remove(id, reason, PolicyObjectKind.firewall);
  }

  /** Removes every firewall policy on record, and nothing else. */
  async deregister(reason: Reason): Promise<void> {
    const present = new Set((await this.list()).map((object) => object.id));
    for (const owned of await this.plugin.options.ownership.owned()) {
      if (owned.kind !== PolicyObjectKind.firewall || !present.has(owned.id)) continue;
      await this.plugin.remove(owned.id, reason, PolicyObjectKind.firewall);
    }
  }
}

/**
 * Whether a FamilyFi policy on the gateway names the computer FamilyFi runs on. Sync keeps a policy
 * it can't replan as it is; one that names this computer goes instead, so it never blocks it.
 */
export function policyNamesMac(policy: Pick<FirewallPolicy, "source"> | undefined, mac: string | null): boolean {
  if (!policy || !mac) return false;
  const macs = policy.source?.trafficFilter?.type === "MAC_ADDRESS" ? (policy.source.trafficFilter.macAddressFilter?.macAddresses ?? []) : [];
  return macs.some((item) => item.toLowerCase() === mac.toLowerCase());
}
