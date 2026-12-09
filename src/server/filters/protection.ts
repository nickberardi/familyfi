/**
 * Protection status: whether a group's lookups reach the filtering service, from the plugin's
 * `status()` and `observe()`. Only `observed` is protected; FamilyFi never reports a group it could
 * not look at as protected.
 */

import type { GroupRef, RuleFilterPlugin, ServiceStatus } from "./plugin";

export type Protection = "observed" | "not_observed" | "unknown";

/** Each group's protection, by id. A service that isn't ok, or an `observe` that throws, leaves a group unknown. */
export async function observeGroups(plugin: Pick<RuleFilterPlugin, "status" | "observe">, groups: readonly GroupRef[], status?: ServiceStatus): Promise<Map<string, Protection>> {
  const ok = (status ?? (await plugin.status())).kind === "ok";
  const verdicts = await Promise.all(groups.map(async (group) => (ok ? await plugin.observe(group).catch((): Protection => "unknown") : "unknown")));
  return new Map(groups.map((group, index) => [group.id, verdicts[index]!]));
}

/** The groups that are not protected now, by name: everything but `observed`. */
export function unprotectedNames(groups: readonly { name: string; protection: Protection }[]): string[] {
  return groups.filter((group) => group.protection !== "observed").map((group) => group.name);
}
