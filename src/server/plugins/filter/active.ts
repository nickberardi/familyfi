/**
 * The filter plugins a household can choose, and the one it uses. The one place the core names a
 * plugin. A household uses one plugin at a time: UniFi Network unless it chose CyberSecure
 * (`Household.contentFilterPlugin`, null for UniFi Network).
 */
import type { Prisma } from "@prisma/client";
import { say, type Message } from "@/i18n/message";
import { prisma } from "../../db";
import { currentHouseholdId } from "../../household-context";
import { MessageError } from "../../message-error";
import { clearPluginScope, pluginScopes, pluginStore } from "../../plugin-values";
import { UnifiHttpError } from "../../unifi/errors";
import type { FirewallPolicyWrite } from "../../unifi/types";
import { CYBERSECURE_PLUGIN, CYBERSECURE_SPEC } from "./cybersecure";
import type { FilterItem, FilterPlugin, FilterPluginOffer, FilterValue, Rule, RulePolicyProblem } from "./plugin";
import { UNIFI_PLUGIN, UNIFI_SPEC } from "./unifi";
import { gatewayItem, gatewayProblems, GatewayFilterPlugin, gatewayScope, type GatewaySpec, type UnifiCatalog, type UnifiFilterClient, type UnifiFilterObject } from "./unifi-content";
import { keepFirewallPolicies, POLICY_PREFIX, type UnifiPolicyObject, type UnifiSite } from "./unifi-firewall";

export type { UnifiSite as FilterSite } from "./unifi-firewall";

/** The plugins a household can choose. Both use the UniFi gateway and keep the same records, so a
 *  household hands its policies from one to the other by renaming its rows. */
export const FILTER_PLUGINS = [UNIFI_PLUGIN, CYBERSECURE_PLUGIN] as const;
export type FilterPluginName = (typeof FILTER_PLUGINS)[number];

/** The plugin of a household that never chose one. */
export const DEFAULT_FILTER_PLUGIN: FilterPluginName = UNIFI_PLUGIN;

const SPECS: Record<FilterPluginName, GatewaySpec> = { [UNIFI_PLUGIN]: UNIFI_SPEC, [CYBERSECURE_PLUGIN]: CYBERSECURE_SPEC };

export function isFilterPluginName(value: unknown): value is FilterPluginName {
  return typeof value === "string" && (FILTER_PLUGINS as readonly string[]).includes(value);
}

/** The plugin a household uses. A stored name FamilyFi doesn't know reads as the default. */
export function filterPluginName(household: { contentFilterPlugin: string | null }): FilterPluginName {
  return isFilterPluginName(household.contentFilterPlugin) ? household.contentFilterPlugin : DEFAULT_FILTER_PLUGIN;
}

/** The plugin the current household uses, read from the database. */
export async function activeFilterPluginName(): Promise<FilterPluginName> {
  const household = await prisma().household.findUnique({ where: { id: currentHouseholdId() }, select: { contentFilterPlugin: true } });
  return filterPluginName({ contentFilterPlugin: household?.contentFilterPlugin ?? null });
}

/**
 * The plugin the current household uses, read in a transaction that writes its rows. It locks the
 * household's row, so a switch and a save of a rule's selections never interleave: a selection is
 * always written under the name the switch leaves.
 */
export async function lockedFilterPluginName(tx: Prisma.TransactionClient): Promise<FilterPluginName> {
  const rows = await tx.$queryRaw<{ contentFilterPlugin: string | null }[]>`SELECT "contentFilterPlugin" FROM "Household" WHERE "id" = ${currentHouseholdId()} FOR UPDATE`; // not shown: a database query
  return filterPluginName({ contentFilterPlugin: rows[0]?.contentFilterPlugin ?? null });
}

/** A plugin's fixed items: what it offers before the gateway's own lists are read. */
export function filterOffer(name: FilterPluginName): FilterPluginOffer {
  return SPECS[name].offer;
}

/** The item an id stands for in a plugin, or null when that plugin has none by that id. */
export function filterItem(id: string, name: FilterPluginName): FilterItem | null {
  return gatewayItem(SPECS[name], id);
}

