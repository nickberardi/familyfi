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
import type { ApiRequest } from "./api-client";
import type { CategorySheetState } from "./category-marks";
import { daysLabel, windowTimes } from "./display";
import { CURATED_CATEGORY_SLOTS, groupLift, rulePaused } from "./rules";
import type { Group } from "./types";
import { checkedAgo } from "./upstream";

/** What the sheet's main button does: turn the rule off, turn it on, create one, or link to a Websites rule. */
export type FilterSheetAction = "turnOff" | "enable" | "create" | "websites";

/** One row of the sheet: its main action, or the way to the rule editor. */
export type FilterSheetChoice = {
  id: "action" | "edit";
  label: string;
  note: string;
};

export function filterSheetCopy(
  group: Pick<Group, "id" | "name">,
  state: CategorySheetState,
  now = Date.now(),
) {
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
  const everyone = Boolean(
    owned && state.rule?.pause && rulePaused(state.rule, at),
  );
  const lift =
    !owned || !state.rule
      ? null
      : everyone
        ? state.rule.pause
        : groupLift(state.rule, group.id, at);
  const on =
    !lift &&
    (state.kind === "category"
      ? state.activelyBlocking
      : (state.activelyBlocking ?? owned));
  const upstream = state.kind === "category" ? state.upstream : null;
  /** On but out of window: say so, rather than implying no policy exists. */
  const scheduledIdle = owned && !on;
  const upstreamBlocked = !on && upstream?.verdict === "blocked";
  const upstreamPartial = !on && upstream?.verdict === "partial";
  const measured = upstream
    ? ` Checked ${checkedAgo(upstream.checkedAt, now)}.`
    : "";

  /** UniFi has no category for it, so FamilyFi can only block its websites. */
  const websitesOnly =
    state.kind === "category" && state.categoryId === null && !state.rule;
  const shared = (state.rule?.groupIds?.length ?? 0) > 1;
  // The rule goes by its own name, never by the category or app it blocks (docs/group-states.md).
  const ruleName = state.rule?.name ?? state.name;
  // Everything the rule blocks, since turning it off unblocks all of it ("Video and Social").
  const blocks = (() => {
    const ids =
      state.rule?.kind === "category" ? (state.rule.targetIds ?? []) : [];
    const labels = ids.map(
      (id) =>
        CURATED_CATEGORY_SLOTS.find((slot) => slot.categoryId === id)?.label,
    );
    if (labels.length < 2 || labels.some((label) => !label)) return state.name;
    const known = labels as string[];
    return `${known.slice(0, -1).join(", ")} and ${known.at(-1)}`;
  })();
  const body = on
    ? `The “${ruleName}” rule blocks ${blocks}.${
        shared ? " Turning it off turns it off for every group it covers." : ""
      }`
    : lift
      ? `The “${ruleName}” rule is ${lift.kind === "allow" ? "lifted" : "paused"} ${everyone ? "for everyone" : `for ${group.name}`}, so it isn't blocking ${blocks} now.`
      : scheduledIdle
        ? `The “${ruleName}” rule blocks ${blocks} on a schedule, and this is not one of its hours.${
            upstreamBlocked
              ? " Its DNS resolver is blocking it anyway right now."
              : ""
          }`
        : upstreamBlocked
          ? `${group.name}'s DNS resolver already blocks every ${state.name} domain we test.${measured} FamilyFi is not doing it, so it cannot schedule or pause it. Block it here if you want that.`
          : upstreamPartial
            ? `${group.name}'s DNS resolver blocks ${upstream!.blockedCount} of ${upstream!.totalCount} ${state.name} domains we test.${measured} Block it here to cover the rest.`
            : state.rule
              ? `Turns “${state.rule.name}” back on with its own schedule.`
              : `${state.name} apps and sites stop working on ${group.name}'s devices. Everything else stays on.`;
  const domainCount = state.kind === "category" ? state.domains.length : 0;
  const websitesNote = `Your gateway has no ${state.name} category, so FamilyFi can't block it as one. ${
    domainCount
      ? `A Websites rule can block the ${domainCount} ${domainCount === 1 ? "website" : "websites"} this category checks.`
      : "Add its websites on the Categories page, or block them with a Websites rule."
  }`;
  const action: FilterSheetAction = websitesOnly
    ? "websites"
    : owned
      ? "turnOff"
      : state.rule
        ? "enable"
        : "create";
  // A question, like every other choice sheet's title; the body says what is happening now.
  const heading =
    action === "turnOff"
      ? `Turn off ${ruleName}?`
      : action === "enable"
        ? `Turn on ${ruleName}?`
        : action === "websites"
          ? `Block ${state.name}'s websites for ${group.name}?`
          : `Block ${state.name} for ${group.name}?`;

  return {
    heading,
    body: websitesOnly ? websitesNote : body,
    /** A scheduled rule's windows, one line each. */
    windows:
      state.rule?.mode === "scheduled"
        ? (state.rule.windows ?? []).map(
            (window) =>
              `${window.name ? `${window.name} · ` : ""}${windowTimes(window.start, window.end)} · ${daysLabel(window.days)}`,
          )
        : [],
    action,
    /**
     * The sheet's rows, as the Block and Pause sheets draw theirs: `action` runs `action` (or, for
     * "websites", opens a new Websites rule), `edit` opens the rule editor. A rule that is off
     * only offers to turn back on.
     */
    choices: (websitesOnly
      ? [
          {
            id: "action",
            label: "Block its websites",
            note: "with a Websites rule",
          },
        ]
      : owned
        ? [
            {
              id: "action",
              label: `Turn off ${ruleName}`,
              note: on ? "unblocks now" : "turns it off",
            },
            {
              id: "edit",
              label: "Edit rule and schedule",
              note: "change the times",
            },
          ]
        : state.rule
          ? [{ id: "action", label: "Turn on", note: "its own schedule" }]
          : [
              { id: "action", label: "All day, every day", note: "starts now" },
              { id: "edit", label: "On a schedule…", note: "choose the times" },
            ]) satisfies FilterSheetChoice[] as FilterSheetChoice[],
    cancel: "Cancel",
    /** A phone showing a cached household can't change the rule until it reconnects. */
    stale: "Cached household — connect to FamilyFi to change this rule.",
  };
}

