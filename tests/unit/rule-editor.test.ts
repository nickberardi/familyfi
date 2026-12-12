import { describe, expect, it } from "vitest";
import type { HouseholdStore, MutateOptions } from "@/lib/household-store";
import {
  RULE_EDITOR_COPY,
  categoryWithWebsitesNote,
  DEFAULT_WINDOW,
  NEW_WINDOW,
  addDomain,
  addWindow,
  applyFilterNeeds,
  defaultFilterValues,
  filterWrites,
  blankDraft,
  canAddWindow,
  changeKind,
  changeMode,
  deleteRule,
  deleteRuleCopy,
  fromRule,
  liveDraft,
  managedNetworks,
  removeDomain,
  toggleFilterItem,
  draftWebsites,
  removeWindow,
  ruleEditorBack,
  ruleEditorParams,
  ruleEditorState,
  ruleSaveBody,
  saveRule,
  toggleRuleGroup,
  toggleRuleNetwork,
  toggleWindowDay,
  undoRemoveWindow,
  updateWindow,
  validateRuleDraft,
  windowTimeLabels,
  windowTitle,
  type EditorDraft,
} from "@/lib/rule-editor";
import { BLOCKED_WEBSITES, dpiAppItem, dpiCategoryItem } from "@/lib/filter-items";
import { MAX_RULE_WINDOWS, type FilterItem, type Rule, type RulePlan } from "@/lib/rules";

const saved = (over: Partial<Rule> = {}) =>
  ({
    id: "r1",
    name: "School nights",
    useGeneratedName: false,
    kind: "internet",
    scope: "group",
    enabled: true,
    groupIds: ["g1"],
    networkIds: [],
    targetIds: [],
    domains: [],
    mode: "scheduled",
    windows: [{ id: "w1", name: "Bedtime", days: [0, 1, 2, 3, 4], start: "21:00", end: "07:00" }],
    policyNames: ["FamilyFi School nights"],
    ...over,
  }) as Rule;

const named = (draft: EditorDraft, over: Partial<EditorDraft> = {}): EditorDraft => ({ ...draft, name: "Bedtime", groupIds: ["g1"], ...over });

