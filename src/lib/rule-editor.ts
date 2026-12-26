/**
 * The rule editor every client shows: the draft it edits, each edit, what it checks before saving,
 * what it sends, and its copy. A draft keeps a removed window until it is saved, so the window can
 * come back.
 */
import { listOrText, listText } from "@/i18n/format";
import type { Words } from "@/i18n/words";
import { BLOCKED_WEBSITES, dpiCategoryItem } from "./filter-items";
import type { HouseholdStore } from "./household-store";
import { appsPolicyName, rulePolicyNames, withWebsitesPolicyNames } from "./policy-names";
import { overlapNotices, ruleWritePlan, type RuleDraft, type RuleWrite } from "./rule-writes";
import { curatedLabel, MAX_RULE_NAME, ruleAppIds, ruleCategoryIds, ruleCategoryWebsites, ruleWebsites, type FilterPluginOffer, type FilterValue, type RulePlan, type RulePolicyProblem, ruleWebsiteSlots, type CategoryWebsites, MAX_RULE_WINDOWS, normalizeDomain, type Rule, type RuleKind, type RuleWindow } from "./rules";
import type { Group } from "./types";

export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

/** What a rule does: turn the internet off, or filter it. */
export type EditorKind = "internet" | "filter";

/** What a rule can do, as the editor offers it. */
export function ruleKinds({ t }: Words): { value: EditorKind; label: string }[] {
  return [
    { value: "internet", label: t("rules.kindInternet") },
    { value: "filter", label: t("rules.kindFilter") },
  ];
}

/** What picking a kind blocks, under the choice. */
export function kindNote(kind: EditorKind, { t }: Words): string {
  return t(kind === "internet" ? "rules.kindInternetNote" : "rules.kindFilterNote");
}

/** What it blocks, for a category rule whose categories have websites to block too. */
export function categoryWithWebsitesNote(domains: string[], ruleCategories: number, websiteCategories: string[], words: Words): string {
  const websites = listText(domains, words);
  const one = domains.length === 1;
  return ruleCategories === 1
    ? words.t(one ? "rules.categoryAndWebsite" : "rules.categoryAndWebsites", { websites })
    : words.t(one ? "rules.categoriesAndWebsite" : "rules.categoriesAndWebsites", { websites, categories: listText(websiteCategories, words), count: websiteCategories.length });
}

/** A new rule's first window: overnight, every day. */
export const DEFAULT_WINDOW: RuleWindow = { name: "", days: EVERY_DAY, start: "21:00", end: "07:00" };
/** "Add window": after school on weekdays. */
export const NEW_WINDOW: RuleWindow = { name: "", days: [1, 2, 3, 4, 5], start: "15:00", end: "18:00" };

/** A window being edited: `key` tells rows apart before a new window has an id. */
export type EditWindow = RuleWindow & { key: string; removed?: boolean };
export type EditorDraft = Omit<RuleDraft, "windows" | "kind" | "filterValues"> & {
  kind: EditorKind;
  scope: "group" | "network";
  networkIds: string[];
  enabled: boolean;
  windows: EditWindow[];
  /** A filter rule's selections, by the filter plugin's item ids. */
  filterValues: Record<string, FilterValue>;
};

let nextKey = 0;
export function keyed(window: RuleWindow): EditWindow {
  return { ...window, days: [...window.days], key: window.id ?? `new-${nextKey++}` };
}

export function fromRule(rule: Rule): EditorDraft {
  return {
    id: rule.id,
    name: rule.name,
    useGeneratedName: rule.useGeneratedName,
    // A kind this editor doesn't know stays as it is, and draws nothing to pick.
    kind: rule.kind as EditorKind,
    scope: rule.scope,
    groupIds: [...(rule.groupIds ?? [])],
    networkIds: [...(rule.networkIds ?? [])],
    enabled: rule.enabled,
    mode: rule.mode,
    windows: (rule.windows ?? []).map(keyed),
    filterValues: rule.filterValues ?? {},
  };
}

/** What a link into the editor can start a new rule with. */
export type RuleEditorParams = { kind: EditorKind; group?: string; target?: number; name?: string; domains?: string };

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * A new rule's starting point from a link's query: `kind`, `group`, `target`, `name` and
 * comma-separated `domains`.
 */
