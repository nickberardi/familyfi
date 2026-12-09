/**
 * The rule editor every client shows: the draft it edits, each edit, what it checks before saving,
 * what it sends, and its copy. A draft keeps a removed window until it is saved, so the window can
 * come back.
 */
import type { ApiRequest } from "./api-client";
import { ruleRefusals, type LimitRefusal, type SetupLimit } from "./rule-limits";
import { categoryPick, meetRequirements,
  unmetRequirements, ruleParts, type FilterCatalogItem } from "./filter-rules";
import type { HouseholdStore } from "./household-store";
import { rulePolicyNames, withWebsitesPolicyNames } from "./policy-names";
import { overlapNotices, ruleWritePlan, type RuleDraft, type RuleWrite } from "./rule-writes";
import { MAX_RULE_NAME, ruleCategoryWebsites, ruleWebsiteSlots, type CategoryWebsites, MAX_RULE_WINDOWS, normalizeDomain, isRuleKind, type Rule, type RuleKind, type RuleWindow } from "./rules";
import type { Group } from "./types";

export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

/** What a new rule can block: all internet, or a filter (a v2 rule). */
export const RULE_KINDS: readonly { value: RuleKind; label: string }[] = [
  { value: "internet", label: "All internet" },
  { value: "filter", label: "Filter" },
];

/** The kinds a saved v1 rule shows, as the editor always has: it keeps its own. */
export const V1_RULE_KINDS: readonly { value: RuleKind; label: string }[] = [
  { value: "internet", label: "All internet" },
  { value: "category", label: "Categories" },
  { value: "app", label: "Apps" },
  { value: "domain", label: "Websites" },
];

/** The kinds the editor's What it blocks offers: a saved v1 category, app or website rule keeps the v1 editor. */
export function editorKinds(draft: Pick<EditorDraft, "kind">, saved: Pick<Rule, "id"> | null): readonly { value: RuleKind; label: string }[] {
  return saved && draft.kind !== "internet" && draft.kind !== "filter" ? V1_RULE_KINDS : RULE_KINDS;
}

/** A link's deprecated kinds still open the editor, on a filter rule. */
const LINK_KINDS: readonly RuleKind[] = ["internet", "filter", "category", "app", "domain"];

export const KIND_NOTE: Record<RuleKind, string> = {
  internet: "Every site and app on every device in the chosen groups.",
  category: "Only this category. Everything else stays on.",
  app: "Only these apps, matched by the gateway’s app detection. Everything else stays on.",
  domain: "Only these websites and their subdomains. Everything else stays on.",
  filter: "Pick what to block in the sections below. Everything you don’t pick stays on.",
};

/** What it blocks, for a category rule whose categories have websites to block too. */
export const categoryWithWebsitesNote = (domains: string[], ruleCategories: number, websiteCategories: string[]) =>
  ruleCategories === 1
    ? `Only this category, and ${andList(domains)}, which it misses. Everything else stays on.`
    : `Only these categories, and ${andList(domains)}, which ${andList(websiteCategories)} ${websiteCategories.length === 1 ? "misses" : "miss"}. Everything else stays on.`;

/** "a", "a and b", "a, b and c". */
function andList(items: string[]): string {
  return items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** The two entries of a window, for one category or several. */
const missing = (one: boolean) => (one ? "the category, and the websites it misses" : "the categories, and the websites they miss");

/** A new rule's first window: overnight, every day. */
export const DEFAULT_WINDOW: RuleWindow = { name: "", days: EVERY_DAY, start: "21:00", end: "07:00" };
/** "Add window": after school on weekdays. */
export const NEW_WINDOW: RuleWindow = { name: "", days: [1, 2, 3, 4, 5], start: "15:00", end: "18:00" };

/** A window being edited: `key` tells rows apart before a new window has an id. */
export type EditWindow = RuleWindow & { key: string; removed?: boolean };
export type EditorDraft = Omit<RuleDraft, "windows" | "picks" | "sitesDeny" | "sitesAllow"> & {
  picks: string[];
  sitesDeny: string[];
  sitesAllow: string[];
  /** Picks the editor turned on because another pick requires them, marked “Turned on for Websites”. */
  addedFor: Record<string, string>;
  scope: "group" | "network";
  networkIds: string[];
  enabled: boolean;
  windows: EditWindow[];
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
    // A kind this build doesn't know is edited as the filter rule every newer kind of blocking is.
    kind: isRuleKind(rule.kind) ? rule.kind : "filter",
    scope: rule.scope,
    targetIds: [...(rule.targetIds ?? [])],
    domains: [...(rule.domains ?? [])],
    picks: [...(rule.picks ?? [])],
    sitesDeny: [...(rule.sitesDeny ?? [])],
    sitesAllow: [...(rule.sitesAllow ?? [])],
    addedFor: {},
    groupIds: [...(rule.groupIds ?? [])],
    networkIds: [...(rule.networkIds ?? [])],
    enabled: rule.enabled,
    mode: rule.mode,
    windows: (rule.windows ?? []).map(keyed),
  };
}

