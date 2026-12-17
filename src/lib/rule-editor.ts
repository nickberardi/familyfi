/**
 * The rule editor every client shows: the draft it edits, each edit, what it checks before saving,
 * what it sends, and its copy. A draft keeps a removed window until it is saved, so the window can
 * come back.
 */
import { BLOCKED_WEBSITES, dpiAppItem, dpiCategoryItem } from "./filter-items";
import type { HouseholdStore } from "./household-store";
import { appsPolicyName, rulePolicyNames, withWebsitesPolicyNames } from "./policy-names";
import { overlapNotices, ruleWritePlan, type RuleDraft, type RuleWrite } from "./rule-writes";
import { MAX_RULE_NAME, ruleAppIds, ruleCategoryIds, ruleCategoryWebsites, ruleWebsites, type FilterPluginOffer, type FilterValue, type RulePlan, type RulePolicyProblem, ruleWebsiteSlots, type CategoryWebsites, MAX_RULE_WINDOWS, normalizeDomain, type Rule, type RuleKind, type RuleWindow } from "./rules";
import type { Group } from "./types";

export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

/** What a rule does: turn the internet off, or filter it. */
export type EditorKind = "internet" | "filter";

export const RULE_KINDS: readonly { value: EditorKind; label: string }[] = [
  { value: "internet", label: "All internet" },
  { value: "filter", label: "Filter" },
];

export const KIND_NOTE: Record<EditorKind, string> = {
  internet: "Every site and app on every device in the chosen groups.",
  filter: "Pick from any of these. Everything you don’t pick stays on.",
};

/** What it blocks, for a category rule whose categories have websites to block too. */
export const categoryWithWebsitesNote = (domains: string[], ruleCategories: number, websiteCategories: string[]) =>
  ruleCategories === 1
    ? `Only this category, and ${andList(domains)}, which it misses. Everything else stays on.`
    : `Only these categories, and ${andList(domains)}, which ${andList(websiteCategories)} ${websiteCategories.length === 1 ? "misses" : "miss"}. Everything else stays on.`;

/** "a", "a and b", "a, b and c". */
function andList(items: string[]): string {
  return joinList(items, "and");
}