describe("starting a rule", () => {
  it("reads a link's query, ignoring an unknown kind or a target that is not a number", () => {
    expect(ruleEditorParams({})).toEqual({ kind: "internet" });
    expect(ruleEditorParams({ kind: ["domain", "app"], group: "g1", target: "7", name: "AI for A child", domains: "a.com,b.com" })).toEqual({
      kind: "filter",
      group: "g1",
      target: 7,
      name: "AI for A child",
      domains: "a.com,b.com",
    });
    expect(ruleEditorParams({ kind: "nonsense", target: "x" })).toEqual({ kind: "internet" });
  });

  it("starts a filter rule from a link of any older kind, or of Filter itself", () => {
    for (const kind of ["category", "app", "domain", "filter"]) expect(ruleEditorParams({ kind }).kind).toBe("filter");
    expect(ruleEditorParams({ kind: "internet" }).kind).toBe("internet");
    // kind=category&target=n picks that category; kind=domain&domains=… lists those websites.
    expect(blankDraft(ruleEditorParams({ kind: "category", target: "7" }))).toMatchObject({ kind: "filter", filterValues: { [dpiCategoryItem(7)]: true } });
    expect(blankDraft(ruleEditorParams({ kind: "domain", domains: "a.com,b.org" }))).toMatchObject({ kind: "filter", filterValues: { [BLOCKED_WEBSITES]: ["a.com", "b.org"] } });
  });

  it("starts all internet scheduled overnight, and anything narrower always on", () => {
    const internet = blankDraft({ kind: "internet", group: "g1" });
    expect(internet).toMatchObject({ mode: "scheduled", groupIds: ["g1"], scope: "group", enabled: true });
    expect(internet.windows).toHaveLength(1);
    expect(internet.windows[0]).toMatchObject(DEFAULT_WINDOW);
    expect(blankDraft({ kind: "filter" })).toMatchObject({ mode: "always", windows: [], groupIds: [], filterValues: {} });
  });

  it("picks a link's category and lists its websites, normalised and without repeats", () => {
    const category = blankDraft({ kind: "filter", target: 7 });
    expect(category.filterValues).toEqual({ [dpiCategoryItem(7)]: true });
    // The picks are the draft's filter values: the older fields stay empty.
    expect([category.targetIds, category.domains]).toEqual([[], []]);
    const websites = blankDraft({ kind: "filter", domains: "https://A.com/x,a.com,not a domain,b.org" });
    expect(websites.filterValues).toEqual({ [BLOCKED_WEBSITES]: ["a.com", "b.org"] });
    expect(draftWebsites(websites)).toEqual(["a.com", "b.org"]);
    // All internet takes neither.
    expect(blankDraft({ kind: "internet", target: 7, domains: "a.com" }).filterValues).toEqual({});
    expect(blankDraft({ kind: "filter", name: "x".repeat(80) }).name).toHaveLength(60);
  });

  it("opens a saved category, app or website rule as a filter draft holding its picks", () => {
    const always: Partial<Rule> = { mode: "always", windows: [] };
    // A server that sends filterValues: the draft takes them as they are.
    expect(fromRule(saved({ ...always, kind: "category", targetIds: [4, 24], filterValues: { [dpiCategoryItem(4)]: true, [dpiCategoryItem(24)]: true } }))).toMatchObject({
      kind: "filter",
      targetIds: [],
      domains: [],
      filterValues: { [dpiCategoryItem(4)]: true, [dpiCategoryItem(24)]: true },
    });
    // An older server sends only the kind's own fields: the picks are read from them.
    expect(fromRule(saved({ ...always, kind: "category", targetIds: [4, 24] })).filterValues).toEqual({ [dpiCategoryItem(4)]: true, [dpiCategoryItem(24)]: true });
    expect(fromRule(saved({ ...always, kind: "app", targetIds: [10001] }))).toMatchObject({ kind: "filter", filterValues: { [dpiAppItem(10001)]: true } });
    expect(fromRule(saved({ ...always, kind: "app", targetIds: [10001] })).filterValues).toEqual({ [dpiAppItem(10001)]: true });
    expect(fromRule(saved({ ...always, kind: "domain", domains: ["a.com", "b.org"] }))).toMatchObject({ kind: "filter", targetIds: [], domains: [] });
    expect(fromRule(saved({ ...always, kind: "domain", domains: ["a.com", "b.org"] })).filterValues).toEqual({ [BLOCKED_WEBSITES]: ["a.com", "b.org"] });
    // All internet stays all internet, with nothing picked.
    expect(fromRule(saved())).toMatchObject({ kind: "internet", filterValues: {} });
  });

  it("copies a saved rule, so editing never changes it", () => {
    const rule = saved();
    const draft = toggleWindowDay(fromRule(rule), "w1", 5);
    expect(draft.windows[0]!.days).toEqual([0, 1, 2, 3, 4, 5]);
    expect(rule.windows![0]!.days).toEqual([0, 1, 2, 3, 4]);
  });
});

