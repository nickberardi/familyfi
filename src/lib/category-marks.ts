/**
 * A group's category and app marks, as every client's card and group detail show them.
 *
 * A mark shows whichever thing is actually blocking the category. A FamilyFi rule blocking right
 * now wins and renders in red, the same red as the sheet's Turn off; otherwise the mark falls back
 * to what this group's own resolver reports, in purple. The colour answers *who*, which is why
 * neither borrows the accent. Green is a measured all-clear and grey is "we have not looked" —
 * never the same thing.
 */
import { listText } from "@/i18n/format";
import type { Words } from "@/i18n/words";
import type { ApiRequest } from "./api-client";
import { windowTimes } from "./display";
import type { IconName } from "./icons";
import {
  CURATED_CATEGORY_SLOTS,
  curatedLabel,
  categoryRuleForSlot,
  categoryRulesForSlot,
  parentFacingRuleLabel,
  ruleLiftedForGroup,
  rulePaused,
  type CuratedCategorySlot,
  type Rule,
} from "./rules";
import type { Group } from "./types";
import {
  categoryMarkState,
  effectiveCheck,
  ruleActivelyBlocking,
  upstreamCategoryForSlot,
  type CategoryMarkState,
  type UpstreamCategoryRow,
  type UpstreamCheckRow,
} from "./upstream";
import { upstreamCategoryIcon } from "./upstream-domains";

/**
 * A household category as a group sees it: its rule, its resolver's verdict and its mark state.
 * `slot` is the UniFi DPI category FamilyFi can block it with; a category without one (AI, Dating,
 * one the household made) can only be reported, or blocked by its websites.
 */
export type CategorySlotState = {
  key: string;
  label: string;
  slot: CuratedCategorySlot | undefined;
  /** The seeded category's glyph, when it has no DPI slot to draw. */
  icon: IconName | undefined;
  monogram: string;
  /** The domains the resolver checks for it, for a Websites rule. */
  domains: string[];
  rule: Rule | undefined;
  check: ReturnType<typeof effectiveCheck>;
  blocking: boolean;
  state: CategoryMarkState;
};

/**
 * Whether a category or app rule blocks the group at this moment: on, in one of its windows, and
 * neither paused for everyone nor lifted for this group. A category mark and an app mark both read it.
 */
export function ruleBlockingGroupNow(rule: Rule, groupId: string, timezone: string, now: Date = new Date()): boolean {
  return !rulePaused(rule, now) && !ruleLiftedForGroup(rule, groupId, now) && ruleActivelyBlocking(rule, timezone, now);
}

/** Every household category: the ones UniFi can block first, then the rest as listed. */
export function categorySlotStates(
  group: Group,
  rules: Rule[],
  upstreamCategories: UpstreamCategoryRow[],
  timezone: string,
  now: Date = new Date(),
  words: Words,
): CategorySlotState[] {
  const seededSlot = (row: UpstreamCategoryRow) =>
    row.source === "seed" ? CURATED_CATEGORY_SLOTS.find((slot) => slot.slot === row.slug) : undefined;
  const mapped = CURATED_CATEGORY_SLOTS.map((slot) => {
    const upstream = upstreamCategoryForSlot(upstreamCategories, slot.slot);
    return { slot, upstream: upstream && seededSlot(upstream) ? upstream : undefined };
  });
  const others = upstreamCategories
    .filter((row) => !seededSlot(row))
    .map((row) => ({ slot: undefined, upstream: row }));
  return [...mapped, ...others].map(({ slot, upstream }) => {
    // A rule blocking *right now* wins; otherwise this group's resolver decides. A rule paused
    // for everyone, or lifted for this group, is not blocking it. Any of the group's rules for the
    // category can be the one blocking (Video alone, or Homework over Video and Social), and the
    // mark then stands for that rule.
    const check = upstream ? effectiveCheck(upstream.checks, group) : null;
    const blocker = slot
      ? categoryRulesForSlot(rules, group.id, slot.categoryId).find((candidate) => ruleBlockingGroupNow(candidate, group.id, timezone, now))
      : undefined;
    const rule = blocker ?? (slot ? categoryRuleForSlot(rules, group.id, slot.categoryId) : undefined);
    const blocking = blocker !== undefined;
    const label = slot ? curatedLabel(slot, words) : upstream!.label;
    return {
      key: slot?.slot ?? upstream!.slug,
      label,
      slot,
      icon: upstream ? upstreamCategoryIcon(upstream.slug, upstream.source) : undefined,
      monogram: upstream?.monogram ?? label.slice(0, 3).toUpperCase(),
      domains: upstream ? upstream.domains.filter((domain) => !domain.removed).map((domain) => domain.domain) : [],
      rule,
      check,
      blocking,
      state: categoryMarkState(blocking, check),
    };
  });
}

