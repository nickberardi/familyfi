/** The filter plugin this server uses. The one place the core names a plugin. */
import { pluginStore } from "../../plugin-values";
import type { FilterItem, FilterPlugin, Rule, RulePolicyProblem } from "./plugin";
import { UNIFI_PLUGIN, UnifiFilterPlugin, unifiItem, unifiProblems, unifiScope, type UnifiCatalog, type UnifiFilterClient, type UnifiFilterObject } from "./unifi";
import { POLICY_PREFIX, type UnifiPolicyObject, type UnifiSite } from "./unifi-firewall";

export type { UnifiSite as FilterSite } from "./unifi-firewall";

export { UNIFI_PLUGIN as FILTER_PLUGIN, UNIFI_FILTER_OFFER as FILTER_OFFER } from "./unifi";

/** The problems the offer and the plugin have with a filter. */
export function filterCheck(rule: Rule): RulePolicyProblem[] {
  return unifiProblems(rule);
}

/** The item an id stands for, or null when the plugin has none by that id. */
export function filterItem(id: string): FilterItem | null {
  return unifiItem(id);
}

/** The filter plugin for a household's console and site. */
export function filterPlugin(input: { client: UnifiFilterClient; connectionIdentity: string; siteId: string; site?: UnifiSite; catalog?: UnifiCatalog }): FilterPlugin {
  return new UnifiFilterPlugin({
    client: input.client,
    siteId: input.siteId,
    site: input.site,
    catalog: input.catalog,
    store: pluginStore({ plugin: UNIFI_PLUGIN, scope: unifiScope(input.connectionIdentity, input.siteId) }),
  });
}

/** What the plugin made on a console and site, as it recorded it: content filtering policies and firewall policies. */
export async function filterObjects(
  connectionIdentity: string,
  siteId: string,
): Promise<{ key: string; ruleId: string; externalId: string | null; error: string | null; firewall: boolean; drift: unknown | null; driftSeenAt: string | null }[]> {
  const store = pluginStore({ plugin: UNIFI_PLUGIN, scope: unifiScope(connectionIdentity, siteId) });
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
