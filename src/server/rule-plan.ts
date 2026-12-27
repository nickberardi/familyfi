import { z } from "zod";
import { AssignmentState, RuleKind, type Household } from "@prisma/client";
import { ENGLISH } from "@/i18n/english";
import { searchText } from "@/i18n/format";
import { messageText } from "@/i18n/message";
import type { Words } from "@/i18n/words";
import { MAX_RULE_NAME, MAX_RULE_WINDOWS, type RulePlan, type FilterPluginOffer as ReaderOffer, type RulePolicyChange, type RulePolicyProblem } from "@/lib/rules";
import { isSuspended } from "@/lib/schedule";
import { prisma } from "./db";
import { devicesApart } from "./device-overrides";
import { deviceScope } from "./devices";
import { familyfiMac } from "./familyfi-computer";
import { loadHousehold } from "./household";
import { ruleFilterRows, ruleFilterValues } from "./plugin-values";
import { anyFilterItem, filterItem, filterOffer, filterPlugin, filterPluginName, notOfferedIds, type FilterPluginName, type FilterSite } from "./plugins/filter/active";
import type { FilterItem, RulePolicyChange as PluginChange, RulePolicyProblem as PluginProblem } from "./plugins/filter/plugin";
import { effectiveValues, pluginRules, ruleProblems, type StoredFilterRule } from "./plugins/filter/plugin-rules";
import { FilterValuesBody, normalizeFilterValues, WindowBody } from "./rules";
import { syncClient } from "./reconciliation";
import { listSiteNetworks } from "./unifi-settings";
import type { UnifiClient } from "./unifi/client";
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

/** An item, a problem and a change as a reader gets them: in their language, without the stored row. */
const readItem = ({ pluginValue: _row, name, description, ...item }: FilterItem, words: Words): ReaderOffer["items"][number] => ({
  ...item,
  name: messageText(name, words),
  ...(description === undefined ? {} : { description: messageText(description, words) }),
});
const readProblem = (problem: PluginProblem, words: Words): RulePolicyProblem => ({ ...problem, message: messageText(problem.message, words) });
const readChange = ({ name, change, kind, impact }: PluginChange, words: Words): RulePolicyChange => ({ name, change, kind: messageText(kind, words), impact });

/**
 * What saving a filter rule will set up: the offer with the draft's selections, its problems, and
 * its changes. The offer holds the plugin's fixed items, every item the draft has on, and the first
 * items the search finds among the rest.
 */
export async function planRule(body: z.infer<typeof RulePlanBody>, words: Words): Promise<RulePlan> {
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
  const search = searchText(body.search?.trim() ?? "", words);
  const shown = full.filter((item) => !searched(item) || isOn(values[item.id]));
  const listed = new Set(shown.map((item) => item.id));
  // An item the draft has on that the gateway's list didn't give still shows, by its id.
  for (const id of Object.keys(values)) {
    const item = listed.has(id) || !isOn(values[id]) ? null : filterItem(id, plugin);
    if (item) shown.push(item);
  }
  // FamilyFi's own names are found in English too, as UniFi's are.
  const found = (item: FilterItem) => [words, ENGLISH].some((spoken) => searchText(messageText(item.name, spoken), words).includes(search));
  if (search) shown.push(...full.filter((item) => searched(item) && !isOn(values[item.id]) && found(item)).slice(0, SEARCH_MATCHES));
  const offer = {
    name: filterOffer(plugin).name,
    items: shown.map((item) => ({ ...readItem(item, words), value: values[item.id] ?? item.defaultValue })),
    schedules: [...filterOffer(plugin).schedules],
  };
  // Selections another plugin offers and this one doesn't: kept on the rule, shown apart, never sent.
  const notOffered = notOfferedIds(values, plugin)
    .filter((id) => isOn(values[id]))
    .flatMap((id) => {
      const item = anyFilterItem(id, plugin);
      return item ? [{ ...readItem(item, words), value: values[id] }] : [];
    });
  const scope = body.scope ?? "group";
  const networkIds = scope === "network" ? (body.networkIds ?? []) : [];
  const problems = ruleProblems(values, plugin, scope === "network" ? networkIds : null).map((problem) => readProblem(problem, words));
  const windows = body.windows ?? [];
  if (problems.length > 0 || !client || (body.mode === "scheduled" && windows.length === 0)) {
    return { offer, problems, entries: [], ...(notOffered.length > 0 ? { notOffered } : {}) };
  }
  const siteId = household.unifiSiteId!;

  const { changes } = await planStoredRules({ household, client, siteId, identity, plugin, records: plugin }, (mapped) => {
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
      liftedMacs: saved?.liftedMacs ?? [],
      mode: body.mode,
      windows: windows.map((window, position) => ({ id: window.id ?? `draft-${position}`, name: window.name ?? "", position, days: window.days, start: window.start, end: window.end })),
      rows: saved?.rows ?? {},
      values,
    };
    return [...mapped.filter((rule) => rule.id !== body.id), draft];
  });
  const draftId = body.id ?? "draft";
  return {
    offer,
    problems,
    entries: changes.filter((change) => change.ruleId === draftId).map((change) => readChange(change, words)),
    ...(notOffered.length > 0 ? { notOffered } : {}),
  };
}

