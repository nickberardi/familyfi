/**
 * Settings → Content filtering: which filter plugin the household uses, and switching it. A switch
 * hands the gateway's policies to the other plugin, which edits them in place on the next sync.
 */
import { enqueueChange } from "./changes";
import { prisma } from "./db";
import { ApiError } from "./http";
import { loadHousehold } from "./household";
import { filterPluginName, FilterSwitchCollision, switchFilterPlugin, type FilterPluginName } from "./plugins/filter/active";
import { syncClient, withReconcileLock } from "./reconciliation";

export type FilterPluginSettings = {
  plugin: FilterPluginName;
  /** Whether the gateway shows CyberSecure; null when FamilyFi couldn't tell. */
  detected: { cybersecure: boolean | null };
};

export async function getFilterPluginSettings(): Promise<FilterPluginSettings> {
  const household = await loadHousehold();
  const configured = household.connectionStatus !== "unconfigured" && Boolean(household.unifiSiteId);
  const cybersecure = configured ? await syncClient(household).hasCyberSecure(household.unifiSiteId!) : null;
  return { plugin: filterPluginName(household), detected: { cybersecure } };
}

/**
 * Switches the household's plugin. It waits for a running sync, so no pass writes records under
 * the old name meanwhile, then renames the records and sets the choice in one transaction. The
 * plugin in use answers with no change.
 */
export async function setFilterPlugin(to: FilterPluginName) {
  const switched = await withReconcileLock(
    async () => {
      try {
        return (await prisma().$transaction((tx) => switchFilterPlugin(tx, to))).switched;
      } catch (error) {
        if (error instanceof FilterSwitchCollision) throw new ApiError(409, "plugin_conflict", error.message);
        throw error;
      }
    },
    { busy: () => new ApiError(409, "sync_running", "A sync with the gateway is still running. Try switching again in a minute.") },
  );
  return { plugin: to, change: switched ? await enqueueChange("household") : null };
}
