import { z } from "zod";
import { RuleKind } from "@prisma/client";
import { MAX_RULE_NAME, MAX_RULE_WINDOWS, type RulePlan } from "@/lib/rules";
import { isSuspended } from "@/lib/schedule";
import { prisma } from "./db";
import { deviceScope } from "./devices";
import { flagEnabled } from "./env";
import { familyfiMac } from "./familyfi-computer";
import { loadHousehold } from "./household";
import { ApiError } from "./http";
import { ruleFilterRows } from "./plugin-values";
import { FILTER_OFFER, FILTER_PLUGIN, filterPlugin } from "./plugins/filter/active";
import { effectiveValues, pluginRules, ruleProblems, type StoredFilterRule } from "./plugins/filter/plugin-rules";
import { FilterValuesBody, normalizeFilterValues, WindowBody } from "./rules";
import { syncClient } from "./reconciliation";
import { connectionIdentity } from "./unifi/connection";
import { networkInScope } from "./unifi/scope";

export const RulePlanBody = z.object({
  id: z.string().min(1).optional(),
  name: z.string().max(MAX_RULE_NAME),
  useGeneratedName: z.boolean().optional(),
  groupIds: z.array(z.string().min(1)),
  mode: z.enum(["always", "scheduled"]),
  windows: z.array(WindowBody).max(MAX_RULE_WINDOWS).optional(),
  filterValues: FilterValuesBody,
}).strict();

/** What saving a filter rule will set up: the offer with the draft's selections, its problems, and its changes. */
export async function planRule(body: z.infer<typeof RulePlanBody>): Promise<RulePlan> {
  if (!flagEnabled("filter-rules")) throw new ApiError(404, "not_found", "Not found.");
  const values = effectiveValues(normalizeFilterValues(body.filterValues));
  const offer = {
    name: FILTER_OFFER.name,
    items: FILTER_OFFER.items.map(({ pluginValue: _row, ...item }) => ({ ...item, value: values[item.id] ?? item.defaultValue })),
    schedules: [...FILTER_OFFER.schedules],
  };
  const problems = ruleProblems(values);
  const windows = body.windows ?? [];
  const household = await loadHousehold();
  if (
    problems.length > 0 ||
    household.connectionStatus === "unconfigured" ||
    !household.unifiSiteId ||
    (body.mode === "scheduled" && windows.length === 0)
  ) {
    return { offer, problems, entries: [] };
  }

  const now = new Date();
  const stored = await prisma().rule.findMany({ where: { kind: RuleKind.filter }, include: { groups: true, windows: true } });
  const rows = await ruleFilterRows(FILTER_PLUGIN, stored.map((rule) => rule.id));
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
    scope: "group",
    groupIds: body.groupIds,
    networkIds: [],
    liftedGroupIds: saved?.liftedGroupIds ?? [],
    mode: body.mode,
    windows: windows.map((window, position) => ({ id: window.id ?? `draft-${position}`, name: window.name ?? "", position, days: window.days, start: window.start, end: window.end })),
    rows: saved?.rows ?? {},
    values,
  };
  const others = mapped.filter((rule) => rule.id !== body.id);
  const scope = deviceScope(household);
  const devices = await prisma().device.findMany();
  const changes = await filterPlugin({
    // The household's client, as sync uses it (`clientForHousehold` outside tests).
    client: syncClient(household),
    connectionIdentity: connectionIdentity(household),
    siteId: household.unifiSiteId,
  }).plan(
    pluginRules({
      rules: [...others, draft],
      devices: devices.map((device) => ({ ...device, inScope: networkInScope(scope, device.networkId) })),
      familyfiMac: await familyfiMac(),
    }),
  );
  return {
    offer,
    problems,
    entries: changes.filter((change) => change.ruleId === draft.id).map(({ name, change, kind, impact }) => ({ name, change, kind, impact })),
  };
}