/**
 * The changes the household's saved filter rules make under a plugin, as sync would make them.
 * `records` is the plugin whose records it reads: a switch's preview reads the plugin in use, since
 * the switch hands those records over. `edit` can change the rules first, as a draft does.
 */
async function planStoredRules(
  input: { household: Household; client: UnifiClient; siteId: string; identity: string; plugin: FilterPluginName; records: FilterPluginName },
  edit: (rules: StoredFilterRule[]) => StoredFilterRule[] = (rules) => rules,
) {
  const { household, client, siteId } = input;
  const now = new Date();
  const stored = await prisma().rule.findMany({ where: { kind: RuleKind.filter }, include: { groups: true, windows: true, devices: true } });
  const rows = await ruleFilterRows(input.records, stored.map((rule) => rule.id));
  const devices = await prisma().device.findMany();
  const deviceById = new Map(devices.map((device) => [device.id, device]));
  const mapped = stored.map((rule): StoredFilterRule => {
    const byKey = rows.get(rule.id) ?? {};
    const groupIds = rule.groups.map((link) => link.groupId);
    return {
      ...rule,
      groupIds,
      paused: isSuspended({ active: rule.pauseActive, until: rule.pauseUntil }, now),
      liftedGroupIds: rule.groups
        .filter((link) => isSuspended({ active: link.pauseActive, until: link.pauseUntil }, now))
        .map((link) => link.groupId),
      liftedMacs: devicesApart({ rows: rule.devices, groupIds, system: false }, deviceById, now).liftedMacs,
      rows: byKey,
      values: Object.fromEntries(Object.entries(byKey).map(([key, row]) => [key, row.value])),
    };
  });
  const rules = edit(mapped);
  const managed = deviceScope(household);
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
  const changes = await filterPlugin({ name: input.plugin, recordsOf: input.records, client, connectionIdentity: input.identity, siteId, site }).plan(
    pluginRules({
      plugin: input.plugin,
      rules,
      devices: devices.map((device) => ({ ...device, inScope: networkInScope(managed, device.networkId) })),
      familyfiMac: computer,
    }),
  );
  return { rules, changes };
}

/** What a switch to another plugin does to each saved filter rule. Writes nothing. */
export type PluginPreview = { rules: { ruleId: string; notOffered: ReaderOffer["items"]; problems: RulePolicyProblem[]; entries: RulePolicyChange[] }[] };

export async function previewFilterPlugin(to: FilterPluginName, words: Words): Promise<PluginPreview> {
  const household = await loadHousehold();
  const from = filterPluginName(household);
  const stored = await prisma().rule.findMany({ where: { kind: RuleKind.filter }, select: { id: true }, orderBy: { createdAt: "asc" } });
  const values = await ruleFilterValues(from, stored.map((rule) => rule.id));
  const configured = household.connectionStatus !== "unconfigured" && Boolean(household.unifiSiteId);
  const changes = configured
    ? (await planStoredRules({ household, client: syncClient(household), siteId: household.unifiSiteId!, identity: connectionIdentity(household), plugin: to, records: from })).changes
    : [];
  return {
    rules: stored.map(({ id }) => {
      const ruleValues = effectiveValues(values.get(id) ?? {}, to);
      return {
        ruleId: id,
        notOffered: notOfferedIds(ruleValues, to)
          .filter((item) => isOn(ruleValues[item]))
          .flatMap((item) => {
            const found = anyFilterItem(item, to);
            return found ? [{ ...readItem(found, words), value: ruleValues[item] }] : [];
          }),
        problems: ruleProblems(ruleValues, to).map((problem) => readProblem(problem, words)),
        entries: changes.filter((change) => change.ruleId === id).map((change) => readChange(change, words)),
      };
    }),
  };
}
