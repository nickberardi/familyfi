/**
 * What the active content filter plugin offers the rule editor (`GET /api/v1/rules?catalog=true`):
 * its catalog, which the editor draws its sections from, and whether it holds a window itself. The
 * catalog is null while no gateway is set up, or when it can't be read: the editor then shows the
 * rule's picks without choices to add.
 */

import type { FilterCatalogItem } from "@/lib/filter-rules";
import { contentFilteringSettings } from "../plugins/settings";
import { prisma } from "../db";
import { currentHouseholdId } from "../household-context";
import { gatewayHosts, syncClient } from "../reconciliation";
import { connectionIdentity } from "../unifi/connection";
import type { RuleFilterPlugin } from "./plugin";
import { databaseOwnership, UnifiFilterPlugin } from "./plugins/unifi/plugin";

export async function filterCatalog(): Promise<{ catalog: FilterCatalogItem[] | null; filterSchedules: boolean }> {
  const household = await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
  if (household.connectionStatus === "unconfigured" || !household.unifiSiteId) return { catalog: null, filterSchedules: true };
  const plugin = new UnifiFilterPlugin({
    client: await syncClient(household),
    siteId: household.unifiSiteId,
    timezone: household.timezone,
    ownership: databaseOwnership({ connectionIdentity: connectionIdentity(household), siteId: household.unifiSiteId }),
    hosts: gatewayHosts(household),
    tier: (await contentFilteringSettings(household.id)).contentFilterTier,
  });
  return offerOf(plugin);
}

/** A plugin's offer: its catalog without apps and app categories, which the editor searches (`CatalogPicker`). */
export async function offerOf(plugin: Pick<RuleFilterPlugin, "catalog" | "capabilities">): Promise<{ catalog: FilterCatalogItem[] | null; filterSchedules: boolean }> {
  const filterSchedules = plugin.capabilities.policy.schedule;
  try {
    return { catalog: (await plugin.catalog()).filter((item) => !/^(dpi|app):/.test(item.key)), filterSchedules };
  } catch {
    return { catalog: null, filterSchedules };
  }
}
