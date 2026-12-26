/**
 * The sheet behind a category or app mark, as every client shows it.
 *
 * Four states, following the same precedence as the mark: a FamilyFi policy we own comes first,
 * and when there is none the sheet reports what this group's own resolver is doing — already
 * blocked, partially blocked, or nothing at all.
 *
 * The upstream states are reports, not controls. FamilyFi did not block it and cannot unblock it,
 * so the only action offered is still to create our own policy, which is worth doing when a
 * household wants a schedule or wants it to survive a resolver change.
 */
import { listText } from "@/i18n/format";
import type { Words } from "@/i18n/words";
import type { ApiRequest } from "./api-client";
import type { CategorySheetState } from "./category-marks";
import { daysLabel, windowTimes } from "./display";
import { dpiAppItem, dpiCategoryItem } from "./filter-items";
import { curatedLabel, CURATED_CATEGORY_SLOTS, groupLift, ruleCategoryIds, rulePaused } from "./rules";
import type { Group } from "./types";
import { checkedAgo } from "./upstream";

/** What the sheet's main button does: turn the rule off, turn it on, create one, or link to a Websites rule. */
export type FilterSheetAction = "turnOff" | "enable" | "create" | "websites";

/** One row of the sheet: its main action, or the way to the rule editor. */
export type FilterSheetChoice = { id: "action" | "edit"; label: string; note: string };