describe("editing a draft", () => {
  it("switches kind: all internet is for groups and scheduled, and starts a window when none is left", () => {
    const filter = blankDraft({ kind: "filter", target: 7 });
    expect(filter).toMatchObject({ kind: "filter", mode: "always" });
    const internet = changeKind({ ...filter, scope: "network" }, "internet");
    expect(internet).toMatchObject({ kind: "internet", scope: "group", mode: "scheduled", filterValues: {} });
    expect(internet.windows).toHaveLength(1);
    expect(changeKind(internet, "internet").windows).toHaveLength(1);
  });

  it("starts a window when switching to scheduled with none left", () => {
    const always = blankDraft({ kind: "filter" });
    expect(changeMode(always, "scheduled").windows).toHaveLength(1);
    const scheduled = changeMode(always, "scheduled");
    expect(changeMode(changeMode(scheduled, "always"), "scheduled").windows).toHaveLength(1);
  });

  it("keeps a removed saved window until it is saved, so it can come back, and drops an unsaved one", () => {
    const draft = addWindow(fromRule(saved()));
    const added = draft.windows[1]!;
    expect(added).toMatchObject(NEW_WINDOW);
    const removed = removeWindow(draft, "w1");
    expect(removed.windows[0]!.removed).toBe(true);
    expect(liveDraft(removed).windows.map((window) => window.start)).toEqual(["15:00"]);
    expect(undoRemoveWindow(removed, "w1").windows[0]!.removed).toBe(false);
    expect(removeWindow(draft, added.key).windows).toHaveLength(1);
    expect(removeWindow(draft, "missing")).toBe(draft);
  });

  it("edits a window's name, times and days, keeping days in order", () => {
    const draft = updateWindow(fromRule(saved()), "w1", { name: "Late", start: "22:00" });
    expect(draft.windows[0]).toMatchObject({ name: "Late", start: "22:00", end: "07:00" });
    expect(toggleWindowDay(draft, "w1", 2).windows[0]!.days).toEqual([0, 1, 3, 4]);
    expect(toggleWindowDay(toggleWindowDay(draft, "w1", 6), "w1", 5).windows[0]!.days).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(toggleWindowDay(draft, "missing", 2)).toBe(draft);
  });

  it("stops adding windows at the limit", () => {
    let draft = blankDraft({ kind: "internet" });
    while (canAddWindow(draft)) draft = addWindow(draft);
    expect(draft.windows).toHaveLength(MAX_RULE_WINDOWS);
    expect(addWindow(draft)).toBe(draft);
  });

  it("adds a website once, and says when a typed one is not a domain", () => {
    const draft = { ...blankDraft({ kind: "filter" }), filterValues: { FAMILY: true } };
    const once = addDomain(draft, " Example.COM ").draft;
    expect(once.filterValues).toEqual({ FAMILY: true, [BLOCKED_WEBSITES]: ["example.com"] });
    expect(once.domains).toEqual([]);
    expect(addDomain(once, "example.com").draft).toBe(once);
    expect(addDomain(once, " not a domain ")).toEqual({ draft: once, error: "“not a domain” is not a website domain." });
    const two = addDomain(once, "b.org").draft;
    expect(draftWebsites(two)).toEqual(["example.com", "b.org"]);
    expect(removeDomain(two, "example.com").filterValues).toEqual({ FAMILY: true, [BLOCKED_WEBSITES]: ["b.org"] });
    // The last website gone leaves no empty list behind, and the other picks as they were.
    expect(removeDomain(once, "example.com").filterValues).toEqual({ FAMILY: true });
  });

  it("picks an item and drops it again, leaving an item that is off out", () => {
    const draft = blankDraft({ kind: "filter" });
    const picked = toggleFilterItem(toggleFilterItem(draft, dpiCategoryItem(4)), dpiAppItem(10001));
    expect(picked.filterValues).toEqual({ [dpiCategoryItem(4)]: true, [dpiAppItem(10001)]: true });
    expect(toggleFilterItem(picked, dpiCategoryItem(4)).filterValues).toEqual({ [dpiAppItem(10001)]: true });
    // An item stored as off is picked, not dropped.
    expect(toggleFilterItem({ ...draft, filterValues: { FAMILY: false } }, "FAMILY").filterValues).toEqual({ FAMILY: true });
    expect(draft.filterValues).toEqual({});
  });

  it("adds and drops groups and networks", () => {
    const draft = toggleRuleGroup(blankDraft({ kind: "filter", group: "g1" }), "g2");
    expect(draft.groupIds).toEqual(["g1", "g2"]);
    expect(toggleRuleGroup(draft, "g1").groupIds).toEqual(["g2"]);
    expect(toggleRuleNetwork(toggleRuleNetwork(draft, "n1"), "n1").networkIds).toEqual([]);
  });
});

