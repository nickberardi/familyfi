/** The filter plugin this server uses. The one place the core names a plugin. */
import { pluginStore } from "../../plugin-values";
import { checkAgainstOffer, type FilterPlugin, type Rule, type RulePolicyProblem } from "./plugin";
import { UNIFI_FILTER_OFFER, UNIFI_PLUGIN, UnifiFilterPlugin, unifiFilterCheck, unifiScope, type UnifiFilterClient, type UnifiFilterObject } from "./unifi";

export { UNIFI_PLUGIN as FILTER_PLUGIN, UNIFI_FILTER_OFFER as FILTER_OFFER } from "./unifi";

/** The problems the offer and the plugin have with a filter. */
export function filterCheck(rule: Rule): RulePolicyProblem[] {
  return [...checkAgainstOffer(UNIFI_FILTER_OFFER, rule), ...unifiFilterCheck(rule)];
}

/** The filter plugin for a household's console and site. */
export function filterPlugin(input: { client: UnifiFilterClient; connectionIdentity: string; siteId: string }): FilterPlugin {
  return new UnifiFilterPlugin({
    client: input.client,
    siteId: input.siteId,
    store: pluginStore({ plugin: UNIFI_PLUGIN, scope: unifiScope(input.connectionIdentity, input.siteId) }),
  });
}

/** What the plugin made on a console and site, as it recorded it. */
export async function filterObjects(
  connectionIdentity: string,
  siteId: string,
): Promise<{ ruleId: string; externalId: string | null; error: string | null }[]> {
  const rows = await pluginStore({ plugin: UNIFI_PLUGIN, scope: unifiScope(connectionIdentity, siteId) }).list<UnifiFilterObject>("object:");
  return rows.map((row) => ({ ruleId: row.value.ruleId, externalId: row.value.externalId, error: row.value.error }));
}
