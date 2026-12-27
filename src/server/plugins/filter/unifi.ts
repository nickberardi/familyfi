/**
 * The UniFi Network content filtering plugin: the gateway engine (`unifi-content.ts`) with
 * UniFi's own items. Its policies send basic filtering and ads as categories.
 */

import { BLOCKED_WEBSITES, dpiCategoryItem, WEBSITES_CONTENT_FILTER } from "@/lib/filter-items";
import { say } from "@/i18n/message";
import { CURATED_LABELS } from "@/lib/rules";
import type { ContentFilterWrite } from "../../unifi/types";
import { CURATED_CATEGORY_CANDIDATES } from "../../unifi/curated-categories";
import type { FilterItem, FilterPluginOffer, Rule, RulePolicyProblem } from "./plugin";
import {
  ADVERTISEMENT,
  FAMILY,
  gatewayFilterBody,
  gatewayFilterCheck,
  GatewayFilterPlugin,
  gatewayItem,
  gatewayProblems,
  gatewayScope,
  type GatewayPluginDeps,
  type GatewaySpec,
} from "./unifi-content";

export type { UnifiCatalog, UnifiFilterClient, UnifiFilterObject } from "./unifi-content";

export const UNIFI_PLUGIN = "unifi";

export const UNIFI_FILTER_OFFER: FilterPluginOffer = {
  name: "UniFi Network", // not shown: a product name, the same in every language
  items: [
    { id: FAMILY, name: say("errors.filterBasic"), description: say("errors.filterBasicAbout"), section: "parental", type: "switch", defaultValue: false, value: false, pluginValue: null },
    { id: "SAFE_SEARCH", name: say("errors.filterSafeSearch"), description: say("errors.filterSafeSearchAbout"), section: "parental", type: "switch", defaultValue: false, value: false, pluginValue: null },
    { id: ADVERTISEMENT, name: say("errors.filterAds"), description: say("errors.filterAdsAbout"), section: "privacy", type: "switch", defaultValue: false, value: false, pluginValue: null },
    ...CURATED_CATEGORY_CANDIDATES.map(
      (slot): FilterItem => ({ id: dpiCategoryItem(slot.categoryId), name: say(CURATED_LABELS[slot.slot]), section: "parental", type: "pick", defaultValue: false, value: false, pluginValue: null }),
    ),
    { id: BLOCKED_WEBSITES, name: say("errors.filterWebsites"), description: say("errors.filterWebsitesAbout"), section: "more", type: "enter", defaultValue: [], value: [], pluginValue: null },
    {
      id: WEBSITES_CONTENT_FILTER,
      name: say("errors.filterWebsitesContent"),
      description: say("errors.filterWebsitesContentAbout"),
      section: "more",
      type: "switch",
      defaultValue: false,
      value: false,
      pluginValue: null,
    },
  ],
  targets: { devices: false, groups: true, networks: true, household: false },
  // Only weekly is offered until the other modes have been tried on a console.
  schedules: ["weekly"],
};

export const UNIFI_SPEC: GatewaySpec = { name: UNIFI_PLUGIN, offer: UNIFI_FILTER_OFFER, categoryIds: [FAMILY, ADVERTISEMENT] };

/** One of the offer's items, or the item a gateway category or app id stands for. Null for any other id. */
export function unifiItem(id: string, name?: string): FilterItem | null {
  return gatewayItem(UNIFI_SPEC, id, name);
}

/** The problems the offer and UniFi have with a rule. */
export function unifiProblems(rule: Rule): RulePolicyProblem[] {
  return gatewayProblems(UNIFI_SPEC, rule);
}

/** UniFi's own objections to a rule. */
export function unifiFilterCheck(rule: Rule): RulePolicyProblem[] {
  return gatewayFilterCheck(UNIFI_SPEC, rule);
}

/** The policy UniFi gets for one schedule entry of a rule. `index` is the entry's place in `rule.schedule`. */
export function unifiFilterBody(rule: Rule, index: number, devices: string[]): ContentFilterWrite {
  return gatewayFilterBody(UNIFI_SPEC, rule, index, devices);
}

/** The store scope for one console and site. */
export const unifiScope = gatewayScope;

export class UnifiFilterPlugin extends GatewayFilterPlugin {
  constructor(deps: GatewayPluginDeps) {
    super(UNIFI_SPEC, deps);
  }
}