export function ruleEditorParams(search: Record<string, string | string[] | undefined>): RuleEditorParams {
  const kind: EditorKind = one(search.kind) === "filter" ? "filter" : "internet";
  const target = one(search.target) ? Number(one(search.target)) : undefined;
  return {
    kind,
    ...(one(search.group) ? { group: one(search.group) } : {}),
    ...(target !== undefined && Number.isFinite(target) ? { target } : {}),
    ...(one(search.name) !== undefined ? { name: one(search.name) } : {}),
    ...(one(search.domains) !== undefined ? { domains: one(search.domains) } : {}),
  };
}

/** A new rule: all internet starts scheduled with one overnight window; anything narrower starts always on. */
export function blankDraft(params: RuleEditorParams): EditorDraft {
  const { kind } = params;
  const scheduled = kind === "internet";
  const domains =
    kind === "filter" && params.domains
      ? params.domains
          .split(",")
          .map(normalizeDomain)
          .filter((item): item is string => Boolean(item))
      : [];
  return {
    id: "",
    name: (params.name ?? "").slice(0, MAX_RULE_NAME),
    useGeneratedName: false,
    kind,
    scope: "group",
    groupIds: params.group ? [params.group] : [],
    networkIds: [],
    enabled: true,
    mode: scheduled ? "scheduled" : "always",
    windows: scheduled ? [keyed(DEFAULT_WINDOW)] : [],
    filterValues: {
      ...(kind === "filter" && params.target !== undefined ? { [dpiCategoryItem(params.target)]: true } : {}),
      ...(domains.length > 0 ? { [BLOCKED_WEBSITES]: [...new Set(domains)] } : {}),
    },
  };
}

/** The draft as it would be saved: removed windows dropped, and none at all while always on. */
export function liveDraft(draft: EditorDraft): RuleDraft {
  return {
    ...draft,
    windows:
      draft.mode === "scheduled"
        ? draft.windows.filter((window) => !window.removed).map(({ id, name, days, start, end }) => ({ id, name, days, start, end }))
        : [],
  };
}

/** The windows still in the draft. */
export function liveWindows(draft: EditorDraft): EditWindow[] {
  return draft.windows.filter((window) => !window.removed);
}

/** The first thing stopping the draft from saving, or null. */
export function validateRuleDraft(draft: EditorDraft, { t }: Words): string | null {
  const scheduled = draft.mode === "scheduled";
  const windows = liveWindows(draft);
  if (!draft.name.trim()) return t("rules.needName");
  if (draft.scope === "group" && draft.groupIds.length === 0) return t("rules.needGroup");
  if (draft.scope === "network" && draft.networkIds.length === 0) return t("rules.needNetwork");
  if (draft.kind === "filter" && !Object.values(draft.filterValues).some(isOn)) return t("rules.needFilter");
  if (scheduled && windows.length === 0) return t("rules.needWindow");
  if (scheduled && windows.some((window) => window.days.length === 0)) return t("rules.needDay");
  if (scheduled && windows.some((window) => window.start === window.end)) return t("rules.needTimes");
  return null;
}

/** What saving sends: a PATCH of the saved rule, or a POST that also fixes the new rule's kind and scope. */
export function ruleSaveBody(draft: EditorDraft, saved: Pick<Rule, "id"> | null) {
  const current = liveDraft(draft);
  const body = {
    name: current.name.trim(),
    useGeneratedName: current.useGeneratedName,
    groupIds: draft.scope === "group" ? current.groupIds : undefined,
    networkIds: draft.scope === "network" ? draft.networkIds : undefined,
    mode: current.mode,
    windows: current.windows,
    ...(draft.kind === "filter" ? { filterValues: draft.filterValues } : {}),
  };
  return saved ? body : { ...body, kind: draft.kind, scope: draft.scope, enabled: true };
}

type Mutate = HouseholdStore["mutate"];

/** Save the draft; resolves to the store's payload (with the saved `rule`), or undefined when it failed. */
export function saveRule(mutate: Mutate, draft: EditorDraft, saved: Pick<Rule, "id"> | null, { t }: Words) {
  const body = ruleSaveBody(draft, saved);
  return mutate(
    (send) =>
      saved
        ? send<{ rule: Rule }>(`/api/v1/rules/${saved.id}`, { method: "PATCH", body })
        : send<{ rule: Rule }>("/api/v1/rules", { method: "POST", body }),
    { feedback: { notice: t(saved ? "rules.noticeSaved" : "rules.noticeCreated", { rule: body.name }) } },
  );
}