describe("checking a draft before it saves", () => {
  it("names the first problem", () => {
    const internet = blankDraft({ kind: "internet" });
    expect(validateRuleDraft(internet)).toBe("Give the rule a name.");
    expect(validateRuleDraft({ ...internet, name: "x" })).toBe("Pick at least one person or thing it applies to.");
    expect(validateRuleDraft({ ...internet, name: "x", scope: "network" })).toBe("Pick at least one network.");
    const filter = named(blankDraft({ kind: "filter" }));
    expect(validateRuleDraft(filter)).toBe("Pick at least one thing to filter.");
    // The older fields are not picks.
    expect(validateRuleDraft({ ...filter, targetIds: [3], domains: ["a.com"] })).toBe("Pick at least one thing to filter.");
    const window = internet.windows[0]!;
    expect(validateRuleDraft(named(internet, { windows: [{ ...window, removed: true }] }))).toBe("Add at least one window.");
    expect(validateRuleDraft(named(internet, { windows: [{ ...window, days: [] }] }))).toBe("Each window needs at least one day.");
    expect(validateRuleDraft(named(internet, { windows: [{ ...window, end: window.start }] }))).toBe("A window cannot start and end at the same time.");
    expect(validateRuleDraft(named(internet))).toBeNull();
    expect(validateRuleDraft(toggleFilterItem(filter, dpiAppItem(3)))).toBeNull();
    expect(validateRuleDraft(toggleFilterItem(filter, dpiCategoryItem(4)))).toBeNull();
    expect(validateRuleDraft(addDomain(filter, "a.com").draft)).toBeNull();
  });
});

describe("saving a draft", () => {
  it("creates a rule with its kind and scope, sending only what that kind uses", () => {
    const body = ruleSaveBody(named(blankDraft({ kind: "filter" }), { name: " Bedtime ", filterValues: { [dpiAppItem(3)]: true } }), null);
    expect(body).toEqual({
      name: "Bedtime",
      useGeneratedName: false,
      groupIds: ["g1"],
      networkIds: undefined,
      filterValues: { [dpiAppItem(3)]: true },
      mode: "always",
      windows: [],
      kind: "filter",
      scope: "group",
      enabled: true,
    });
    expect(body).not.toHaveProperty("targetIds");
    expect(body).not.toHaveProperty("domains");
    // All internet sends no picks of any kind.
    const internet = ruleSaveBody(named(blankDraft({ kind: "internet" })), null);
    expect(internet).toMatchObject({ kind: "internet", scope: "group" });
    for (const field of ["filterValues", "targetIds", "domains"]) expect(internet).not.toHaveProperty(field);
  });

  it("saves a rule opened from each older kind with filterValues, never targetIds or domains", () => {
    const always: Partial<Rule> = { mode: "always", windows: [] };
    const opened: [Rule, Record<string, unknown>][] = [
      [saved({ ...always, kind: "category", targetIds: [4] }), { [dpiCategoryItem(4)]: true }],
      [saved({ ...always, kind: "app", targetIds: [10001] }), { [dpiAppItem(10001)]: true }],
      [saved({ ...always, kind: "domain", domains: ["a.com"] }), { [BLOCKED_WEBSITES]: ["a.com"] }],
    ];
    for (const [rule, filterValues] of opened) {
      for (const body of [ruleSaveBody(fromRule(rule), rule), ruleSaveBody(fromRule(rule), null)]) {
        expect(body).toMatchObject({ filterValues });
        expect(body).not.toHaveProperty("targetIds");
        expect(body).not.toHaveProperty("domains");
      }
      expect(ruleSaveBody(fromRule(rule), rule)).not.toHaveProperty("kind");
      expect(ruleSaveBody(fromRule(rule), null)).toMatchObject({ kind: "filter" });
    }
  });

  it("patches a saved rule without its kind, and sends networks for a network rule", () => {
    const rule = saved({ kind: "domain", scope: "network", groupIds: [], networkIds: ["n1"], domains: ["a.com"], mode: "always", windows: [] });
    const body = ruleSaveBody(fromRule(rule), rule);
    expect(body).toEqual({
      name: "School nights",
      useGeneratedName: false,
      groupIds: undefined,
      networkIds: ["n1"],
      filterValues: { [BLOCKED_WEBSITES]: ["a.com"] },
      mode: "always",
      windows: [],
    });
  });

  it("sends a scheduled rule's live windows without their editing keys", () => {
    const body = ruleSaveBody(addWindow(removeWindow(fromRule(saved()), "w1")), saved());
    expect(body.windows).toEqual([{ id: undefined, ...NEW_WINDOW }]);
  });

  it("posts a new rule and patches a saved one, saying which", async () => {
    const sent: { path: string; init?: { method?: string; body?: unknown } }[] = [];
    const notices: (string | undefined)[] = [];
    const mutate: HouseholdStore["mutate"] = async (run, options?: MutateOptions) => {
      notices.push(options?.feedback?.notice);
      return (await run(async (path, init) => {
        sent.push({ path, init });
        return { ok: true } as never;
      })) as never;
    };
    await saveRule(mutate, named(blankDraft({ kind: "internet" })), null);
    await saveRule(mutate, fromRule(saved()), saved());
    const removed = await deleteRule(mutate, saved());
    expect(sent.map((item) => `${item.init?.method} ${item.path}`)).toEqual(["POST /api/v1/rules", "PATCH /api/v1/rules/r1", "DELETE /api/v1/rules/r1"]);
    expect(notices).toEqual([
      "Bedtime created. FamilyFi writes it to the gateway next.",
      "School nights saved. FamilyFi writes it to the gateway next.",
      "School nights deleted.",
    ]);
    expect(removed).toEqual({ ok: true, removedRuleId: "r1" });
  });
});

