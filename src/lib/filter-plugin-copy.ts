/**
 * Words for Settings → Content filtering and its switch page: which filtering service runs the
 * household's filter rules, and what switching to the other one does to each rule.
 */
import type { Words } from "@/i18n/words";

export type FilterPluginName = "unifi" | "cybersecure";

/** The services' own names, the same in every language. */
export const FILTER_PLUGIN_NAMES: Record<FilterPluginName, string> = { unifi: "UniFi Network", cybersecure: "CyberSecure" }; // not shown: product names, the same in every language

export function filterPluginCopy({ t }: Words) {
  return {
    title: t("settings.filterServiceTitle"),
    sub: t("settings.filterServiceSub"),
    back: t("settings.filterServiceBack"),
    /** The Gateway tab's card. */
    cardSub: t("settings.filterServiceCardSub"),
    cardInUse: (service: string) => t("settings.filterServiceCardInUse", { service }),
    open: t("settings.filterServiceOpen"),
    servicesTitle: t("settings.filterServices"),
    servicesSub: t("settings.filterServicesSub"),
    inUse: t("settings.filterServiceInUse"),
    switchTo: (service: string) => t("settings.filterServiceSwitchTo", { service }),
    rows: { filters: t("settings.filterServiceFilters"), needs: t("settings.filterServiceNeeds"), gateway: t("settings.filterServiceGateway") },
    filters: {
      unifi: t("settings.filterServiceFiltersUnifi"),
      cybersecure: t("settings.filterServiceFiltersCybersecure"),
    },
    needs: {
      unifi: t("settings.filterServiceNeedsUnifi"),
      cybersecure: t("settings.filterServiceNeedsCybersecure"),
    },
    detected: {
      always: t("settings.filterServiceBuiltIn"),
      yes: t("settings.filterServiceDetected"),
      no: t("settings.filterServiceNotDetected"),
      unknown: t("settings.filterServiceUnknown"),
    },
    loadFailed: t("settings.filterServiceLoadFailed"),
    retry: t("settings.filterServiceRetry"),
  } as const;
}

export function filterSwitchCopy({ t }: Words) {
  return {
    back: t("settings.filterSwitchBack"),
    title: (service: string) => t("settings.filterServiceSwitchTo", { service }),
    sub: t("settings.filterSwitchSub"),
    alreadyInUse: (service: string) => t("settings.filterSwitchAlreadyInUse", { service }),
    rulesTitle: t("settings.filterSwitchRules"),
    /**
     * How many rules carry over, and whether any then filters nothing: never "no group goes unfiltered"
     * when one does. A rule that filters nothing is one that changes, so `filteringNothing` is at most
     * `changed`, and `changed` at most `total`.
     */
    rulesSub: (total: number, changed: number, filteringNothing: number, service: string) => {
      if (total === 0) return t("settings.filterSwitchNoRules");
      if (total === 1) {
        if (filteringNothing > 0) return t("settings.filterSwitchOneNothing", { service });
        return changed === 0 ? t("settings.filterSwitchOneCarries") : t("settings.filterSwitchOneChanges");
      }
      const carried = total - changed;
      if (filteringNothing > 0) {
        return carried === 0
          ? t("settings.filterSwitchAllChangeNothing", { count: filteringNothing, total, service })
          : t("settings.filterSwitchSomeCarryNothing", { count: filteringNothing, carried, total, service });
      }
      if (changed === 0) return t("settings.filterSwitchAllCarry", { count: total });
      return carried === 0 ? t("settings.filterSwitchAllChange", { count: total }) : t("settings.filterSwitchSomeCarry", { count: total, carried });
    },
    notDetectedTitle: t("settings.filterSwitchNotDetectedTitle"),
    notDetected: t("settings.filterSwitchNotDetected"),
    unknownTitle: t("settings.filterSwitchUnknownTitle"),
    carriesOver: t("settings.filterSwitchCarriesOver"),
    notOffered: (service: string, names: string) => t("settings.filterSwitchNotOffered", { names, service }),
    filtersNothing: (service: string) => t("settings.filterSwitchFiltersNothing", { service }),
    /** The rule form's own title for this list (`ruleEditorCopy(words).writes.title`), leading into it. */
    changes: t("settings.filterSwitchChanges"),
    switching: t("settings.filterSwitchSwitching"),
    done: (service: string) => t("settings.filterSwitchDone", { service }),
    loadFailed: t("settings.filterSwitchLoadFailed"),
  } as const;
}