/** Delete a rule; it leaves the list once the server agrees. */
export function deleteRule(mutate: Mutate, saved: Pick<Rule, "id" | "name">, { t }: Words) {
  return mutate(async (send) => ({ ...(await send<object>(`/api/v1/rules/${saved.id}`, { method: "DELETE" })), removedRuleId: saved.id }), {
    feedback: { notice: t("rules.noticeDeleted", { rule: saved.name }) },
  });
}

/** Block something else: all internet is always for groups and scheduled, starting a window if none is left. */
export function changeKind(draft: EditorDraft, kind: EditorKind): EditorDraft {
  return {
    ...draft,
    kind,
    scope: kind === "internet" ? "group" : draft.scope,
    mode: kind === "internet" ? "scheduled" : draft.mode,
    filterValues: {},
    windows: kind === "internet" && draft.windows.every((window) => window.removed) ? [...draft.windows, keyed(DEFAULT_WINDOW)] : draft.windows,
  };
}

/** Always or scheduled; a scheduled rule with no window left gets the overnight one. */
export function changeMode(draft: EditorDraft, mode: EditorDraft["mode"]): EditorDraft {
  return {
    ...draft,
    mode,
    windows: mode === "scheduled" && liveWindows(draft).length === 0 ? [...draft.windows, keyed(DEFAULT_WINDOW)] : draft.windows,
  };
}

export function updateWindow(draft: EditorDraft, key: string, patch: Partial<Pick<EditWindow, "name" | "start" | "end" | "days">>): EditorDraft {
  return { ...draft, windows: draft.windows.map((window) => (window.key === key ? { ...window, ...patch } : window)) };
}

/** Turn a day on or off, keeping the days in order. */
export function toggleWindowDay(draft: EditorDraft, key: string, day: number): EditorDraft {
  const window = draft.windows.find((item) => item.key === key);
  if (!window) return draft;
  const days = window.days.includes(day) ? window.days.filter((item) => item !== day) : [...window.days, day].sort();
  return updateWindow(draft, key, { days });
}

/** A saved window is marked removed until the rule is saved, so it can be undone; an unsaved one just goes. */
export function removeWindow(draft: EditorDraft, key: string): EditorDraft {
  const window = draft.windows.find((item) => item.key === key);
  if (!window) return draft;
  if (window.id) return { ...draft, windows: draft.windows.map((item) => (item.key === key ? { ...item, removed: true } : item)) };
  return { ...draft, windows: draft.windows.filter((item) => item.key !== key) };
}

export function undoRemoveWindow(draft: EditorDraft, key: string): EditorDraft {
  return { ...draft, windows: draft.windows.map((item) => (item.key === key ? { ...item, removed: false } : item)) };
}

export function canAddWindow(draft: EditorDraft): boolean {
  return liveWindows(draft).length < MAX_RULE_WINDOWS;
}

export function addWindow(draft: EditorDraft): EditorDraft {
  return canAddWindow(draft) ? { ...draft, windows: [...draft.windows, keyed(NEW_WINDOW)] } : draft;
}

/** The websites the draft's own list blocks. */
export const draftWebsites = (draft: Pick<EditorDraft, "filterValues">): string[] => ruleWebsites(draft);

function withWebsites(draft: EditorDraft, websites: string[]): EditorDraft {
  const { [BLOCKED_WEBSITES]: _old, ...rest } = draft.filterValues;
  return { ...draft, filterValues: websites.length > 0 ? { ...rest, [BLOCKED_WEBSITES]: websites } : rest };
}

/** Add a typed website, or say why it is not one. Adding one already listed changes nothing. */
export function addDomain(draft: EditorDraft, raw: string, { t }: Words): { draft: EditorDraft; error?: string } {
  const domain = normalizeDomain(raw);
  if (!domain) return { draft, error: t("rules.notWebsite", { text: raw.trim() }) };
  const websites = draftWebsites(draft);
  return { draft: websites.includes(domain) ? draft : withWebsites(draft, [...websites, domain]) };
}

export function removeDomain(draft: EditorDraft, domain: string): EditorDraft {
  return withWebsites(draft, draftWebsites(draft).filter((item) => item !== domain));
}

/** Pick an item or drop it. An item that is off is left out, as the server stores it. */
export function toggleFilterItem(draft: EditorDraft, itemId: string): EditorDraft {
  const { [itemId]: value, ...rest } = draft.filterValues;
  return { ...draft, filterValues: value === true ? rest : { ...rest, [itemId]: true } };
}

/** Add or drop a group or network from the rule. */
/** What a rule applies to: people and things, or whole networks. Lock DNS and Block countries pick it the same way. */
export type AppliesTo = Pick<EditorDraft, "scope" | "groupIds" | "networkIds">;