/** What a category or app mark opens: its rule, or a way to add one. */
export type CategorySheetState =
  | {
      kind: "category";
      name: string;
      /** The UniFi DPI category, or null when UniFi has none for it (AI, Dating, …). */
      categoryId: number | null;
      /** The domains its checks use; a Websites rule can block these instead. */
      domains: string[];
      rule: Rule | undefined;
      /** Already resolved for this card's group; null when nothing has been measured. */
      upstream: UpstreamCheckRow | null;
      /** Whether the rule is blocking at this moment, not merely switched on. */
      activelyBlocking: boolean;
    }
  | {
      kind: "app";
      name: string;
      rule: Rule;
      /** Whether the rule blocks this group at this moment (`ruleBlockingGroupNow`); without it the sheet goes by its switch. */
      activelyBlocking?: boolean;
    };

/** The sheet an app rule's mark opens: the app it blocks, and whether the rule blocks the group now. */
export function appSheet(group: Pick<Group, "id">, rule: Rule, catalogNames: Map<string, string>, timezone: string, now: Date = new Date(), words: Words): CategorySheetState {
  return { kind: "app", name: parentFacingRuleLabel(rule, catalogNames, words), rule, activelyBlocking: ruleBlockingGroupNow(rule, group.id, timezone, now) };
}

/** The sheet a category's mark opens. */
export function categorySheet(item: CategorySlotState): CategorySheetState {
  return {
    kind: "category",
    name: item.label,
    categoryId: item.slot ? item.slot.categoryId : null,
    domains: item.domains,
    rule: item.rule,
    upstream: item.check,
    activelyBlocking: item.blocking,
  };
}

/** Most category marks a closed card shows before "More"; a narrow row shows fewer. */
export const CLOSED_MARKS = 4;
/** Most other-category marks an open card shows before "More"; a narrow row shows fewer. */
export const OPEN_MARKS = 5;

/**
 * A card's marks: FamilyFi's own rules first, then the resolver's verdicts. The row shows a few
 * before "More"; open, a few more.
 */
export function cardMarks(slots: CategorySlotState[], { open, more }: { open: boolean; more: boolean }) {
  const ordered = [...slots.filter((item) => item.rule?.enabled), ...slots.filter((item) => !item.rule?.enabled)];
  const cap = open ? OPEN_MARKS : CLOSED_MARKS;
  return { ordered, pool: ordered, more, cap, ...rowOfMarks(ordered, more, cap) };
}

/** `hidden` is what the row hides collapsed, so expanded it still shows Fewer. */
function rowOfMarks(pool: CategorySlotState[], more: boolean, cap: number) {
  return { shown: more ? pool : pool.slice(0, cap), hidden: Math.max(0, pool.length - cap) };
}

/** A mark's column, and the gap and side padding of a card's row of marks. */
export const MARK_WIDTH = 52;
export const MARK_ROW_GAP = 12;
export const MARK_ROW_PADDING = 18;
/** The Internet mark, its 1px divider and the gaps either side, before a closed card's categories. */
const INTERNET_MARK_SPAN = MARK_WIDTH + MARK_ROW_GAP + 1 + MARK_ROW_GAP;

