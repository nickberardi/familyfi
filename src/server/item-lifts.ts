import { RuleKind, RuleLiftKind } from "@prisma/client";
import { liftableItems, overlapWarnings } from "@/lib/filter-rules";
import { enqueueChange } from "./changes";
import { prisma } from "./db";
import { filterCatalog } from "./filters/catalog";
import { UNIFI_CAPABILITIES } from "./filters/plugins/unifi/plugin";
import { sessionActor } from "./groups";
import { ApiError } from "./http";
import { presentRule, ruleInclude } from "./rules";

/*
 * Per-item lifts (issue 598): a parent lifts one item of a filter rule (an app, a category or a website)
 * for one group, for a while, and the rest of the rule stays on. Reconciliation takes the item out of
 * that group's part before planning (`subtractItemLifts`), and the sync pass ends it when its time is
 * up. Filter (v2) rules only: a v1 rule is lifted whole, as before.
 */

/** What a group's allow or disallow carries for one item. */
export type ItemLiftBody = {
  item: string;
  until?: string | null;
  /** Items that share sites with this one: `lift` lifts them too, `keep` lifts this one alone. Unset, FamilyFi asks first. */
  overlaps?: "lift" | "keep";
};

/** When a change is expected to be in force: now plus the plugin's typical apply time. */
export function appliesAt(now: Date): string {
  return new Date(now.getTime() + UNIFI_CAPABILITIES.typicalApplySeconds * 1000).toISOString();
}

/** The filter rule an item lift or ask is about, on this group, with the item one of its own. */
export async function itemRule(target: { groupId: string; ruleId: string }, item: string) {
  const rule = await prisma().rule.findUnique({ where: { id: target.ruleId }, include: ruleInclude });
  if (!rule || rule.systemGroupId) throw new ApiError(404, "not_found", "Rule not found.");
  if (!rule.groups.some((link) => link.groupId === target.groupId)) throw new ApiError(404, "not_found", "That group does not have this rule.");
  if (rule.kind !== RuleKind.filter) throw new ApiError(400, "invalid_request", "Only a filter rule lifts one item. Lift this rule whole.");
  if (!liftableItems(rule).includes(item)) throw new ApiError(400, "invalid_request", "That item isn't one this rule blocks.");
  return rule;
}

/**
 * Lifts one item for one group (`allow`), until `until` or until ended, or ends its lift
 * (`disallow`). Items that share sites with a blocked one are named before anything is lifted
 * (409 `item_overlaps`), and the parent chooses with `overlaps`.
 */
export async function liftItem(
  session: Parameters<typeof sessionActor>[0],
  action: "allow" | "disallow",
  target: { groupId: string; ruleId: string },
  body: ItemLiftBody,
) {
  const rule = await itemRule(target, body.item);
  const now = new Date();
  const key = { ruleId: rule.id, groupId: target.groupId };
  if (action === "disallow") {
    await prisma().ruleItemLift.deleteMany({ where: { ...key, itemKey: body.item } });
  } else {
    if (!rule.enabled) throw new ApiError(409, "rule_off", "This rule is off.");
    const until = body.until ? new Date(body.until) : null;
    if (until && until.getTime() <= now.getTime()) throw new ApiError(400, "invalid_request", "until must be in the future.");
    const items = [body.item, ...(await overlapping(rule.picks, body.item, body.overlaps))];
    const by = sessionActor(session);
    const data = { until, kind: RuleLiftKind.allow, byAccountId: by.accountId, byName: by.name };
    await prisma().$transaction(
      items.map((itemKey) => prisma().ruleItemLift.upsert({ where: { ruleId_groupId_itemKey: { ...key, itemKey } }, create: { ...key, itemKey, ...data }, update: data })),
    );
  }
  const fresh = await prisma().rule.findUniqueOrThrow({ where: { id: rule.id }, include: ruleInclude });
  const change = await enqueueChange("allow");
  return { rule: await presentRule(fresh), change: { ...change, appliesAt: appliesAt(now) } };
}

/** The other blocked items sharing sites with `item` to lift beside it; refuses until the parent has chosen. */
async function overlapping(picks: readonly string[], item: string, choice: ItemLiftBody["overlaps"]): Promise<string[]> {
  const { catalog } = await filterCatalog();
  if (!catalog) return [];
  const shared = overlapWarnings(picks, catalog).flatMap((warning) => (warning.a === item ? [{ key: warning.b, text: warning.text }] : warning.b === item ? [{ key: warning.a, text: warning.text }] : []));
  if (!shared.length || choice === "keep") return [];
  if (choice === "lift") return shared.map((other) => other.key);
  throw new ApiError(409, "item_overlaps", shared.map((other) => other.text).join(" "), { overlaps: shared.map((other) => ({ item: other.key, text: other.text })) });
}