describe("what the editor shows", () => {
  it("titles and summarises the draft, and says whether it changed", () => {
    const state = ruleEditorState(blankDraft({ kind: "internet" }), null);
    expect(state).toMatchObject({ title: "New rule", summary: "All internet · 1 window", scheduled: true, dirty: true });
    expect(state.writes.map((write) => write.verb)).toEqual(["NEW"]);
    const rule = saved();
    expect(ruleEditorState(fromRule(rule), rule)).toMatchObject({ title: "School nights", dirty: false });
    expect(ruleEditorState({ ...fromRule(rule), name: " " }, rule).title).toBe("School nights");
    expect(ruleEditorState(addWindow(fromRule(rule)), rule)).toMatchObject({ summary: "All internet · 2 windows", dirty: true });
    expect(ruleEditorState(changeMode(blankDraft({ kind: "filter" }), "always"), null).summary).toBe("Filter · always");
  });

  it("a filter rule opens as Filter", () => {
    const rule = { ...saved(), kind: "filter" as const };
    expect(ruleEditorState(fromRule(rule), rule).summary).toMatch(/^Filter · /);
  });

  it("a rule of a kind the editor doesn't know opens without throwing", () => {
    // An older app meets a kind a newer server added.
    const rule = { ...saved(), kind: "later-kind" as unknown as "internet" };
    expect(ruleEditorState(fromRule(rule), rule).summary).toMatch(/^Rule · /);
  });

  it("reports overlapping windows only while scheduled", () => {
    const draft = addWindow(addWindow(blankDraft({ kind: "internet" })));
    expect(ruleEditorState(draft, null).overlaps).toHaveLength(1);
    expect(ruleEditorState(changeMode(draft, "always"), null).overlaps).toEqual([]);
  });

  it("offers only the networks FamilyFi manages", () => {
    const networks = [{ id: "n1" }, { id: "n2" }];
    expect(managedNetworks({ networks, manageAllNetworks: false, managedNetworkIds: ["n2"] })).toEqual([{ id: "n2" }]);
    expect(managedNetworks({ networks, manageAllNetworks: true, managedNetworkIds: [] })).toEqual(networks);
    expect(managedNetworks(null)).toEqual([]);
  });

  it("goes back to the group's rules it came from", () => {
    expect(ruleEditorBack(null, [])).toEqual({ href: "/rules", label: "All rules" });
    expect(ruleEditorBack("g1", [{ id: "g1", name: "A child" }])).toEqual({ href: "/rules?group=g1", label: "Rules for A child" });
    expect(ruleEditorBack("gone", []).label).toBe("Rules for this group");
  });

  it("labels windows and their times by what the rule blocks", () => {
    expect(windowTitle({ name: "" }, 1)).toBe("Window 2");
    expect(windowTitle({ name: "Bedtime" }, 1)).toBe("Bedtime");
    expect(windowTimeLabels("internet")).toEqual({ start: "Offline", end: "Back on" });
    expect(windowTimeLabels("app")).toEqual({ start: "Blocked", end: "Until" });
  });

  it("says deleting a rule takes it off the gateway and discards unsaved edits", () => {
    expect(deleteRuleCopy(saved()).message).toBe("Removes it from your gateway at the next sync and discards unsaved edits. Other rules aren’t affected. This can’t be undone.");
    expect(deleteRuleCopy(saved()).title).toBe("Delete “School nights”?");
  });
});