/** "a", "a or b", "a, b or c". */
function joinList(items: string[], word: "and" | "or"): string {
  return items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} ${word} ${items.at(-1)}`;
}

/** The two entries of a window, for one category or several. */
const missing = (one: boolean) => (one ? "the category, and the websites it misses" : "the categories, and the websites they miss");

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
    // A category, app or website rule is a filter rule with those picked.
    // A kind this editor doesn't know stays as it is, and draws nothing to pick.
    kind: ["category", "app", "domain"].includes(rule.kind) ? "filter" : (rule.kind as EditorKind),
    scope: rule.scope,
    targetIds: [],
    domains: [],
    groupIds: [...(rule.groupIds ?? [])],
    networkIds: [...(rule.networkIds ?? [])],
    enabled: rule.enabled,
    mode: rule.mode,
    windows: (rule.windows ?? []).map(keyed),
    filterValues: rule.filterValues ?? picksOf(rule),
  };
}

/** The selections a rule's older fields stand for, when a server sends no `filterValues`. */
function picksOf(rule: Pick<Rule, "kind" | "targetIds" | "domains">): Record<string, FilterValue> {
  const websites = ruleWebsites(rule);
  return {
    ...Object.fromEntries(ruleCategoryIds(rule).map((id) => [dpiCategoryItem(id), true])),
    ...Object.fromEntries(ruleAppIds(rule).map((id) => [dpiAppItem(id), true])),
    ...(websites.length > 0 ? { [BLOCKED_WEBSITES]: websites } : {}),
  };
}

/** What a link into the editor can start a new rule with. */
export type RuleEditorParams = { kind: EditorKind; group?: string; target?: number; name?: string; domains?: string };

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * A new rule's starting point from a link's query: `kind`, `group`, `target`, `name` and
 * comma-separated `domains`. An older link's `category`, `app` or `domain` starts a filter rule.
 */
export function ruleEditorParams(search: Record<string, string | string[] | undefined>): RuleEditorParams {
  const kindParam = one(search.kind);
  const kind: EditorKind = kindParam && ["category", "app", "domain", "filter"].includes(kindParam) ? "filter" : "internet";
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
    targetIds: [],
    domains: [],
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
export function validateRuleDraft(draft: EditorDraft): string | null {
  const scheduled = draft.mode === "scheduled";
  const windows = liveWindows(draft);
  if (!draft.name.trim()) return "Give the rule a name.";
  if (draft.scope === "group" && draft.groupIds.length === 0) return "Pick at least one person or thing it applies to.";
  if (draft.scope === "network" && draft.networkIds.length === 0) return "Pick at least one network.";
  if (draft.kind === "filter" && !Object.values(draft.filterValues).some(isOn)) return "Pick at least one thing to filter.";
  if (scheduled && windows.length === 0) return "Add at least one window.";
  if (scheduled && windows.some((window) => window.days.length === 0)) return "Each window needs at least one day.";
  if (scheduled && windows.some((window) => window.start === window.end)) return "A window cannot start and end at the same time.";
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
export function saveRule(mutate: Mutate, draft: EditorDraft, saved: Pick<Rule, "id"> | null) {
  const body = ruleSaveBody(draft, saved);
  return mutate(
    (send) =>
      saved
        ? send<{ rule: Rule }>(`/api/v1/rules/${saved.id}`, { method: "PATCH", body })
        : send<{ rule: Rule }>("/api/v1/rules", { method: "POST", body }),
    { feedback: { notice: `${body.name} ${saved ? "saved" : "created"}. FamilyFi writes it to the gateway next.` } },
  );
}

/** Delete a rule; it leaves the list once the server agrees. */
export function deleteRule(mutate: Mutate, saved: Pick<Rule, "id" | "name">) {
  return mutate(async (send) => ({ ...(await send<object>(`/api/v1/rules/${saved.id}`, { method: "DELETE" })), removedRuleId: saved.id }), {
    feedback: { notice: `${saved.name} deleted.` },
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
export const draftWebsites = (draft: Pick<EditorDraft, "filterValues">): string[] => ruleWebsites({ kind: "filter", filterValues: draft.filterValues });

function withWebsites(draft: EditorDraft, websites: string[]): EditorDraft {
  const { [BLOCKED_WEBSITES]: _old, ...rest } = draft.filterValues;
  return { ...draft, filterValues: websites.length > 0 ? { ...rest, [BLOCKED_WEBSITES]: websites } : rest };
}

/** Add a typed website, or say why it is not one. Adding one already listed changes nothing. */
export function addDomain(draft: EditorDraft, raw: string): { draft: EditorDraft; error?: string } {
  const domain = normalizeDomain(raw);
  if (!domain) return { draft, error: `“${raw.trim()}” is not a website domain.` };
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
export function ruleEditorState(draft: EditorDraft, saved: Rule | null, categoryWebsites: CategoryWebsites = {}) {
  const current = liveDraft(draft);
  const windows = liveWindows(draft);
  const scheduled = draft.mode === "scheduled";
  const id = saved?.id ?? "new0";
  const websiteDomains = ruleCategoryWebsites(current, categoryWebsites);
  const websites = websiteDomains.length > 0;
  /** The categories those websites are for, by their FamilyFi names ("Video"). */
  const websiteCategories = ruleWebsiteSlots(current, categoryWebsites).map((slot) => slot.label);
  /** How many categories the rule blocks, which "the category" or "the categories" follows. */
  const ruleCategoryCount = new Set(ruleCategoryIds(current)).size;
  const names = rulePolicyNames({ ...current, id });
  const blocked = ruleCategoryCount + ruleAppIds(current).length;
  // As the server names them: a websites entry beside a category's or an app's, and an apps entry beside a category's.
  const policyNames = [
    ...withWebsitesPolicyNames(names, websites || (draftWebsites(draft).length > 0 && blocked > 0)),
    ...(ruleCategoryCount > 0 && blocked > ruleCategoryCount ? names.map(appsPolicyName) : []),
  ];
  const writes: RuleWrite[] = ruleWritePlan(saved ? liveDraft(fromRule(saved)) : null, { ...current, id }, categoryWebsites);
  const summary = [
    (RULE_KINDS.find((item) => item.value === draft.kind)?.label ?? "Rule"),
    scheduled ? `${windows.length} ${windows.length === 1 ? "window" : "windows"}` : "always",
  ].join(" · ");
  return {
    title: draft.name.trim() || saved?.name || "New rule",
    summary,
    scheduled,
    windows,
    policyNames,
    websites,
    websiteCategories,
    ruleCategoryCount,
    websiteDomains,
    writes,
    overlaps: scheduled ? overlapNotices(windows) : [],
    dirty: !saved || JSON.stringify(current) !== JSON.stringify(liveDraft(fromRule(saved))),
  };
}

/** The networks FamilyFi manages, which a rule can cover whole. */
export function managedNetworks<T extends { id: string }>(unifi: { networks: T[]; manageAllNetworks: boolean; managedNetworkIds: string[] } | null | undefined): T[] {
  return (unifi?.networks ?? []).filter((network) => unifi?.manageAllNetworks || unifi?.managedNetworkIds.includes(network.id));
}

/** Where the editor goes back to: the group's rules it came from, or every rule. */
export function ruleEditorBack(returnGroup: string | null, groups: Pick<Group, "id" | "name">[]): { href: string; label: string } {
  if (!returnGroup) return { href: "/rules", label: "All rules" };
  return { href: `/rules?group=${returnGroup}`, label: `Rules for ${groups.find((group) => group.id === returnGroup)?.name ?? "this group"}` };
}

export const RULE_EDITOR_COPY = {
  create: "Create rule",
  save: "Save",
  deleteRule: "Delete rule…",
  unsaved: "Unsaved changes",
  notFound: "Rule not found.",
  notFoundTitle: "Rule not found",
  notFoundLine: "This rule was deleted, or the link is out of date.",
  builtIn: "Quarantine is built in, so it can’t be edited. Switch it, pause it or resume it from Rules or Devices.",
  name: { title: "Name", note: "What your household calls it, and the name your gateway shows.", label: "Rule name", placeholder: "e.g. School nights" },
  policyNames: {
    one: "Name on the gateway",
    many: "Names on the gateway · one per window",
    /** A category rule whose categories list websites to block too has a websites entry beside each window's. */
    websitesOne: "Names on the gateway",
    websitesMany: "Names on the gateway · two per window",
    filter: "Names on the gateway",
    /** Under the names when the Categories lists couldn't be read for a category rule. */
    websitesUnknown: "FamilyFi couldn’t read which websites Categories blocks, so these names may leave some out.",
    useRuleName: "Use rule name",
    useGenerated: "Use generated name",
    oneNote: "Follows the rule name. With a second window each entry gets the window’s name on the end.",
    manyNote: "Rule name, then the window name. The FamilyFi prefix is fixed, so you can tell FamilyFi’s entries apart.",
    /** After the note on names: why the rule has a websites entry beside each entry. */
    websitesNote: (categories: string[], domains: string[]) =>
      `Your gateway’s ${andList(categories)} ${categories.length === 1 ? "category misses" : "categories miss"} ${andList(domains)}, so FamilyFi blocks ${domains.length === 1 ? "it" : "them"} in a second entry with the same devices and times. A device using another DNS server can get around that entry unless Lock DNS covers it.`,
  },
  blocks: { title: "What it blocks", savedKind: "A saved rule keeps what it blocks. Make a new rule to block something else." },
  domains: {
    label: "Add a website",
    placeholder: "Add a domain, then Enter",
    note: "Subdomains are included. The gateway matches websites by their DNS lookups, so a device using its own DNS can get around this unless Lock DNS covers its group.",
  },
  when: {
    title: "When",
    note: "Each window is a separate entry on your gateway. Windows can cross midnight.",
    websitesNote: (one: boolean) => `Each window is two entries on your gateway: ${missing(one)}. Windows can cross midnight.`,
    always: "Always",
    scheduled: "Scheduled",
    alwaysNote: "Blocked all day, every day. One entry on your gateway.",
    /** A Filter rule: the service decides its entries, and "What FamilyFi will set up" lists them. */
    filterNote: "Windows can cross midnight.",
    filterAlwaysNote: "Blocked all day, every day.",
    alwaysWebsitesNote: (one: boolean) => `Blocked all day, every day. Two entries on your gateway: ${missing(one)}.`,
    removed: "removed on save.",
    undo: "Undo",
    newWindow: "New · adds 1 window",
    lastWindow: "A scheduled rule needs at least one window. To remove it entirely, delete the rule.",
    overlap: "Both block while they overlap; access comes back when the later one ends.",
    add: "+ Add window",
    addNote: "Each window adds one entry on your gateway.",
    addWebsitesNote: (one: boolean) => `Each window adds two entries on your gateway: ${missing(one)}.`,
  },
  appliesTo: {
    title: "Applies to",
    note: "People and things. One rule can cover several.",
    groups: "People and things",
    networks: "Whole networks",
    groupsLabel: "Groups",
    networksLabel: "Networks",
    internetNote: "All internet can’t be blocked for a whole network, which would take every device offline. Choose the people and things it applies to.",
  },
  filter: {
    note: (service: string) => "Pick from any of these. Everything you don’t pick stays on. The choices are what " + service + " offers.",
    parental: { title: "Parental controls", note: "What your kids can reach. Everything you don’t pick stays on." },
    privacy: { title: "Privacy", note: "What follows your family around the internet." },
    turnedOnFor: (name: string) => "Turned on for " + name,
    /** The other items that would do instead of the one turned on. */
    instead: (names: string[]) => "You can use " + joinList(names, "or") + " instead.",
    schedules: (service: string) => service + " switches this on and off itself.",
    setUp: {
      title: "What FamilyFi will set up",
      note: (service: string) => "Sent to " + service + " when you save. Anything you set up there yourself is never touched.",
      none: (service: string) => "Nothing changes in " + service + ".",
      unknown: (service: string) => "FamilyFi couldn’t ask " + service + " what this will set up. You can still save.",
    },
    categories: { title: "Categories", note: "Whole kinds of websites and apps." },
    more: {
      title: "Apps and more categories",
      note: (service: string) => "Single apps, and everything else " + service + " can filter.",
      search: "Search apps and categories",
      none: (service: string) => service + " has nothing by that name.",
    },
    websites: { title: "Websites", note: "Sites this rule always blocks." },
    notOffered: {
      title: (service: string) => "Not offered by " + service,
      note: (names: string, count: number) => names + " stayed on this rule from your last filtering service. FamilyFi doesn’t filter " + (count === 1 ? "it" : "them") + " now.",
      remove: (count: number) => (count === 1 ? "Remove it" : "Remove them"),
    },
    webOnly: "Change what this rule filters in FamilyFi on the web.",
  },
  writes: { title: "What FamilyFi will write", note: "Sent to your gateway at the next sync. Rules you made on the gateway are never touched." },
} as const;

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
export function filterWrites(plan: Pick<RulePlan, "entries">, groupNames: Map<string, string>): RuleWrite[] {
  const verbs = { new: "NEW", changed: "CHANGE", removed: "DELETE" } as const;
  return plan.entries.map((entry) => {
    const groups = entry.impact.mode === "groups" ? entry.impact.groupIds.map((id) => groupNames.get(id) ?? id) : [];
    const detail = entry.change === "removed" || groups.length === 0 ? `${entry.kind}.` : `${entry.kind} for ${andList(groups)}.`;
    return { verb: verbs[entry.change], name: entry.name, detail };
  });
}

/** A window's name, or its place in the list. */
export function windowTitle(window: Pick<RuleWindow, "name">, index: number): string {
  return window.name || `Window ${index + 1}`;
}

/** A window's two times: when internet goes off and comes back, or when the narrower block starts and ends. */
export function windowTimeLabels(kind: RuleKind | EditorKind): { start: string; end: string } {
  return kind === "internet" ? { start: "Offline", end: "Back on" } : { start: "Blocked", end: "Until" };
}

/** What deleting a saved rule says before it goes. */
export function deleteRuleCopy(saved: Pick<Rule, "name" | "policyNames">) {
  return {
    title: `Delete “${saved.name}”?`,
    message: "Removes it from your gateway at the next sync and discards unsaved edits. Other rules aren’t affected. This can’t be undone.",
    cancel: "Cancel",
    confirm: "Delete rule",
  } as const;
}
