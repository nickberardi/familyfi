/** The rules the household's filter plugin enforces: categories, apps, websites and content filtering. */
import { AssignmentState, RuleKind, RuleScope, type Device } from "@prisma/client";
import { prisma } from "../db";
import { deleteRuleFilterValues, ruleFilterRows } from "../plugin-values";
import { filterObjects, filterPlugin, filterPluginName } from "../plugins/filter/active";
import { pluginRules } from "../plugins/filter/plugin-rules";
import { syncErrorText } from "../unifi/explain";
import { networkInScope } from "../unifi/scope";
import type { GatewayState } from "./gateway-state";
import type { Pass } from "./pass";
import type { syncRulePolicies } from "./rule-policies";

/** Hands the filter rules to the plugin, then deletes the network rules with no managed network left. */
export async function syncFilterRules(
  { client, household, identity, siteId, cloud, stillHeld, failures }: Pass,
  { zones, networks, external, scope }: GatewayState,
  { devices, familyfiComputer, plannedRules, orphanRuleIds, websites }: { devices: Device[]; familyfiComputer: string | null } & Awaited<ReturnType<typeof syncRulePolicies>>,
) {
  // Filter rules are enforced by the filter plugin: every rule that blocks categories, apps or
  // websites, or asks for content filtering.
  const filterRules = plannedRules.filter((rule) => rule.kind === RuleKind.filter);
  // The household's plugin, as the pass began: a switch waits for the pass, so it can't change meanwhile.
  const plugin = filterPluginName(household);
  const rows = await ruleFilterRows(plugin, filterRules.map((rule) => rule.id));
  const valuesOf = (ruleId: string) => Object.fromEntries(Object.entries(rows.get(ruleId) ?? {}).map(([key, row]) => [key, row.value]));
  stillHeld();
  try {
    const outcomes = await filterPlugin({
      name: plugin,
      client,
      connectionIdentity: identity,
      siteId,
      explain: (error) => syncErrorText(error, cloud),
      stillHeld,
      site: {
        destinationZoneId: external.id,
        zoneNames: Object.fromEntries(zones.map((zone) => [zone.id, zone.name])),
        devices: devices.flatMap((device) =>
          device.assignment === AssignmentState.assigned && device.groupId && device.mac && device.mac !== familyfiComputer
            ? [{ mac: device.mac, groupId: device.groupId, zoneId: device.zoneId, inScope: networkInScope(scope, device.networkId) }]
            : [],
        ),
        networks: networks.map((network) => ({ id: network.id, name: network.name, zoneId: network.zoneId ?? null })),
        networkScope: scope,
        categoryWebsites: websites,
        familyfiMac: familyfiComputer,
      },
    }).sync(
      pluginRules({
        plugin,
        rules: filterRules.map((rule) => ({ ...rule, rows: rows.get(rule.id) ?? {}, values: valuesOf(rule.id) })),
        devices: devices.map((device) => ({ ...device, inScope: networkInScope(scope, device.networkId) })),
        familyfiMac: familyfiComputer,
      }),
    );
    for (const outcome of outcomes) {
      if (outcome.error === null) continue;
      failures.count += 1;
      failures.errors.push(outcome.error);
    }
  } catch (error) {
    stillHeld();
    failures.count += 1;
    failures.note(error);
  }

  // Sync cleanup: network rules with no remaining managed network ids leave no silent orphans.
  for (const rule of filterRules) {
    if (rule.scope === RuleScope.network && !rule.networkIds.some((id) => networkInScope(scope, id))) orphanRuleIds.add(rule.id);
  }
  const kept = new Set((await filterObjects(identity, siteId)).map((object) => object.ruleId));
  for (const orphanId of orphanRuleIds) {
    const remaining = await prisma().rulePolicy.count({ where: { ruleId: orphanId } });
    if (remaining === 0 && !kept.has(orphanId)) {
      await prisma()
        .$transaction(async (tx) => {
          await tx.rule.delete({ where: { id: orphanId } });
          await deleteRuleFilterValues(tx, orphanId);
        })
        .catch(() => undefined); // coverage-exempt: the rule was deleted meanwhile, which leaves nothing to clean up
    }
  }
}