export function toggleRuleGroup<T extends AppliesTo>(draft: T, groupId: string): T {
  const on = draft.groupIds.includes(groupId);
  return { ...draft, groupIds: on ? draft.groupIds.filter((id) => id !== groupId) : [...draft.groupIds, groupId] };
}

export function toggleRuleNetwork<T extends AppliesTo>(draft: T, networkId: string): T {
  const on = draft.networkIds.includes(networkId);
  return { ...draft, networkIds: on ? draft.networkIds.filter((id) => id !== networkId) : [...draft.networkIds, networkId] };
}

/** Whether two picks apply to the same things: the same scope, and the same groups or networks in it. */
export function sameAppliesTo(a: AppliesTo, b: AppliesTo): boolean {
  const list = (pick: AppliesTo) => [...(pick.scope === "group" ? pick.groupIds : pick.networkIds)].sort().join();
  return a.scope === b.scope && list(a) === list(b);
}

/** Whether a pick applies to anything at all. */
export function appliesToAny(pick: AppliesTo): boolean {
  return (pick.scope === "group" ? pick.groupIds : pick.networkIds).length > 0;
}

/** What a built-in rule's save sends for what it applies to: its scope and that scope's list. */
export function appliesToBody(pick: AppliesTo): { scope: AppliesTo["scope"]; groupIds?: string[]; networkIds?: string[] } {
  return pick.scope === "group" ? { scope: "group", groupIds: [...pick.groupIds].sort() } : { scope: "network", networkIds: [...pick.networkIds].sort() };
}

/** What the editor shows of the draft: its UniFi names, what saving writes, overlapping windows and whether it changed. */
/** `categoryWebsites`: the websites each category blocks too, from `GET /upstream/categories` (`categoryWebsitesOf`). */
export function ruleEditorState(draft: EditorDraft, saved: Rule | null, categoryWebsites: CategoryWebsites = {}, words: Words) {
  const { t } = words;
  const current = liveDraft(draft);
  const windows = liveWindows(draft);
  const scheduled = draft.mode === "scheduled";
  const id = saved?.id ?? "new0";
  const websiteDomains = ruleCategoryWebsites(current, categoryWebsites);
  const websites = websiteDomains.length > 0;
  /** The categories those websites are for, by their FamilyFi names ("Video"). */
  const websiteCategories = ruleWebsiteSlots(current, categoryWebsites).map((slot) => curatedLabel(slot, words));
  /** How many categories the rule blocks, which "the category" or "the categories" follows. */
  const ruleCategoryCount = new Set(ruleCategoryIds(current)).size;
  const names = rulePolicyNames({ ...current, id });
  const blocked = ruleCategoryCount + ruleAppIds(current).length;
  // As the server names them: a websites entry beside a category's or an app's, and an apps entry beside a category's.
  const policyNames = [
    ...withWebsitesPolicyNames(names, websites || (draftWebsites(draft).length > 0 && blocked > 0)),
    ...(ruleCategoryCount > 0 && blocked > ruleCategoryCount ? names.map(appsPolicyName) : []),
  ];
  const writes: RuleWrite[] = ruleWritePlan(saved ? liveDraft(fromRule(saved)) : null, { ...current, id }, categoryWebsites, words);
  const kind = ruleKinds(words).find((item) => item.value === draft.kind)?.label ?? t("rules.someRule");
  const summary = [kind, scheduled ? t("rules.summaryWindows", { count: windows.length }) : t("rules.summaryAlways")].join(" · ");
  return {
    title: draft.name.trim() || saved?.name || t("rules.newRule"),
    summary,
    scheduled,
    windows,
    policyNames,
    websites,
    websiteCategories,
    ruleCategoryCount,
    websiteDomains,
    writes,
    overlaps: scheduled ? overlapNotices(windows, words) : [],
    dirty: !saved || JSON.stringify(current) !== JSON.stringify(liveDraft(fromRule(saved))),
  };
}

/** The networks FamilyFi manages, which a rule can cover whole. */
export function managedNetworks<T extends { id: string }>(unifi: { networks: T[]; manageAllNetworks: boolean; managedNetworkIds: string[] } | null | undefined): T[] {
  return (unifi?.networks ?? []).filter((network) => unifi?.manageAllNetworks || unifi?.managedNetworkIds.includes(network.id));
}

