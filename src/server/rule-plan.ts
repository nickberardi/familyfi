import { z } from "zod";
import { AssignmentState, RuleKind } from "@prisma/client";
import { MAX_RULE_NAME, MAX_RULE_WINDOWS, type RulePlan } from "@/lib/rules";
import { isSuspended } from "@/lib/schedule";
import { prisma } from "./db";
import { deviceScope } from "./devices";
import { familyfiMac } from "./familyfi-computer";
import { loadHousehold } from "./household";
import { ruleFilterRows } from "./plugin-values";
import { anyFilterItem, filterItem, filterOffer, filterPlugin, filterPluginName, notOfferedIds, type FilterSite } from "./plugins/filter/active";
import type { FilterItem } from "./plugins/filter/plugin";
import { effectiveValues, pluginRules, ruleProblems, type StoredFilterRule } from "./plugins/filter/plugin-rules";
import { FilterValuesBody, normalizeFilterValues, WindowBody } from "./rules";
import { syncClient } from "./reconciliation";
import { listSiteNetworks } from "./unifi-settings";
import { connectionIdentity } from "./unifi/connection";
import { dpiCatalog } from "./unifi/dpi-catalog";
import { selectExternalZone } from "./unifi/mapping";
import { networkInScope } from "./unifi/scope";
import { categoryWebsites } from "./upstream/blocked-websites";

/** How many of the plugin's apps and other items one search answers with. */
const SEARCH_MATCHES = 30;

export const RulePlanBody = z.object({
  id: z.string().min(1).optional(),
  name: z.string().max(MAX_RULE_NAME),
  useGeneratedName: z.boolean().optional(),
  groupIds: z.array(z.string().min(1)),
  scope: z.enum(["group", "network"]).optional(),
  networkIds: z.array(z.string().min(1)).optional(),
  mode: z.enum(["always", "scheduled"]),
  windows: z.array(WindowBody).max(MAX_RULE_WINDOWS).optional(),
  filterValues: FilterValuesBody,
  search: z.string().max(64).optional(),
}).strict();

const isOn = (value: unknown) => value === true || (Array.isArray(value) && value.length > 0);
/** An item found by search, not always shown: a pick among the apps and the other categories. */
const searched = (item: FilterItem) => item.type === "pick" && (item.section === "apps" || item.section === "more");

/**
 * What saving a filter rule will set up: the offer with the draft's selections, its problems, and
 * its changes. The offer holds the plugin's fixed items, every item the draft has on, and the first
 * items the search finds among the rest.
 */