/** The item an id stands for in any plugin, the household's first. Null when no plugin knows it. */
export function anyFilterItem(id: string, name: FilterPluginName): FilterItem | null {
  return filterItem(id, name) ?? FILTER_PLUGINS.map((other) => filterItem(id, other)).find((item) => item !== null) ?? null;
}

/**
 * The selections a plugin doesn't offer but another plugin does: kept on the rule, shown as not
 * offered, and never sent to the gateway. An id no plugin knows is not one of them, so the offer's
 * check still refuses it.
 */
export function notOfferedIds(values: Record<string, FilterValue>, name: FilterPluginName): string[] {
  return Object.keys(values)
    .filter((id) => filterItem(id, name) === null && FILTER_PLUGINS.some((other) => other !== name && filterItem(id, other) !== null))
    .sort();
}

/** The problems a plugin's offer and the gateway have with a filter. */
export function filterCheck(rule: Rule, name: FilterPluginName): RulePolicyProblem[] {
  return gatewayProblems(SPECS[name], rule);
}

/** A plugin for a household's console and site, keeping its records under its own name. */
export function filterPlugin(input: {
  name: FilterPluginName;
  client: UnifiFilterClient;
  connectionIdentity: string;
  siteId: string;
  site?: UnifiSite;
  catalog?: UnifiCatalog;
  explain?: (error: unknown) => Message | string;
  /** Throws once another pass holds the reconcile lock: asked before each write. */
  stillHeld?: () => void;
  /** The plugin whose records it reads, when they aren't its own yet: a switch's preview. Writes nothing then. */
  recordsOf?: FilterPluginName;
}): FilterPlugin {
  return new GatewayFilterPlugin(SPECS[input.name], {
    client: input.client,
    siteId: input.siteId,
    site: input.site,
    catalog: input.catalog,
    explain: input.explain,
    stillHeld: input.stillHeld,
    store: pluginStore({ plugin: input.recordsOf ?? input.name, scope: gatewayScope(input.connectionIdentity, input.siteId) }),
  });
}

/** What the household's plugin made on a console and site, as it recorded it: content filtering policies and firewall policies. */
export async function filterObjects(
  connectionIdentity: string,
  siteId: string,
): Promise<{ key: string; ruleId: string; externalId: string | null; error: string | null; firewall: boolean; drift: unknown | null; driftSeenAt: string | null }[]> {
  const store = pluginStore({ plugin: await activeFilterPluginName(), scope: gatewayScope(connectionIdentity, siteId) });
  const content = await store.list<UnifiFilterObject>("object:");
  const firewall = await store.list<UnifiPolicyObject>(POLICY_PREFIX);
  return [
    ...content.map((row) => ({ key: row.key, ruleId: row.value.ruleId, externalId: row.value.externalId, error: row.value.error, firewall: false, drift: null, driftSeenAt: null })),
    ...firewall.map((row) => ({
      key: row.key.slice(POLICY_PREFIX.length),
      ruleId: row.value.ruleId,
      externalId: row.value.externalId,
      error: row.value.error,
      firewall: true,
      drift: row.value.drift,
      driftSeenAt: row.value.driftSeenAt,
    })),
  ];
}

/** The firewall policies the household's plugin claims on a console and site: the ids it recorded, and the creates it still waits on. */
export async function filterPolicyClaims(connectionIdentity: string, siteId: string): Promise<{ ids: Set<string>; pending: FirewallPolicyWrite[] }> {
  const rows = await pluginStore({ plugin: await activeFilterPluginName(), scope: gatewayScope(connectionIdentity, siteId) }).list<UnifiPolicyObject>(POLICY_PREFIX);
  return {
    ids: new Set(rows.flatMap((row) => row.value.externalId ?? [])),
    pending: rows.flatMap((row) => (row.value.externalId === null && row.value.pending ? [row.value.pending.write] : [])),
  };
}

