import { AccountKind, GroupKind } from "@prisma/client";
import { liftableItems, neutralItemName, siteItem, type FilterCatalogItem } from "@/lib/filter-rules";
import type { Rule } from "@/lib/rules";
import { filterCatalog } from "./filters/catalog";
import type { Actor, Group } from "@/lib/types";
import { prisma } from "./db";
import { ASK_SHOWN_MS, presentAsk } from "./groups";
import { ApiError } from "./http";

/*
 * What a child's phone (FamilyFi Me) reads, through the routes every client uses: `GET /groups`,
 * `GET /groups/{id}` and `GET /rules`. It reads its own group and the Things groups a parent shares
 * with children (`kidsCanAsk`), and builds each one's day with `groupDayOf` (src/lib/child-day.ts).
 * FamilyFi Me on a TV reads only the Things group it signs in for.
 * These trim the answers to those groups, and name no one for the recovery account, which is no
 * person, so FamilyFi Me tells the pause without a name.
 */

export async function recoveryAccountIds(): Promise<Set<string>> {
  const accounts = await prisma().account.findMany({ where: { kind: AccountKind.recovery }, select: { id: true } });
  return new Set(accounts.map((account) => account.id));
}

function unnamed(recovery: Set<string>) {
  return (by: Actor): Actor => (by?.accountId && recovery.has(by.accountId) ? null : by);
}

/** The Things groups a parent shares with children, oldest first. */
export async function sharedThingIds(): Promise<string[]> {
  const things = await prisma().group.findMany({ where: { kind: GroupKind.things, kidsCanAsk: true }, select: { id: true }, orderBy: { createdAt: "asc" } });
  return things.map((thing) => thing.id);
}

/**
 * Every group a child's phone reads: its own first, then the shared Things. A TV (`me-tv`) signs in for
 * a Things group, and reads that group alone.
 */
export async function childGroupIds(ownGroupId: string): Promise<string[]> {
  const own = await prisma().group.findUnique({ where: { id: ownGroupId }, select: { kind: true } });
  if (own?.kind === GroupKind.things) return [ownGroupId];
  return [ownGroupId, ...(await sharedThingIds())];
}

/** Refuses a group a child's phone does not read, as if it were not there. */
export async function requireChildReads(ownGroupId: string, groupId: string): Promise<void> {
  if (!(await childGroupIds(ownGroupId)).includes(groupId)) throw new ApiError(404, "not_found", "Group not found.");
}

/**
 * A shared Thing's latest ask from this child in the last day, whatever other children asked since,
 * so the child keeps its own answer and when it can ask again.
 */
async function ownAskOn(thingId: string, ownGroupId: string, now = new Date()): Promise<Group["ask"]> {
  const ask = await prisma().ask.findFirst({
    where: { groupId: thingId, fromGroupId: ownGroupId, createdAt: { gt: new Date(now.getTime() - ASK_SHOWN_MS) } },
    orderBy: { createdAt: "desc" },
    include: { fromGroup: { select: { name: true } }, device: { select: { displayName: true, clientType: true } } },
  });
  return ask ? presentAsk(ask, now) : undefined;
}

/**
 * A group as a child's phone reads it. On a shared Thing the child sees only its own latest ask,
 * so another child's ask is never told as theirs, and its own is never hidden by a later one.
 */
export async function groupForChild(group: Group, ownGroupId: string = group.id): Promise<Group> {
  const actor = unnamed(await recoveryAccountIds());
  // `protection` stays with parents: a child is never told their filtering is got around.
  const { ask, ...shared } = group;
  const rest: Omit<Group, "ask"> = { ...shared };
  delete rest.protection;
  delete rest.dnsSteering;
  // A child's own family group asked itself. A Things group may be read by a TV signed in for it and
  // by children it is shared with: the TV keeps its own ask, never a child's.
  const own = group.id === ownGroupId && group.kind === "family" ? ask : ask?.from?.groupId === ownGroupId ? ask : await ownAskOn(group.id, ownGroupId);
  return {
    ...rest,
    suspension: { ...group.suspension, by: actor(group.suspension.by) },
    allowance: { ...group.allowance, by: actor(group.allowance.by) },
    ...(own ? { ask: { ...own, ...(own.by !== undefined ? { by: actor(own.by) } : {}) } } : {}),
  };
}

/**
 * The rules a child's phone reads: the household's own rules that cover one of the groups it reads
 * (never a built-in protection), each showing only those groups among those it covers and lifts.
 */
export async function rulesForChild(rules: Rule[], groupIds: string[], catalog?: () => Promise<FilterCatalogItem[] | null>): Promise<Rule[]> {
  const actor = unnamed(await recoveryAccountIds());
  const reads = new Set(groupIds);
  const shown = rules.filter((rule) => rule.builtIn === null && (rule.groupIds ?? []).some((id) => reads.has(id)));
  // Item names come from the catalog, read once and only when a filter rule is shown.
  const items = shown.some((rule) => rule.kind === "filter") ? await (catalog ?? readCatalog)() : null;
  return shown.map((rule) => ({
    ...rule,
    groupIds: (rule.groupIds ?? []).filter((id) => reads.has(id)),
    pause: { ...rule.pause, by: actor(rule.pause.by) },
    groupPauses: (rule.groupPauses ?? []).filter((item) => reads.has(item.groupId)).map((item) => ({ ...item, pause: { ...item.pause, by: actor(item.pause.by) } })),
    ...(rule.kind === "filter" ? childItems(rule, items, reads, actor) : {}),
  }));
}

async function readCatalog(): Promise<FilterCatalogItem[] | null> {
  return (await filterCatalog()).catalog;
}

/**
 * A filter rule's items as a child reads them: each one they may ask for by its key and name, and
 * each one they can't under a neutral name ("Adult content", "Safety") with no key, so the
 * service's category names never reach them. The picks and websites sent are the askable ones alone.
 */
function childItems(rule: Rule, catalog: FilterCatalogItem[] | null, reads: Set<string>, actor: (by: Actor) => Actor): Partial<Rule> {
  const askable = new Set(rule.askable ?? []);
  const all = liftableItems({ picks: rule.picks ?? [], sitesDeny: rule.sitesDeny ?? [] });
  const named = (key: string) => (key.startsWith("site:") ? key.slice(5) : (catalog?.find((item) => item.key === key)?.name ?? key));
  const neutral = [...new Set(all.filter((key) => !askable.has(key)).map((key) => neutralItemName(catalog?.find((item) => item.key === key))))];
  return {
    picks: (rule.picks ?? []).filter((pick) => askable.has(pick)),
    sitesDeny: (rule.sitesDeny ?? []).filter((domain) => askable.has(siteItem(domain))),
    askable: [...askable],
    items: [...all.filter((key) => askable.has(key)).map((key) => ({ item: key, name: named(key), askable: true })), ...neutral.map((name) => ({ name, askable: false }))],
    itemLifts: (rule.itemLifts ?? []).filter((lift) => reads.has(lift.groupId) && askable.has(lift.item)).map((lift) => ({ ...lift, by: actor(lift.by) })),
  };
}
