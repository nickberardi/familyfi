/**
 * Each group's protection, kept on the group for the API, and what an outage leaves unprotected for
 * the sync alerts. FamilyFi only reads here: it never changes the household's DNS, DHCP or NAT.
 */

import { AssignmentState, type GroupProtection } from "@prisma/client";
import { prisma } from "./db";
import type { RuleFilterPlugin, ServiceStatus } from "./filters/plugin";
import { observeGroups, unprotectedNames } from "./filters/protection";
import type { SetupDeclarations } from "./plugins/limits";
import { groupDnsSteering, steeredProtection } from "./plugins/steering";

/** What the sync alert says about an outage: the service's status and the groups now unprotected. */
export type SyncTrouble = { status?: Exclude<ServiceStatus["kind"], "ok">; groups: string[] };

/** A pass that reached the service records what it observed for each group. */
export async function recordProtection(
  plugin: Pick<RuleFilterPlugin, "status" | "observe">,
  groups: readonly { id: string; protection: GroupProtection; dohOverrideUrl: string | null }[],
  devices: readonly { id: string; mac: string; groupId: string | null; assignment: AssignmentState }[],
  setup?: SetupDeclarations,
): Promise<void> {
  const refs = groups.map((group) => ({
    id: group.id,
    devices: devices.filter((device) => device.groupId === group.id && device.assignment === AssignmentState.assigned).map(({ id, mac }) => ({ id, mac })),
    networkIds: [],
  }));
  const found = await observeGroups(plugin, refs);
  for (const group of groups) {
    // A group whose DNS nothing steers to a filter that answers DNS can't be called protected.
    const protection = steeredProtection(found.get(group.id)!, setup && groupDnsSteering(setup, group));
    if (protection !== group.protection) await prisma().group.update({ where: { id: group.id }, data: { protection } });
  }
}

/**
 * A pass that failed: no group can be called protected until one succeeds, so each is unknown, and
 * the service's own status, when it can say, tells the alert why.
 */
export async function protectionLost(plugin: RuleFilterPlugin | null): Promise<SyncTrouble> {
  const status = plugin ? await plugin.status().catch(() => null) : null;
  await prisma().group.updateMany({ where: { protection: { not: "unknown" } }, data: { protection: "unknown" } });
  const groups = await prisma().group.findMany({ select: { name: true, protection: true }, orderBy: [{ createdAt: "asc" }, { name: "asc" }] });
  return { ...(status && status.kind !== "ok" ? { status: status.kind } : {}), groups: unprotectedNames(groups) };
}