/** What a link into the editor can start a new rule with. */
export type RuleEditorParams = { kind: RuleKind; group?: string; target?: number; name?: string; domains?: string };

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** A new rule's starting point from a link's query: `kind`, `group`, `target`, `name` and comma-separated `domains`. */
export function ruleEditorParams(search: Record<string, string | string[] | undefined>): RuleEditorParams {
  const kindParam = one(search.kind);
  const kind = LINK_KINDS.find((item) => item === kindParam) ?? "internet";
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
  // A link's category, app or website rule opens as a filter rule holding the same picks.
  const kind: RuleKind = params.kind === "internet" ? "internet" : "filter";
  const scheduled = kind === "internet";
  const domains =
    params.kind === "domain" && params.domains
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
    picks: params.kind === "category" && params.target !== undefined ? [categoryPick(params.target)] : [],
    sitesDeny: [...new Set(domains)],
    sitesAllow: [],
    addedFor: {},
    groupIds: params.group ? [params.group] : [],
    networkIds: [],
    enabled: true,
    mode: scheduled ? "scheduled" : "always",
    windows: scheduled ? [keyed(DEFAULT_WINDOW)] : [],
  };
}

/** The draft as it would be saved: removed windows dropped, and none at all while always on. */
export function liveDraft(draft: EditorDraft): RuleDraft {
  const rest: Partial<EditorDraft> = { ...draft };
  delete rest.addedFor;
  return {
    ...(rest as Omit<EditorDraft, "addedFor">),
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
  if (draft.kind === "domain" && draft.domains.length === 0) return "Add at least one website.";
  if ((draft.kind === "app" || draft.kind === "category") && draft.targetIds.length === 0) {
    return draft.kind === "app" ? "Pick at least one app." : "Pick at least one category.";
  }
  if (draft.kind === "filter" && draft.picks.length + draft.sitesDeny.length === 0) return "Pick at least one thing to block.";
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
    targetIds: draft.kind === "category" || draft.kind === "app" ? current.targetIds : undefined,
    domains: draft.kind === "domain" ? current.domains : undefined,
    picks: draft.kind === "filter" ? current.picks : undefined,
    sitesDeny: draft.kind === "filter" ? current.sitesDeny : undefined,
    sitesAllow: draft.kind === "filter" ? current.sitesAllow : undefined,
    mode: current.mode,
    windows: current.windows,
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
export function changeKind(draft: EditorDraft, kind: RuleKind): EditorDraft {
  return {
    ...draft,
    kind,
    scope: kind === "internet" ? "group" : draft.scope,
    mode: kind === "internet" ? "scheduled" : draft.mode,
    targetIds: [],
    picks: [],
    sitesDeny: [],
    sitesAllow: [],
    addedFor: {},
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

/** Add a typed website, or say why it is not one. Adding one already listed changes nothing. */
export function addDomain(draft: EditorDraft, raw: string): { draft: EditorDraft; error?: string } {
  const domain = normalizeDomain(raw);
  if (!domain) return { draft, error: `“${raw.trim()}” is not a website domain.` };
  return { draft: draft.domains.includes(domain) ? draft : { ...draft, domains: [...draft.domains, domain] } };
}

export function removeDomain(draft: EditorDraft, domain: string): EditorDraft {
  return { ...draft, domains: draft.domains.filter((item) => item !== domain) };
}

/**
 * Pick or drop a catalog item. Picking one whose `requires` none of the picks meets also turns its
 * default on, marked as turned on for it; dropping that default leaves the requirement unmet,
 * which the editor names.
 */
export function togglePick(draft: EditorDraft, key: string, catalog: readonly FilterCatalogItem[]): EditorDraft {
  if (draft.picks.includes(key)) {
    const addedFor = { ...draft.addedFor };
    delete addedFor[key];
    return { ...draft, picks: draft.picks.filter((item) => item !== key), addedFor };
  }
  return withRequirements({ ...draft, picks: [...draft.picks, key] }, catalog);
}

/** Turn on every unmet requirement's default: the “Turn it on” action, and what adding a website does. */
export function withRequirements(draft: EditorDraft, catalog: readonly FilterCatalogItem[]): EditorDraft {
  const unmet = unmetRequirements(draft, catalog);
  if (!unmet.length) return draft;
  const { picks } = meetRequirements(draft, catalog);
  // Each turned-on pick is marked with what needed it ("Websites", "Safe Search").
  return { ...draft, picks, addedFor: { ...draft.addedFor, ...Object.fromEntries(unmet.map((item) => [item.default, item.forName])) } };
}

/** Add a typed website to always deny or always allow; a website moves out of the other list. */
export function addSite(draft: EditorDraft, list: "deny" | "allow", raw: string, catalog: readonly FilterCatalogItem[]): { draft: EditorDraft; error?: string } {
  const domain = normalizeDomain(raw);
  if (!domain) return { draft, error: `“${raw.trim()}” is not a website domain.` };
  const [own, other] = list === "deny" ? (["sitesDeny", "sitesAllow"] as const) : (["sitesAllow", "sitesDeny"] as const);
  if (draft[own].includes(domain)) return { draft };
  const next = { ...draft, [own]: [...draft[own], domain], [other]: draft[other].filter((item) => item !== domain) };
  return { draft: withRequirements(next, catalog) };
}

export function removeSite(draft: EditorDraft, list: "deny" | "allow", domain: string): EditorDraft {
  const own = list === "deny" ? "sitesDeny" : "sitesAllow";
  return { ...draft, [own]: draft[own].filter((item) => item !== domain) };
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
  const ruleCategoryCount = ruleParts(current).categoryIds.length;
  const policyNames = withWebsitesPolicyNames(rulePolicyNames({ ...current, id }), websites);
  const writes: RuleWrite[] = ruleWritePlan(saved ? liveDraft(fromRule(saved)) : null, { ...current, id }, categoryWebsites);
  const summary = [
    [...RULE_KINDS, ...V1_RULE_KINDS].find((item) => item.value === draft.kind)!.label,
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

/**
 * What the active content filter offers the editor, from `GET /rules?catalog=true`, with what the
 * household's setup can enforce (`limits`, empty from a server before declared limits); null when it
 * can't be read.
 */
export type FilterOffer = { catalog: FilterCatalogItem[]; schedules: boolean; limits: SetupLimit[] } | null;

/** One read at a time per session, so the editor page and its form share it. */
const offerReads = new WeakMap<ApiRequest, Promise<FilterOffer>>();

export function loadFilterOffer(request: ApiRequest): Promise<FilterOffer> {
  const reading = offerReads.get(request);
  if (reading) return reading;
  const read = (async (): Promise<FilterOffer> => {
    try {
      const answer = await request<{ catalog?: FilterCatalogItem[] | null; filterSchedules?: boolean; limits?: SetupLimit[] }>("/api/v1/rules?catalog=true");
      return answer.catalog ? { catalog: answer.catalog, schedules: answer.filterSchedules ?? true, limits: answer.limits ?? [] } : null;
    } catch {
      return null;
    } finally {
      offerReads.delete(request);
    }
  })();
  offerReads.set(request, read);
  return read;
}

/** Why the household's setup can't enforce the draft as it stands; the editor shows them and won't save. */
export function draftRefusals(draft: EditorDraft, saved: Pick<Rule, "builtIn"> | null, offer: FilterOffer | undefined): LimitRefusal[] {
  // A rule saved off is never refused, so it can always be switched off and fixed later.
  if (!offer || !draft.enabled) return [];
  return ruleRefusals({ kind: draft.kind, scope: draft.scope, picks: draft.picks, sitesDeny: draft.sitesDeny, sitesAllow: draft.sitesAllow, builtIn: saved?.builtIn ?? null }, offer.limits);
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
  unenforceable: "Your setup can’t enforce this rule",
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
    picked: (count: number) => `${count} picked`,
    added: (count: number) => `${count} added`,
    turnedOnFor: (what: string) => `Turned on for ${what}`,
    apps: "Apps",
    moreCategories: "More categories",
    moreNote: "These change if you switch services.",
    deny: { title: "Always deny", note: "Websites this rule always blocks.", label: "Add a website to deny" },
    allow: { title: "Always allow", note: "Websites that stay open in this rule, whatever else it picks. A block in another rule still wins.", label: "Add a website to allow" },
    noCatalog: "FamilyFi couldn’t read what your filter offers, so only this rule’s picks are shown.",
    unknown: { title: "No longer offered", note: "Your filter doesn’t offer these now. Remove them, or keep them for when it does." },
  },
  writes: { title: "What FamilyFi will write", note: "Sent to your gateway at the next sync. Rules you made on the gateway are never touched." },
} as const;

/** A window's name, or its place in the list. */
export function windowTitle(window: Pick<RuleWindow, "name">, index: number): string {
  return window.name || `Window ${index + 1}`;
}

/** A window's two times: when internet goes off and comes back, or when the narrower block starts and ends. */
export function windowTimeLabels(kind: RuleKind): { start: string; end: string } {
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