/** The name a rule created from the sheet gets. */
export function filterRuleName(
  group: Pick<Group, "name">,
  state: Pick<CategorySheetState, "name">,
): string {
  return `${state.name} for ${group.name}`.slice(0, 60);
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
) {
  const rule = state.rule;
  if (action === "turnOff" && rule)
    return mutate((send) =>
      send(`/api/v1/rules/${rule.id}/off`, { method: "POST", body: {} }),
    );
  if (action === "enable" && rule)
    return mutate((send) =>
      send(`/api/v1/rules/${rule.id}`, {
        method: "PATCH",
        body: { enabled: true },
      }),
    );
  if (
    action === "create" &&
    state.kind === "category" &&
    !rule &&
    state.categoryId !== null
  ) {
    const categoryId = state.categoryId;
    return mutate((send) =>
      send("/api/v1/rules", {
        method: "POST",
        body: {
          name: filterRuleName(group, state),
          kind: "category",
          scope: "group",
          groupIds: [group.id],
          targetIds: [categoryId],
          mode: "always",
        },
      }),
    );
  }
  throw new Error("Nothing to create.");
}

/** "Block its websites": a new Websites rule for this group, named and filled from the category. */
export function filterWebsitesHref(
  group: Pick<Group, "id" | "name">,
  state: CategorySheetState,
): string {
  if (state.kind !== "category") return "";
  const domains = state.domains.length
    ? `&domains=${encodeURIComponent(state.domains.join(","))}`
    : "";
  return `/rules/new?kind=domain&group=${group.id}&name=${encodeURIComponent(filterRuleName(group, state))}${domains}`;
}

/** "Edit rule and schedule": the rule's own page, or a new category rule for this group. */
export function filterEditHref(
  group: Pick<Group, "id">,
  state: CategorySheetState,
): string {
  if (state.rule) return `/rules/${state.rule.id}`;
  return `/rules/new?kind=category&target=${state.kind === "category" ? state.categoryId : ""}&group=${group.id}`;
}

/** Where a row goes: the rule editor for "edit", a new Websites rule for "Block its websites", or nowhere (it writes). */
export function filterChoiceHref(
  group: Pick<Group, "id" | "name">,
  state: CategorySheetState,
  action: FilterSheetAction,
  choice: Pick<FilterSheetChoice, "id">,
): string {
  if (choice.id === "edit") return filterEditHref(group, state);
  return action === "websites" ? filterWebsitesHref(group, state) : "";
}

/** When a Scheduled app rule from the Block an app form blocks: overnight, every day. */
export const APP_NIGHT_WINDOW = {
  name: "",
  days: [0, 1, 2, 3, 4, 5, 6],
  start: "21:00",
  end: "07:00",
} as const;

/** What blocking an app for a group says. */
export function addAppCopy(group: Pick<Group, "name">) {
  return {
    title: "Block an app",
    body: `Blocks an app for ${group.name}.`,
    app: "App",
    search: "Search apps",
    picker: "App",
    pick: "Select…",
    enforcement: "Enforcement",
    always: "Always",
    scheduled: "Scheduled",
    /** Under the control once Scheduled is picked: when it will block. */
    scheduledNote: `Blocks ${windowTimes(APP_NIGHT_WINDOW.start, APP_NIGHT_WINDOW.end)} every day. Change it on the rule’s page.`,
    cancel: "Cancel",
    create: "Block",
    loadFailed: "Could not load the list of apps.",
    createFailed: "Could not block the app.",
  } as const;
}

/** Block an app for a group, always or overnight every day; the store reports a failure itself. */
export function createAppRule(
  mutate: (run: (request: ApiRequest) => Promise<unknown>) => Promise<unknown>,
  group: Pick<Group, "id" | "name">,
  app: { id: number; name: string } | undefined,
  appId: number,
  mode: "always" | "scheduled",
) {
  return mutate((send) =>
    send("/api/v1/rules", {
      method: "POST",
      body: {
        name: `${app?.name ?? "App"} for ${group.name}`.slice(0, 60),
        kind: "app",
        scope: "group",
        groupIds: [group.id],
        targetIds: [appId],
        mode,
        ...(mode === "scheduled"
          ? {
              windows: [
                { ...APP_NIGHT_WINDOW, days: [...APP_NIGHT_WINDOW.days] },
              ],
            }
          : {}),
      },
    }),
  );
}