/** How many marks fit on one line of a card's row `width` wide, after the Internet mark when closed. */
export function marksRoom(width: number, open: boolean) {
  const inner = width - 2 * MARK_ROW_PADDING - (open ? 0 : INTERNET_MARK_SPAN);
  return Math.floor((inner + MARK_ROW_GAP) / (MARK_WIDTH + MARK_ROW_GAP));
}

/**
 * The marks a row with room for `room` marks shows, More included. When they do not all fit, More
 * takes the row's last place, so it never wraps onto a line of its own. Expanded, every mark shows
 * and the row wraps.
 */
export function fitCardMarks(marks: CardMarks, room: number): CardMarks {
  const { pool, cap } = marks;
  const fit = pool.length <= Math.min(cap, room) ? pool.length : Math.max(0, Math.min(cap, room - 1));
  return { ...marks, ...rowOfMarks(pool, marks.more, fit) };
}

export type CardMarks = ReturnType<typeof cardMarks>;

/** The "More" mark's words. */
export function moreMarkLabels(more: boolean, total: number, hidden: number, { t }: Words) {
  return {
    accessibilityLabel: more ? t("rules.marksShowFewer") : t("rules.marksShowAll", { hidden, count: total }),
    badge: more ? "–" : `+${hidden}`,
    word: t(more ? "rules.marksFewer" : "rules.marksMore"),
  };
}

/** When a category rule blocks it, in a sentence. */
export function categoryRuleWhen(rule: Pick<Rule, "mode" | "windows">, words: Words): string {
  if (rule.mode === "always") return words.t("rules.categoryAlways");
  const windows = (rule.windows ?? []).map((window) => windowTimes(window.start, window.end, words));
  // "A and B and C": each window's times, joined one by one.
  const times = windows.length ? windows.reduce((all, next) => listText([all, next], words)) : "";
  return words.t("rules.categoryWindows", { times });
}

/** The names UniFi gives its DPI categories and applications, keyed `category:<id>` and `app:<id>`. */
export type CatalogNames = Map<string, string>;

/**
 * What a card's marks need beyond the household: the DPI catalog's names (for app rules) and the
 * resolver's categories with every verdict, from which each card resolves its own — two kids on
 * different resolvers show different answers on the same page. A list that fails to load is empty.
 */
export async function loadFilterCatalog(
  request: ApiRequest,
): Promise<{ catalogNames: CatalogNames; upstreamCategories: UpstreamCategoryRow[] }> {
  const [catalogNames, upstreamCategories] = await Promise.all([readCatalogNames(request), loadUpstreamCategories(request)]);
  return { catalogNames: catalogNames.names, upstreamCategories };
}

/**
 * The DPI catalog's names alone, which change only with the console, unlike the verdicts; and
 * whether both lists were read, so a cache can keep only a whole one.
 */
export async function readCatalogNames(request: ApiRequest): Promise<{ names: CatalogNames; complete: boolean }> {
  type Item = { id: number | string; name: string };
  let complete = true;
  const missing = <T>(empty: T) => () => ((complete = false), empty);
  const [categories, applications] = await Promise.all([
    request<{ categories: Item[] }>("/api/v1/dpi/categories").catch(missing({ categories: [] as Item[] })),
    request<{ applications: Item[] }>("/api/v1/dpi/applications").catch(missing({ applications: [] as Item[] })),
  ]);
  const names: CatalogNames = new Map();
  for (const item of categories.categories) names.set(`category:${item.id}`, item.name);
  for (const item of applications.applications) names.set(`app:${item.id}`, item.name);
  return { names, complete };
}

/** The resolver's categories with every measured verdict; empty when they cannot be read. */
export async function loadUpstreamCategories(request: ApiRequest): Promise<UpstreamCategoryRow[]> {
  const upstream = await request<{ categories: UpstreamCategoryRow[] }>("/api/v1/upstream/categories").catch(() => ({
    categories: [] as UpstreamCategoryRow[],
  }));
  return upstream.categories;
}