describe("websites entries from the domains switched on to Block on Categories", () => {
  const websites = { video: ["peacocktv.com"] };
  it("lists them on the gateway after the category's, and says what they are", () => {
    const video = ruleEditorState(fromRule(saved({ name: "Streaming TV", kind: "category", targetIds: [4], mode: "always", windows: [] })), null, websites);
    expect(video.websites).toBe(true);
    expect(video.websiteDomains).toEqual(["peacocktv.com"]);
    expect(video.policyNames).toEqual(["FamilyFi Streaming TV", "FamilyFi Streaming TV (websites)"]);
    expect(RULE_EDITOR_COPY.policyNames.websitesNote(video.websiteCategories, video.websiteDomains)).toContain("Your gateway’s Video category misses peacocktv.com, so FamilyFi blocks it");
    // Without a list, and for a category with none, there are none.
    expect(ruleEditorState(fromRule(saved({ name: "Streaming TV", kind: "category", targetIds: [4], mode: "always", windows: [] })), null).websites).toBe(false);
    const social = ruleEditorState(fromRule(saved({ name: "No social", kind: "category", targetIds: [24], mode: "always", windows: [] })), null, websites);
    expect(social.policyNames).toEqual(["FamilyFi No social"]);
  });

  it("counts the rule's categories for this or these, and names the ones that miss the websites", () => {
    const both = ruleEditorState(fromRule(saved({ name: "Streaming TV", kind: "category", targetIds: [4, 24], mode: "always", windows: [] })), null, websites);
    expect(both.ruleCategoryCount).toBe(2);
    expect(categoryWithWebsitesNote(both.websiteDomains, both.ruleCategoryCount, both.websiteCategories)).toBe(
      "Only these categories, and peacocktv.com, which Video misses. Everything else stays on.",
    );
    expect(RULE_EDITOR_COPY.when.alwaysWebsitesNote(false)).toContain("the categories, and the websites they miss");
  });

  it("keeps the websites mark when a long name is clipped", () => {
    const long = "x".repeat(120);
    const names = ruleEditorState(fromRule(saved({ name: long, kind: "category", targetIds: [4], mode: "always", windows: [] })), null, websites).policyNames;
    expect(names[1]!.endsWith("… (websites)")).toBe(true);
    expect(names[1]!.length).toBeLessThanOrEqual(100);
    expect(names[0]).not.toBe(names[1]);
  });
});

const item = (id: string, name: string, over: Partial<FilterItem> = {}): FilterItem => ({
  id,
  name,
  section: "parental",
  type: "switch",
  defaultValue: false,
  value: false,
  ...over,
});

const offer = (items: FilterItem[]): RulePlan["offer"] => ({ name: "UniFi Network", items, schedules: ["weekly"] });
const family = item("FAMILY", "Basic filtering");
const safeSearch = item("SAFE_SEARCH", "Safe Search");