/** Where the editor goes back to: the group's rules it came from, or every rule. */
export function ruleEditorBack(returnGroup: string | null, groups: Pick<Group, "id" | "name">[], { t }: Words): { href: string; label: string } {
  if (!returnGroup) return { href: "/rules", label: t("rules.allRules") };
  const name = groups.find((group) => group.id === returnGroup)?.name;
  return { href: `/rules?group=${returnGroup}`, label: name === undefined ? t("rules.rulesForGroup") : t("rules.rulesFor", { name }) };
}

export function ruleEditorCopy(words: Words) {
  const { t } = words;
  return {
    create: t("rules.create"),
    save: t("rules.save"),
    deleteRule: t("rules.deleteRule"),
    unsaved: t("rules.unsaved"),
    notFound: t("rules.notFound"),
    notFoundTitle: t("rules.notFoundTitle"),
    notFoundLine: t("rules.notFoundLine"),
    builtIn: t("rules.quarantineLocked"),
    name: { title: t("rules.nameTitle"), note: t("rules.nameNote"), label: t("rules.nameLabel"), placeholder: t("rules.namePlaceholder") },
    policyNames: {
      one: t("rules.policyName"),
      many: t("rules.policyNamesWindows"),
      /** A category rule whose categories list websites to block too has a websites entry beside each window's. */
      websitesOne: t("rules.policyNames"),
      websitesMany: t("rules.policyNamesWebsites"),
      filter: t("rules.policyNames"),
      /** Under the names when the Categories lists couldn't be read for a category rule. */
      websitesUnknown: t("rules.policyWebsitesUnknown"),
      useRuleName: t("rules.policyUseRuleName"),
      useGenerated: t("rules.policyUseGenerated"),
      oneNote: t("rules.policyNote"),
      manyNote: t("rules.policyNoteWindows"),
      /** After the note on names: why the rule has a websites entry beside each entry. */
      websitesNote: (categories: string[], domains: string[]) =>
        t(domains.length === 1 ? "rules.policyMissedWebsite" : "rules.policyMissedWebsites", {
          categories: listText(categories, words),
          websites: listText(domains, words),
          count: categories.length,
        }),
    },
    blocks: { title: t("rules.blocksTitle"), savedKind: t("rules.blocksSavedKind") },
    domains: { label: t("rules.websiteAdd"), placeholder: t("rules.websitePlaceholder"), note: t("rules.websiteNote") },
    when: {
      title: t("rules.when"),
      note: t("rules.windowsNote"),
      /** `one`: the rule blocks one category, not several. */
      websitesNote: (one: boolean) => t(one ? "rules.windowsNoteCategory" : "rules.windowsNoteCategories"),
      always: t("rules.always"),
      scheduled: t("rules.scheduled"),
      alwaysNote: t("rules.alwaysNote"),
      /** A Filter rule: the service decides its entries, and "What FamilyFi will set up" lists them. */
      filterNote: t("rules.windowsNoteFilter"),
      filterAlwaysNote: t("rules.alwaysNoteFilter"),
      alwaysWebsitesNote: (one: boolean) => t(one ? "rules.alwaysNoteCategory" : "rules.alwaysNoteCategories"),
      removed: t("rules.windowRemoved"),
      undo: t("rules.windowUndo"),
      newWindow: t("rules.windowNew"),
      lastWindow: t("rules.windowLast"),
      overlap: t("rules.windowsOverlapNote"),
      add: t("rules.windowAdd"),
      addNote: t("rules.windowAddNote"),
      addWebsitesNote: (one: boolean) => t(one ? "rules.windowAddNoteCategory" : "rules.windowAddNoteCategories"),
    },
    appliesTo: {
      title: t("rules.appliesTo"),
      note: t("rules.appliesToNote"),
      groups: t("rules.appliesToGroups"),
      networks: t("rules.appliesToNetworks"),
      groupsLabel: t("rules.groupsLabel"),
      networksLabel: t("rules.networksLabel"),
      internetNote: t("rules.appliesToInternetNote"),
    },
    /** `service`: the filtering service's name, or undefined until it is known. */
    filter: {
      note: (service: string | undefined) => (service === undefined ? t("rules.filterNoteNoService") : t("rules.filterNote", { service })),
      parental: { title: t("rules.filterParental"), note: t("rules.filterParentalNote") },
      privacy: { title: t("rules.filterPrivacy"), note: t("rules.filterPrivacyNote") },
      turnedOnFor: (name: string) => t("rules.filterTurnedOnFor", { name }),
      /** The other items that would do instead of the one turned on. */
      instead: (names: string[]) => t("rules.filterInstead", { names: listOrText(names, words) }),
      schedules: (service: string) => t("rules.filterSchedules", { service }),
      setUp: {
        title: t("rules.setUpTitle"),
        note: (service: string | undefined) => (service === undefined ? t("rules.setUpNoteNoService") : t("rules.setUpNote", { service })),
        none: (service: string) => t("rules.setUpNone", { service }),
        unknown: (service: string | undefined) => (service === undefined ? t("rules.setUpUnknownNoService") : t("rules.setUpUnknown", { service })),
      },
      categories: { title: t("rules.filterCategories"), note: t("rules.filterCategoriesNote") },
      more: {
        title: t("rules.filterMore"),
        note: (service: string) => t("rules.filterMoreNote", { service }),
        search: t("rules.filterMoreSearch"),
        none: (service: string) => t("rules.filterMoreNone", { service }),
      },
      websites: { title: t("rules.filterWebsites"), note: t("rules.filterWebsitesNote") },
      notOffered: {
        title: (service: string) => t("rules.filterNotOffered", { service }),
        note: (names: string, count: number) => t("rules.filterNotOfferedNote", { names, count }),
        remove: (count: number) => t("rules.filterNotOfferedRemove", { count }),
      },
    },
    writes: { title: t("rules.writesTitle"), note: t("rules.writesNote") },
  };
}