/**
 * The content filtering policies the household's plugin recorded for a console and site, and for
 * each create whose answer never came, the policies that were there before it: only one of those
 * can be a leftover while it waits.
 */
export async function contentFilterClaims(connectionIdentity: string, siteId: string): Promise<{ ids: Set<string>; unanswered: Set<string>[] }> {
  const rows = await pluginStore({ plugin: await activeFilterPluginName(), scope: gatewayScope(connectionIdentity, siteId) }).list<UnifiFilterObject>("object:");
  return {
    ids: new Set(rows.flatMap((row) => row.value.externalId ?? [])),
    unanswered: rows.flatMap((row) => (row.value.externalId === null && row.value.before ? [new Set(row.value.before)] : [])),
  };
}

/**
 * Deletes everything the household's plugin made on a console and site it is leaving, a policy made
 * by a create whose answer never came included. Throws when the gateway refuses.
 */
export async function removeFilterObjects(input: { client: UnifiFilterClient; connectionIdentity: string; siteId: string; stillHeld: () => void }): Promise<void> {
  const { client, connectionIdentity, siteId, stillHeld } = input;
  const name = await activeFilterPluginName();
  // First, and on its own, so trouble with content filtering never leaves the firewall policies there.
  const { failures } = await keepFirewallPolicies({
    client,
    siteId,
    stillHeld,
    store: pluginStore({ plugin: name, scope: gatewayScope(connectionIdentity, siteId) }),
    // With no rules nothing is planned, so the site's facts are never used.
    site: { destinationZoneId: "", zoneNames: {}, devices: [], networks: [], networkScope: { manageAllNetworks: true, managedNetworkIds: [] }, categoryWebsites: {}, familyfiMac: null },
    rules: [],
    refusedRuleIds: new Set(),
    write: true,
  });
  if (failures.length > 0) throw new MessageError(failures[0].error);
  await filterPlugin({
    name,
    connectionIdentity,
    siteId,
    stillHeld,
    // A console without content filtering holds none of its policies.
    client: Object.create(client, {
      listContentFilters: {
        value: (site: string) =>
          client.listContentFilters(site).catch((error: unknown) => {
            if (error instanceof UnifiHttpError && error.status === 404) return [];
            throw error;
          }),
      },
    }) as UnifiFilterClient,
  }).sync([]);
}

/** Removes every row the household's plugin keeps for a console, in every site, and returns the firewall policy ids they recorded. */
export async function forgetFilterObjects(connectionIdentity: string): Promise<string[]> {
  const plugin = await activeFilterPluginName();
  const ids: string[] = [];
  for (const scope of await pluginScopes(plugin, connectionIdentity + ":")) {
    const rows = await pluginStore({ plugin, scope }).list<UnifiPolicyObject>(POLICY_PREFIX);
    ids.push(...rows.flatMap((row) => row.value.externalId ?? []));
    await clearPluginScope(plugin, scope);
  }
  return ids;
}

/** Rows already under the name a switch would give them: a switch refuses rather than collide. */
export class FilterSwitchCollision extends MessageError {}

/**
 * Hands the household's filtering from one plugin to the other, in the caller's transaction: the
 * choice, every rule's selections and every record of what the plugin made on the gateway. The new
 * plugin then edits the same policies in place on the next sync. Nothing is copied or deleted.
 */
export async function switchFilterPlugin(tx: Prisma.TransactionClient, to: FilterPluginName): Promise<{ from: FilterPluginName; switched: boolean }> {
  const from = await lockedFilterPluginName(tx);
  if (from === to) return { from, switched: false };
  const houseId = currentHouseholdId();
  if ((await tx.pluginValue.count({ where: { houseId, plugin: to } })) > 0) {
    throw new FilterSwitchCollision(say("errors.filterServiceHasRecords", { service: SPECS[to].offer.name }));
  }
  await tx.pluginValue.updateMany({ where: { houseId, plugin: from }, data: { plugin: to } });
  await tx.household.update({ where: { id: houseId }, data: { contentFilterPlugin: to === DEFAULT_FILTER_PLUGIN ? null : to } });
  return { from, switched: true };
}