export function filterSheetCopy(group: Pick<Group, "id" | "name">, state: CategorySheetState, now = Date.now(), words: Words) {
  const { t } = words;
  /**
   * Two different questions, deliberately kept apart.
   *
   * `owned` decides which *control* to offer, and turns on rule existence: a scheduled rule sitting
   * outside its window still needs a Turn off button, not an offer to create the policy it already
   * has.
   *
   * `on` decides what the sheet *reports*, and is true only while the rule is actually blocking.
   * Outside its window the honest report is whatever the resolver is doing.
   */
  const owned = Boolean(state.rule?.enabled);
  // A rule paused for everyone, or paused or unblocked for this group, is on but not blocking.
  const at = new Date(now);
  const everyone = Boolean(owned && state.rule?.pause && rulePaused(state.rule, at));
  const lift = !owned || !state.rule ? null : everyone ? { kind: "pause" as const } : groupLift(state.rule, group.id, at);
  const on = !lift && (state.kind === "category" ? state.activelyBlocking : (state.activelyBlocking ?? owned));
  const upstream = state.kind === "category" ? state.upstream : null;
  /** On but out of window: say so, rather than implying no policy exists. */
  const scheduledIdle = owned && !on;
  const upstreamBlocked = !on && upstream?.verdict === "blocked";
  const upstreamPartial = !on && upstream?.verdict === "partial";
  const checked = upstream ? t("rules.sheetChecked", { ago: checkedAgo(upstream.checkedAt, now, words) }) : "";

  /** UniFi has no category for it, so FamilyFi can only block its websites. */
  const websitesOnly = state.kind === "category" && state.categoryId === null && !state.rule;
  const shared = (state.rule?.groupIds?.length ?? 0) > 1;
  // The rule goes by its own name, never by the category or app it blocks (docs/group-states.md).
  const rule = state.rule?.name ?? state.name;
  // Everything the rule blocks, since turning it off unblocks all of it ("Video and Social").
  const things = (() => {
    const ids = state.rule ? ruleCategoryIds(state.rule) : [];
    const slots = ids.flatMap((id) => CURATED_CATEGORY_SLOTS.find((slot) => slot.categoryId === id) ?? []);
    if (ids.length < 2 || slots.length < ids.length) return state.name;
    return listText(slots.map((slot) => curatedLabel(slot, words)), words);
  })();
  const { name } = group;
  const category = state.name;
  const body = (): string[] => {
    if (on) return [t("rules.sheetBlocking", { rule, things }), shared ? t("rules.sheetTurnsOffForAll") : ""];
    if (lift) {
      const allowed = lift.kind === "allow";
      return [
        everyone
          ? t(allowed ? "rules.sheetAllowedForAll" : "rules.sheetPausedForAll", { rule, things })
          : t(allowed ? "rules.sheetAllowedFor" : "rules.sheetPausedFor", { rule, name, things }),
      ];
    }
    if (scheduledIdle) return [t("rules.sheetIdle", { rule, things }), upstreamBlocked ? t("rules.sheetIdleResolver") : ""];
    if (upstreamBlocked) return [t("rules.sheetResolverBlocks", { name, category }), checked, t("rules.sheetResolverBlocksNote")];
    if (upstreamPartial) {
      return [t("rules.sheetResolverPartly", { name, category, blocked: upstream!.blockedCount, count: upstream!.totalCount }), checked, t("rules.sheetResolverPartlyNote")];
    }
    return [state.rule ? t("rules.sheetTurnsOn", { rule }) : t("rules.sheetCreates", { category, name })];
  };
  const domainCount = state.kind === "category" ? state.domains.length : 0;
  const websitesNote = () => [t("rules.sheetNoCategory", { category }), domainCount ? t("rules.sheetWebsites", { count: domainCount }) : t("rules.sheetNoWebsites")];
  const action: FilterSheetAction = websitesOnly ? "websites" : owned ? "turnOff" : state.rule ? "enable" : "create";
  // A question, like every other choice sheet's title; the body says what is happening now.
  const heading =
    action === "turnOff"
      ? t("rules.sheetTitleOff", { rule })
      : action === "enable"
        ? t("rules.sheetTitleOn", { rule })
        : t(action === "websites" ? "rules.sheetTitleWebsites" : "rules.sheetTitleBlock", { category, name });

  return {
    heading,
    body: (websitesOnly ? websitesNote() : body()).filter(Boolean).join(" "),
    /** A scheduled rule's windows, one line each. */
    windows: state.rule?.mode === "scheduled" ? (state.rule.windows ?? []).map((window) => `${window.name ? `${window.name} · ` : ""}${windowTimes(window.start, window.end, words)} · ${daysLabel(window.days, words)}`) : [],
    action,
    /**
     * The sheet's rows, as the Block and Pause sheets draw theirs: `action` runs `action` (or, for
     * "websites", opens a new Websites rule), `edit` opens the rule editor. A rule that is off
     * only offers to turn back on.
     */
    choices: (websitesOnly
      ? [{ id: "action", label: t("rules.sheetWebsitesChoice"), note: t("rules.sheetWebsitesChoiceNote") }]
      : owned
        ? [
            { id: "action", label: t("rules.sheetOffChoice", { rule }), note: t(on ? "rules.sheetOffNoteNow" : "rules.sheetOffNote") },
            { id: "edit", label: t("rules.sheetEditChoice"), note: t("rules.sheetEditNote") },
          ]
        : state.rule
          ? [{ id: "action", label: t("rules.sheetOnChoice"), note: t("rules.sheetOnNote") }]
          : [
              { id: "action", label: t("rules.sheetAllDay"), note: t("rules.sheetAllDayNote") },
              { id: "edit", label: t("rules.sheetSchedule"), note: t("rules.sheetScheduleNote") },
            ]) satisfies FilterSheetChoice[] as FilterSheetChoice[],
    cancel: t("rules.cancel"),
    /** A phone showing a cached household can't change the rule until it reconnects. */
    stale: t("rules.sheetStale"),
  };
}

/** The name a rule created from the sheet gets: saved as written here, in the language shown. */
export function filterRuleName(group: Pick<Group, "name">, state: Pick<CategorySheetState, "name">, { t }: Words): string {
  return t("rules.nameFor", { thing: state.name, name: group.name }).slice(0, 60);
}

/**
 * The sheet's write: turn the rule off, turn it on, or create an always-on category rule for this
 * group, through the household store's `mutate`, which reports a failure itself. There is nothing
 * to send for a category UniFi cannot block.
 */