export async function planRule(body: z.infer<typeof RulePlanBody>): Promise<RulePlan> {
  const household = await loadHousehold();
  const plugin = filterPluginName(household);
  const values = effectiveValues(normalizeFilterValues(body.filterValues), plugin);
  const configured = household.connectionStatus !== "unconfigured" && Boolean(household.unifiSiteId);
  const client = configured ? syncClient(household) : null;
  const identity = connectionIdentity(household);
  const catalog = async () => ({
    categories: await dpiCatalog(identity, "categories", client!),
    applications: await dpiCatalog(identity, "applications", client!),
  });
  const full = client ? (await filterPlugin({ name: plugin, client, connectionIdentity: identity, siteId: household.unifiSiteId!, catalog }).offer()).items : filterOffer(plugin).items;
  const search = body.search?.trim().toLowerCase() ?? "";
  const shown = full.filter((item) => !searched(item) || isOn(values[item.id]));
  const listed = new Set(shown.map((item) => item.id));
  // An item the draft has on that the gateway's list didn't give still shows, by its id.
  for (const id of Object.keys(values)) {
    const item = listed.has(id) || !isOn(values[id]) ? null : filterItem(id, plugin);
    if (item) shown.push(item);
  }
  if (search) shown.push(...full.filter((item) => searched(item) && !isOn(values[item.id]) && item.name.toLowerCase().includes(search)).slice(0, SEARCH_MATCHES));
  const offer = {
    name: filterOffer(plugin).name,
    items: shown.map(({ pluginValue: _row, ...item }) => ({ ...item, value: values[item.id] ?? item.defaultValue })),
    schedules: [...filterOffer(plugin).schedules],
  };
  // Selections another plugin offers and this one doesn't: kept on the rule, shown apart, never sent.
  const notOffered = notOfferedIds(values, plugin)
    .filter((id) => isOn(values[id]))
    .flatMap((id) => {
      const item = anyFilterItem(id, plugin);
      return item ? [(({ pluginValue: _row, ...rest }) => ({ ...rest, value: values[id] }))(item)] : [];
    });
  const scope = body.scope ?? "group";
  const networkIds = scope === "network" ? (body.networkIds ?? []) : [];
  const problems = ruleProblems(values, plugin, scope === "network" ? networkIds : null);
  const windows = body.windows ?? [];
  if (problems.length > 0 || !client || (body.mode === "scheduled" && windows.length === 0)) {
    return { offer, problems, entries: [], notOffered };
  }
  const siteId = household.unifiSiteId!;

  const now = new Date();
  const stored = await prisma().rule.findMany({ where: { kind: RuleKind.filter }, include: { groups: true, windows: true } });
  const rows = await ruleFilterRows(plugin, stored.map((rule) => rule.id));
  const mapped = stored.map((rule): StoredFilterRule => {
    const byKey = rows.get(rule.id) ?? {};
    return {
      ...rule,
      groupIds: rule.groups.map((link) => link.groupId),
      paused: isSuspended({ active: rule.pauseActive, until: rule.pauseUntil }, now),
      liftedGroupIds: rule.groups
        .filter((link) => isSuspended({ active: link.pauseActive, until: link.pauseUntil }, now))
        .map((link) => link.groupId),
      rows: byKey,
      values: Object.fromEntries(Object.entries(byKey).map(([key, row]) => [key, row.value])),
    };
  });
  const saved = body.id ? mapped.find((rule) => rule.id === body.id) : undefined;
  const draft: StoredFilterRule = {
    id: body.id ?? "draft",
    name: body.name,
    useGeneratedName: body.useGeneratedName ?? false,
    enabled: saved?.enabled ?? true,
    paused: saved?.paused ?? false,
    scope,
    groupIds: scope === "group" ? body.groupIds : [],
    networkIds,
    liftedGroupIds: saved?.liftedGroupIds ?? [],
    mode: body.mode,
    windows: windows.map((window, position) => ({ id: window.id ?? `draft-${position}`, name: window.name ?? "", position, days: window.days, start: window.start, end: window.end })),
    rows: saved?.rows ?? {},
    values,
  };
  const others = mapped.filter((rule) => rule.id !== body.id);
  const managed = deviceScope(household);
  const devices = await prisma().device.findMany();
  const computer = await familyfiMac();
  // The site as sync describes it to the plugin, from one read of the zones.
  const zones = await client.listZones(siteId);
  const external = selectExternalZone(zones);
  const site: FilterSite | undefined = external && {
    destinationZoneId: external.id,
    zoneNames: Object.fromEntries(zones.map((zone) => [zone.id, zone.name])),
    devices: devices.flatMap((device) =>
      device.assignment === AssignmentState.assigned && device.groupId && device.mac && device.mac !== computer
        ? [{ mac: device.mac, groupId: device.groupId, zoneId: device.zoneId, inScope: networkInScope(managed, device.networkId) }]
        : [],
    ),
    networks: (await listSiteNetworks(household)).map((network) => ({ id: network.id, name: network.name, zoneId: network.zoneId })),
    networkScope: managed,
    categoryWebsites: await categoryWebsites(),
    familyfiMac: computer,
  };
  const changes = await filterPlugin({ name: plugin, client, connectionIdentity: identity, siteId, site }).plan(
    pluginRules({
      plugin,
      rules: [...others, draft],
      devices: devices.map((device) => ({ ...device, inScope: networkInScope(managed, device.networkId) })),
      familyfiMac: computer,
    }),
  );
  return {
    offer,
    problems,
    entries: changes.filter((change) => change.ruleId === draft.id).map(({ name, change, kind, impact }) => ({ name, change, kind, impact })),

    notOffered,
  };
}