describe("filter rules", () => {
  it("choosing Filter starts with nothing picked, keeping its mode and windows", () => {
    const internet = blankDraft({ kind: "internet" });
    const filter = changeKind(internet, "filter");
    expect(filter).toMatchObject({ kind: "filter", scope: "group", mode: "scheduled", targetIds: [], domains: [], filterValues: {} });
    expect(filter.windows).toBe(internet.windows);
  });

  it("choosing another kind clears the filter's values", () => {
    const draft = { ...changeKind(blankDraft({ kind: "internet" }), "filter"), filterValues: { FAMILY: true } };
    expect(changeKind(draft, "internet").filterValues).toEqual({});
    expect(changeKind(draft, "filter").filterValues).toEqual({});
  });

  it("a filter rule needs at least one filter turned on", () => {
    const draft = named(changeKind(blankDraft({ kind: "internet" }), "filter"), { mode: "always" });
    expect(validateRuleDraft(draft)).toBe("Pick at least one thing to filter.");
    expect(validateRuleDraft({ ...draft, filterValues: { FAMILY: false, LIST: [] } })).toBe("Pick at least one thing to filter.");
    expect(validateRuleDraft({ ...draft, filterValues: { FAMILY: true } })).toBeNull();
    expect(validateRuleDraft({ ...draft, filterValues: { LIST: ["example.com"] } })).toBeNull();
  });

  it("a filter rule saves its kind and values, and no targetIds", () => {
    const draft = { ...named(changeKind(blankDraft({ kind: "internet" }), "filter")), filterValues: { FAMILY: true } };
    const body = ruleSaveBody(draft, null);
    expect(body).toMatchObject({ kind: "filter", scope: "group", filterValues: { FAMILY: true } });
    expect(body).not.toHaveProperty("targetIds");
    expect(body).not.toHaveProperty("domains");
    expect(ruleSaveBody(named(blankDraft({ kind: "internet" })), null)).not.toHaveProperty("filterValues");
  });

  it("a saved filter rule opens with its values", () => {
    expect(fromRule(saved({ kind: "filter", filterValues: { FAMILY: true, SAFE_SEARCH: true } })).filterValues).toEqual({ FAMILY: true, SAFE_SEARCH: true });
    expect(fromRule(saved()).filterValues).toEqual({});
    expect(ruleEditorParams({ kind: "filter" }).kind).toBe("filter");
  });

  it("a new filter rule starts with the offer's defaults", () => {
    const values = defaultFilterValues(offer([family, item("SAFE_SEARCH", "Safe Search", { defaultValue: true, value: true }), item("LIST", "Websites", { type: "enter", defaultValue: [], value: [] })]));
    expect(values).toEqual({ SAFE_SEARCH: true });
  });

  it("a problem that needs an item turns the first one on, once", () => {
    const draft = { ...changeKind(blankDraft({ kind: "internet" }), "filter"), filterValues: { SAFE_SEARCH: true } };
    const problems = [{ field: "SAFE_SEARCH", message: "UniFi Network needs basic filtering on to use Safe Search.", needs: ["FAMILY", "OTHER"] }];
    const first = applyFilterNeeds(draft, problems);
    expect(first.draft.filterValues).toEqual({ SAFE_SEARCH: true, FAMILY: true });
    expect(first.added).toEqual({ itemId: "FAMILY", field: "SAFE_SEARCH", message: problems[0].message, instead: ["OTHER"] });
    const again = applyFilterNeeds(first.draft, problems);
    expect(again).toEqual({ draft: first.draft, added: null });
    expect(applyFilterNeeds(draft, [{ field: "schedule", message: "No." }]).added).toBeNull();
    // A problem about an item that is off, such as an empty rule's, turns nothing on.
    expect(applyFilterNeeds({ ...draft, filterValues: {} }, [{ field: "FAMILY", message: "Pick one.", needs: ["FAMILY"] }]).added).toBeNull();
  });

  it("Safe Search with Block ads on turns nothing on, and with neither turns on basic filtering, naming Block ads", () => {
    const problems = [{ field: "SAFE_SEARCH", message: "UniFi Network needs basic filtering on to use Safe Search.", needs: ["FAMILY", "ADVERTISEMENT"] }];
    const base = changeKind(blankDraft({ kind: "internet" }), "filter");
    expect(applyFilterNeeds({ ...base, filterValues: { SAFE_SEARCH: true, ADVERTISEMENT: true } }, problems).added).toBeNull();
    const neither = applyFilterNeeds({ ...base, filterValues: { SAFE_SEARCH: true } }, problems);
    expect(neither.draft.filterValues).toEqual({ SAFE_SEARCH: true, FAMILY: true });
    expect(neither.added?.instead).toEqual(["ADVERTISEMENT"]);
    // Basic filtering turned off while Block ads is on isn't turned back on.
    const swapped = toggleFilterItem({ ...neither.draft, filterValues: { ...neither.draft.filterValues, ADVERTISEMENT: true } }, "FAMILY");
    expect(applyFilterNeeds(swapped, problems)).toEqual({ draft: swapped, added: null });
  });

  it("websites put in the content filter turn on basic filtering for Websites", () => {
    const problems = [{ field: "BLOCKED_WEBSITES", message: "UniFi Network needs basic filtering on to block websites.", needs: ["FAMILY", "ADVERTISEMENT"] }];
    const draft = { ...changeKind(blankDraft({ kind: "internet" }), "filter"), filterValues: { BLOCKED_WEBSITES: ["a.example"], WEBSITES_CONTENT_FILTER: true } };
    const next = applyFilterNeeds(draft, problems);
    expect(next.draft.filterValues.FAMILY).toBe(true);
    expect(next.added).toEqual({ itemId: "FAMILY", field: "BLOCKED_WEBSITES", message: problems[0].message, instead: ["ADVERTISEMENT"] });
    // An empty list is off, so it needs nothing.
    expect(applyFilterNeeds({ ...draft, filterValues: { BLOCKED_WEBSITES: [] } }, problems).added).toBeNull();
  });

  it("the editor says which other items would do", () => {
    expect(RULE_EDITOR_COPY.filter.instead(["Block ads"])).toBe("You can use Block ads instead.");
    expect(RULE_EDITOR_COPY.filter.instead(["Block ads", "Block trackers"])).toBe("You can use Block ads or Block trackers instead.");
    expect(RULE_EDITOR_COPY.filter.privacy).toEqual({ title: "Privacy", note: "What follows your family around the internet." });
  });

  it("the plan's entries read as writes, with the groups' and the items' names", () => {
    const draft = { ...changeKind(blankDraft({ kind: "internet" }), "filter"), filterValues: { FAMILY: true, SAFE_SEARCH: true } };
    const plan: RulePlan = {
      offer: offer([family, safeSearch]),
      problems: [],
      entries: [
        { name: "FamilyFi Homework filter", change: "new", kind: "Website filter", impact: { mode: "groups", groupIds: ["g1", "g2"] } },
        { name: "FamilyFi Old filter", change: "removed", kind: "Website filter", impact: { mode: "groups", groupIds: ["g1"] } },
        { name: "FamilyFi Net filter", change: "changed", kind: "Website filter", impact: { mode: "networks", networkIds: ["n1"] } },
      ],
    };
    expect(filterWrites(plan, new Map([["g1", "Kids"], ["g2", "TV"]]))).toEqual([
      { verb: "NEW", name: "FamilyFi Homework filter", detail: "Website filter for Kids and TV." },
      { verb: "DELETE", name: "FamilyFi Old filter", detail: "Website filter." },
      { verb: "CHANGE", name: "FamilyFi Net filter", detail: "Website filter." },
    ]);
  });

  it("the offer's items come back with this rule's values", () => {
    // The plan's offer carries this rule's selection in each item's value; the editor draws from the draft.
    const plan = offer([family, { ...safeSearch, value: true }]);
    const draft: EditorDraft = { ...changeKind(blankDraft({ kind: "internet" }), "filter"), filterValues: { SAFE_SEARCH: true } };
    expect(plan.items.map((entry) => entry.value)).toEqual(plan.items.map((entry) => draft.filterValues[entry.id] ?? entry.defaultValue));
  });
});