export async function applyFilterAction(
  mutate: (run: (request: ApiRequest) => Promise<unknown>) => Promise<unknown>,
  group: Pick<Group, "id" | "name">,
  state: CategorySheetState,
  action: Exclude<FilterSheetAction, "websites">,
  words: Words,
) {
  const rule = state.rule;
  if (action === "turnOff" && rule) return mutate((send) => send(`/api/v1/rules/${rule.id}/enable`, { method: "POST", body: { enabled: false } }));
  if (action === "enable" && rule) return mutate((send) => send(`/api/v1/rules/${rule.id}/enable`, { method: "POST", body: { enabled: true } }));
  if (action === "create" && state.kind === "category" && !rule && state.categoryId !== null) {
    const categoryId = state.categoryId;
    return mutate((send) =>
      send("/api/v1/rules", {
        method: "POST",
        body: { name: filterRuleName(group, state, words), kind: "filter", scope: "group", groupIds: [group.id], filterValues: { [dpiCategoryItem(categoryId)]: true }, mode: "always" },
      }),
    );
  }
  throw new Error(words.t("rules.sheetNothing"));
}

/** "Block its websites": a new Websites rule for this group, named and filled from the category. */
export function filterWebsitesHref(group: Pick<Group, "id" | "name">, state: CategorySheetState, words: Words): string {
  if (state.kind !== "category") return "";
  const domains = state.domains.length ? `&domains=${encodeURIComponent(state.domains.join(","))}` : "";
  return `/rules/new?kind=filter&group=${group.id}&name=${encodeURIComponent(filterRuleName(group, state, words))}${domains}`;
}

/** "Edit rule and schedule": the rule's own page, or a new category rule for this group. */
export function filterEditHref(group: Pick<Group, "id">, state: CategorySheetState): string {
  if (state.rule) return `/rules/${state.rule.id}`;
  return `/rules/new?kind=filter&target=${state.kind === "category" ? state.categoryId : ""}&group=${group.id}`;
}

/** Where a row goes: the rule editor for "edit", a new Websites rule for "Block its websites", or nowhere (it writes). */
export function filterChoiceHref(group: Pick<Group, "id" | "name">, state: CategorySheetState, action: FilterSheetAction, choice: Pick<FilterSheetChoice, "id">, words: Words): string {
  if (choice.id === "edit") return filterEditHref(group, state);
  return action === "websites" ? filterWebsitesHref(group, state, words) : "";
}

/** When a Scheduled app rule from the Block an app form blocks: overnight, every day. */
export const APP_NIGHT_WINDOW = { name: "", days: [0, 1, 2, 3, 4, 5, 6], start: "21:00", end: "07:00" } as const;

/** What blocking an app for a group says. */
export function addAppCopy(group: Pick<Group, "name">, words: Words) {
  const { t } = words;
  const times = windowTimes(APP_NIGHT_WINDOW.start, APP_NIGHT_WINDOW.end, words);
  return {
    title: t("rules.appTitle"),
    body: t("rules.appBody", { name: group.name }),
    app: t("rules.someApp"),
    search: t("rules.searchApps"),
    picker: t("rules.someApp"),
    pick: t("rules.appSelect"),
    enforcement: t("rules.appEnforcement"),
    always: t("rules.always"),
    scheduled: t("rules.scheduled"),
    /** Under the control once Scheduled is picked: when it will block. */
    scheduledNote: t("rules.appScheduledNote", { times }),
    cancel: t("rules.cancel"),
    create: t("rules.appCreate"),
    loadFailed: t("rules.appLoadFailed"),
    createFailed: t("rules.appCreateFailed"),
  };
}

/** Block an app for a group, always or overnight every day; the store reports a failure itself. */
export function createAppRule(
  mutate: (run: (request: ApiRequest) => Promise<unknown>) => Promise<unknown>,
  group: Pick<Group, "id" | "name">,
  app: { id: number; name: string } | undefined,
  appId: number,
  mode: "always" | "scheduled",
  { t }: Words,
) {
  return mutate((send) =>
    send("/api/v1/rules", {
      method: "POST",
      body: {
        name: t("rules.nameFor", { thing: app?.name ?? t("rules.someApp"), name: group.name }).slice(0, 60),
        kind: "filter",
        scope: "group",
        groupIds: [group.id],
        filterValues: { [dpiAppItem(appId)]: true },
        mode,
        ...(mode === "scheduled" ? { windows: [{ ...APP_NIGHT_WINDOW, days: [...APP_NIGHT_WINDOW.days] }] } : {}),
      },
    }),
  );
}
