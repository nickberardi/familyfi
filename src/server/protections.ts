/**
 * Household protections in the sync pass (`reconcileOnce`): who it covers, and the handover from
 * the Lock DNS rule to its Block workarounds pick. Pure, so each step of the handover is tested.
 *
 * The handover is create, then delete. A household upgrading with Lock DNS on gets protections with
 * Block workarounds for the same groups (`ensureProtectionsRule`). The next pass plans both rules,
 * so protections' policies are created while Lock DNS's stay. Only a pass that finds every one of
 * protections' Block workarounds policies already on the gateway drops Lock DNS's, and the Lock DNS
 * rule goes once none of its policies is left. No pass in between plans neither.
 */

import { PROTECTIONS_RULE_ID } from "@/lib/rules";
import { blocksWorkarounds } from "./unifi/plan-rules";

type CoveredRule = { id: string; scope: "group" | "network"; groupIds: string[]; networkIds: string[]; picks?: string[]; enabled: boolean };

/** Household protections naming no group covers every group, the ones added later too; every other rule is as it is. */
export function withProtectionsGroups<T extends CoveredRule>(rules: readonly T[], groupIds: readonly string[]): T[] {
  return rules.map((rule) => (rule.id === PROTECTIONS_RULE_ID && rule.scope === "group" && rule.groupIds.length === 0 ? { ...rule, groupIds: [...groupIds] } : rule));
}

/**
 * The groups and networks whose DNS Block workarounds (or Lock DNS, until the handover) leaves open:
 * every group either rule covers while it is on, and on whole networks the groups with a device there.
 */
export function workaroundsCoverage(
  rules: readonly CoveredRule[],
  devices: readonly { groupId: string | null; networkId: string | null }[],
): { groupIds: Set<string>; covers: boolean } {
  const groupIds = new Set<string>();
  let covers = false;
  for (const rule of rules) {
    if (!rule.enabled || !blocksWorkarounds(rule)) continue;
    if (rule.scope === "network") {
      const networks = new Set(rule.networkIds);
      covers ||= networks.size > 0;
      for (const device of devices) if (device.groupId && device.networkId && networks.has(device.networkId)) groupIds.add(device.groupId);
    } else {
      covers ||= rule.groupIds.length > 0;
      for (const id of rule.groupIds) groupIds.add(id);
    }
  }
  return { groupIds, covers };
}

/**
 * Whether Household protections has taken Lock DNS's policies over, so this pass may drop them: Lock
 * DNS is off, protections no longer blocks workarounds (the parent took it out), or every Block
 * workarounds policy protections plans was already on the gateway when the pass began, with no error.
 * A policy created this pass counts only from the next one.
 */
export function lockDnsHandedOver(input: {
  lockDns: { enabled: boolean } | undefined;
  protections: { enabled: boolean; picks?: string[] } | undefined;
  /** Protections' planned Block workarounds policies, by key. */
  planned: readonly string[];
  /** What FamilyFi recorded at the start of the pass, by key. */
  recorded: ReadonlyMap<string, { unifiPolicyId: string | null; lastError: string | null }>;
  onGateway: ReadonlySet<string>;
}): boolean {
  // Nothing to hand over, or no protections yet to take it.
  if (!input.lockDns || !input.protections) return false;
  if (!input.lockDns.enabled) return true;
  if (!input.protections.enabled || !blocksWorkarounds({ id: PROTECTIONS_RULE_ID, picks: input.protections.picks })) return true;
  return input.planned.every((key) => {
    const row = input.recorded.get(key);
    return Boolean(row?.unifiPolicyId && !row.lastError && input.onGateway.has(row.unifiPolicyId));
  });
}