/** Whether a filter value is on: true, or a list with something in it. */
const isOn = (value: FilterValue | undefined) => value === true || (Array.isArray(value) && value.length > 0);

/** A new filter rule's starting values: each offered item's default that is on or not empty. */
export function defaultFilterValues(offer: FilterPluginOffer): Record<string, FilterValue> {
  return Object.fromEntries(offer.items.filter((item) => isOn(item.defaultValue)).map((item) => [item.id, item.defaultValue]));
}

/**
 * Turns on the first item a problem needs, when the draft has none of them on. Only a problem about
 * an item that is on counts: a switch that is on, or a list with something in it. `instead` holds
 * the other items that would do.
 */
export function applyFilterNeeds(
  draft: EditorDraft,
  problems: RulePolicyProblem[],
): { draft: EditorDraft; added: { itemId: string; field: string; message: string; instead: string[] } | null } {
  const problem = problems.find((item) => item.needs?.length && isOn(draft.filterValues[item.field]) && !item.needs.some((id) => draft.filterValues[id] === true));
  const [itemId, ...instead] = problem?.needs ?? [];
  if (!problem || itemId === undefined) return { draft, added: null };
  return { draft: { ...draft, filterValues: { ...draft.filterValues, [itemId]: true } }, added: { itemId, field: problem.field, message: problem.message, instead } };
}

/** The plan's entries as the write list shows them. */
export function filterWrites(plan: Pick<RulePlan, "entries">, groupNames: Map<string, string>, words: Words): RuleWrite[] {
  const verbs = { new: "NEW", changed: "CHANGE", removed: "DELETE" } as const; // not shown: codes
  return plan.entries.map((entry) => {
    const groups = entry.impact.mode === "groups" ? entry.impact.groupIds.map((id) => groupNames.get(id) ?? id) : [];
    const { kind } = entry; // the server's word for it
    const detail = entry.change === "removed" || groups.length === 0 ? words.t("rules.setUpEntry", { kind }) : words.t("rules.setUpEntryFor", { kind, groups: listText(groups, words) });
    return { verb: verbs[entry.change], name: entry.name, detail };
  });
}

/** A window's name, or its place in the list. */
export function windowTitle(window: Pick<RuleWindow, "name">, index: number, { t }: Words): string {
  return window.name || t("rules.windowNumber", { number: index + 1 });
}

/** A window's two times: when internet goes off and comes back, or when the narrower block starts and ends. */
export function windowTimeLabels(kind: RuleKind | EditorKind, { t }: Words): { start: string; end: string } {
  return kind === "internet" ? { start: t("rules.windowOffline"), end: t("rules.windowBackOn") } : { start: t("rules.windowBlocked"), end: t("rules.windowUntil") };
}

/** What deleting a saved rule says before it goes. */
export function deleteRuleCopy(saved: Pick<Rule, "name" | "policyNames">, { t }: Words) {
  return {
    title: t("rules.deleteTitle", { rule: saved.name }),
    message: t("rules.deleteBody"),
    cancel: t("rules.cancel"),
    confirm: t("rules.deleteConfirm"),
  };
}
