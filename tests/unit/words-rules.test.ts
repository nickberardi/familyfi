import { describe, expect, it } from "vitest";
import { tableFor } from "@/i18n/tables";
import { ENGLISH } from "@/i18n/english";
import { createWords, type Words } from "@/i18n/words";
import { appControlsName, groupShortcuts, homeShortcutsCopy, siriShortcutsCopy } from "@/lib/app-controls";
import { resumeAnswer } from "@/lib/block-switch";
import { cardMarks, categoryRuleWhen, categorySheet, categorySlotStates, moreMarkLabels, type CategorySheetState } from "@/lib/category-marks";
import { countriesEditorCopy, countriesEditorState, countriesWrites, saveCountriesRule, validateCountriesDraft } from "@/lib/countries-editor";
import { addAppCopy, createAppRule, filterRuleName, filterSheetCopy, filterWebsitesHref } from "@/lib/filter-sheet";
import { addInternetPreset, applyRulePause, toggleRuleEnabled } from "@/lib/group-writes";
import { internetMarkLabel, internetMarkLook, type InternetRuleState } from "@/lib/internet-zone";
import { lockDnsCopy, lockDnsOpenLabel, lockDnsSummary, lockDnsWrites, saveLockDns, validateLockDnsDraft } from "@/lib/lock-dns";
import { rulePauseSheetTitle } from "@/lib/pause-sheet";
import { ruleGroupStateLines, ruleStateLine } from "@/lib/rule-actions";
import { catalogCopy, catalogFamiliar, searchByShownName } from "@/lib/rule-catalog";
import {
  addDomain,
  blankDraft,
  categoryWithWebsitesNote,
  deleteRule,
  deleteRuleCopy,
  fromRule,
  kindNote,
  ruleEditorBack,
  ruleEditorCopy,
  ruleEditorState,
  ruleKinds,
  saveRule,
  validateRuleDraft,
  windowTimeLabels,
  windowTitle,
} from "@/lib/rule-editor";
import { noRulesFor, ruleAppliesTo, rulesCopy, ruleStatus, ruleToggleNotice, ruleWhenLines } from "@/lib/rule-list";
import { overlapNotices, ruleWriteVerb } from "@/lib/rule-writes";
import { catalogLabel, internetRulePresets, parentFacingRuleLabel, ruleBlocksLabel, ruleName, type Rule } from "@/lib/rules";
import type { Group } from "@/lib/types";
import { categoryMarkLabel, categoryMarkWord, checkedAgo, type CategoryMarkState } from "@/lib/upstream";
import { MARKED, outsideMarks, strings, unmarked } from "../helpers/marked-words";

const NY = "America/New_York";
/** Wednesday, 2 PM in New York. */
const NOW = new Date("2026-07-29T18:00:00.000Z");
const UNTIL = "2026-07-30T00:00:00.000Z";
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const ODD = "{{count}} & 50% $t(rules.save)";
const OFF = { active: false, until: null, kind: "pause", by: null } as const;

const group = (overrides: Partial<Group> = {}): Group =>
  ({
    id: "g1", kind: "family", name: "Sam", monogram: "S", familyRole: "child", deviceCount: 2,
    suspension: { active: false, until: null, by: null }, allowance: { active: false, until: null, by: null },
    internetRuleIds: [], dohOverrideUrl: null, access: "available", ...overrides,
  }) as Group;

const rule = (overrides: Partial<Rule> = {}): Rule =>
  ({
    id: "r1", name: "Late", kind: "category", scope: "group", groupIds: ["g1"], targetIds: [4], enabled: true, pause: OFF, groupPauses: [],
    mode: "always", windows: [], useGeneratedName: false, policyNames: [], builtIn: null, ...overrides,
  }) as Rule;

const table = tableFor("en");
/** English but for the entries given, by area. */
const wordsWith = (rules: Record<string, string>, locale = "en") => createWords(locale, { ...table, rules: { ...table.rules, ...rules } });

/** What a write sends, and the notice it shows. */
async function sentBy(write: (mutate: never) => unknown) {
  const sent: { body?: Record<string, unknown> }[] = [];
  const notices: string[] = [];
  await write((async (run: (send: unknown) => Promise<unknown>, options?: { feedback?: { notice?: string } }) => {
    if (options?.feedback?.notice) notices.push(options.feedback.notice);
    return run(async (_path: string, init: { body?: Record<string, unknown> }) => (sent.push(init ?? {}), { rule: rule() }));
  }) as never);
  return { bodies: sent.map((item) => item.body), notices };
}

describe("a rule FamilyFi provides", () => {
  const german = wordsWith({ nameQuarantine: "Quarantäne", nameLockDns: "DNS sperren", nameCountries: "Länder sperren" });

  it("goes by its name in the language shown, whatever name is stored", () => {
    const named = (builtIn: Rule["builtIn"], name: string) => ruleName({ builtIn, name }, german);
    expect(named("quarantine", "Quarantine")).toBe("Quarantäne");
    expect(named("dns", "Lock DNS")).toBe("DNS sperren");
    expect(named("countries", "Old name")).toBe("Länder sperren");
    // The household's own rule is called what they called it, even by one of FamilyFi's names.
    expect(named(null, "Quarantine")).toBe("Quarantine");
    // One a newer server adds has only the name it came with.
    expect(named("newer", "Newer rule")).toBe("Newer rule");
    expect(named("constructor", "Newer rule")).toBe("Newer rule");
  });

  it("says that name in its notices, its pause sheet and Siri's answer", async () => {
    const quarantine = rule({ id: "quarantine", builtIn: "quarantine", name: "Quarantine" });
    expect(ruleToggleNotice(quarantine, german)).toMatch(/^Quarantäne turned off\./);
    expect((await sentBy((mutate) => toggleRuleEnabled(mutate, quarantine, german))).notices).toEqual([ruleToggleNotice(quarantine, german)]);
    expect(rulePauseSheetTitle(quarantine, "pause", german)).toContain("Quarantäne");
    expect((await sentBy((mutate) => applyRulePause(mutate, quarantine, { kind: "pauseFor", minutes: 30 }, NY, NOW, german))).notices[0]).toContain("Quarantäne");
    expect(resumeAnswer({ ruleId: "quarantine" }, [quarantine], NY, NOW, german).say).toContain("Quarantäne");
  });

  it("keeps the name of its entry on the gateway, whatever the language", () => {
    const saved = rule({ id: "countries", builtIn: "countries", kind: "internet", countries: ["KP"], policyNames: undefined });
    const [write] = countriesWrites({ enabled: true, countries: ["IR"], scope: "group", groupIds: ["g1"], networkIds: [] }, saved, [], german);
    expect(write!.name).toBe("FamilyFi Block countries");
    expect(appControlsName("apple", "Nick's iPhone")).toBe("Siri and Shortcuts on Nick's iPhone");
  });
});

describe("names a family saves", () => {
  const german = wordsWith({ presetBedtime: "Schlafenszeit", presetHomework: "Hausaufgaben", nameFor: "{{thing}} für {{name}}", categoryVideo: "Videos", someApp: "Eine App" });

  it("saves a preset under the name shown, and keeps its id", async () => {
    const [bedtime, homework] = internetRulePresets(group(), german);
    expect([bedtime, homework].map((preset) => [preset!.id, preset!.name, preset!.label])).toEqual([
      ["Bedtime", "Schlafenszeit", "Schlafenszeit 9 PM–7 AM"],
      ["Homework", "Hausaufgaben", "Hausaufgaben 3–6 PM"],
    ]);
    const { bodies } = await sentBy((mutate) => addInternetPreset(mutate, group(), bedtime!, german));
    expect(bodies[0]).toMatchObject({ name: "Schlafenszeit", windows: [{ name: "Schlafenszeit", start: "21:00" }] });
  });

  it("writes a preset's times on a 24-hour clock", () => {
    const words = createWords("en", table, false);
    expect(["child", "teen"].flatMap((familyRole) => internetRulePresets({ kind: "family", familyRole }, words).map((preset) => preset.label))).toEqual([
      "Bedtime 21:00–07:00", "Homework 15:00–18:00", "Bedtime 21:00–07:00", "School nights 23:00–06:00",
    ]);
  });

  it("names a rule made from a sheet as the sheet reads", async () => {
    const [video] = categorySlotStates(group(), [], [], NY, NOW, german);
    const sheet = categorySheet(video!);
    expect(filterRuleName(group(), sheet, german)).toBe("Videos für Sam");
    expect(filterWebsitesHref(group(), sheet, german)).toContain(`name=${encodeURIComponent("Videos für Sam")}`);
    const { bodies } = await sentBy((mutate) => createAppRule(mutate, group(), undefined, 7, "always", german));
    expect(bodies[0]).toMatchObject({ name: "Eine App für Sam", targetIds: [7] });
  });

  it("finds a category by the name shown", () => {
    const words = wordsWith({ categorySocial: "Sozial" });
    expect(catalogFamiliar("category", "sozi", words).map((item) => item.id)).toEqual([24]);
    expect(catalogFamiliar("category", "social", words)).toEqual([]);
    // Typed without its accents, or with them.
    const accented = wordsWith({ categorySocial: "Österreich" });
    for (const query of ["osterreich", "ÖSTER"]) expect(catalogFamiliar("category", query, accented).map((item) => item.id), query).toEqual([24]);
  });

  it("finds the gateway's Adult category by the name shown, and asks in English only what was typed", async () => {
    const catalog = [{ id: 22, name: "Adult" }, { id: 23, name: "Young adult books" }, { id: 40, name: "Rotary clubs" }];
    const search = async (kind: "category" | "app", filter: string, words: Words) => {
      const asked: string[] = [];
      const request = async <T,>(path: string) => {
        asked.push(path);
        const typed = new URL(path, "http://home").searchParams.get("filter")?.toLowerCase() ?? "";
        const items = catalog.filter((item) => item.name.toLowerCase().includes(typed));
        return { categories: items, applications: items } as T;
      };
      const found = await searchByShownName(request, kind, filter, words);
      return { asked: asked.map((path) => path.split("?filter=")[1]), found: found.map((item) => item.id) };
    };
    const words = wordsWith({ categoryAdult: "Erotik" });
    expect(await search("category", "EROT", words)).toEqual({ asked: ["EROT", "Adult"], found: [22] });
    // Its other answers to "Adult" are not what was typed, and an answer to both comes once.
    expect(await search("category", "rot", words)).toEqual({ asked: ["rot", "Adult"], found: [22, 40] });
    expect(await search("category", "adult", words)).toEqual({ asked: ["adult"], found: [22, 23] });
    expect(await search("app", "erot", words)).toEqual({ asked: ["erot"], found: [] });
    for (const filter of ["adult", "a", "Adult", "erotik"]) expect((await search("category", filter, ENGLISH)).asked, filter).toEqual([filter]);
  });

  it("shows text a family typed exactly as typed", () => {
    const own = rule({ name: ODD, windows: [{ id: "w", name: ODD, days: EVERY_DAY, start: "21:00", end: "07:00" }], mode: "scheduled" });
    expect(ruleToggleNotice(own, ENGLISH)).toBe(`${ODD} turned off. FamilyFi writes it to the gateway next.`);
    expect(deleteRuleCopy(own, ENGLISH).title).toBe(`Delete “${ODD}”?`);
    expect(noRulesFor(group({ name: ODD }), ENGLISH)).toBe(`No rules for ${ODD} yet. Their devices stay online and unfiltered.`);
    expect(addDomain(blankDraft({ kind: "domain" }), ODD, ENGLISH).error).toBe(`“${ODD}” is not a website domain.`);
    expect(windowTitle({ name: ODD }, 0, ENGLISH)).toBe(ODD);
  });
});

describe("counts and lists", () => {
  it("counts none, one and several", () => {
    const websites = (count: number) => ruleBlocksLabel(rule({ kind: "domain", domains: Array.from({ length: count }, (_, index) => `s${index}.com`) }), new Map(), ENGLISH);
    expect([0, 1, 2, 3].map(websites)).toEqual(["0 websites · ", "1 website · s0.com", "2 websites · s0.com, s1.com", "3 websites · s0.com, s1.com…"]);
    const ago = (minutes: number) => checkedAgo(new Date(NOW.getTime() - minutes * 60_000).toISOString(), NOW.getTime(), ENGLISH);
    expect([0, 1, 59, 60, 1440, 2880].map(ago)).toEqual(["just now", "1m ago", "59m ago", "1h ago", "1d ago", "2d ago"]);
    expect(checkedAgo("never", undefined, ENGLISH)).toBe("just now");
  });

  it("lets a language's verb agree with how many names it follows", () => {
    const french = wordsWith({ unruled_one: "{{names}} reste", unruled_other: "{{names}} restent", categoriesAndWebsite_one: "{{categories}} manque", categoriesAndWebsite_other: "{{categories}} manquent" }, "fr");
    expect(french.t("rules.unruled", { names: "Ann", count: 1 })).toBe("Ann reste");
    expect(french.t("rules.unruled", { names: "Ann, Ben", count: 2 })).toBe("Ann, Ben restent");
    expect(categoryWithWebsitesNote(["a.com"], 2, ["Video"], french)).toBe("Video manque");
    expect(categoryWithWebsitesNote(["a.com"], 2, ["Video", "Social"], french)).toBe("Video and Social manquent");
  });

  it("lets a language say one website and several apart in a category rule's note", () => {
    const german = wordsWith({ categoryAndWebsite: "die {{websites}}", categoryAndWebsites: "{{websites}}, die", categoriesAndWebsite_other: "eine {{websites}}", categoriesAndWebsites_other: "mehrere {{websites}}" });
    const note = (domains: string[], categories: number) => categoryWithWebsitesNote(domains, categories, ["Video", "Social"], german);
    expect([note(["a.com"], 1), note(["a.com", "b.com"], 1)]).toEqual(["die a.com", "a.com and b.com, die"]);
    expect([note(["a.com"], 2), note(["a.com", "b.com"], 2)]).toEqual(["eine a.com", "mehrere a.com and b.com"]);
  });
});

/** Every text this area says, in one language, with names no entry holds. */
async function everything(words: Words): Promise<string[]> {
  const by = { accountId: null, name: "Nick" };
  const window = (id: string, name: string, start: string, end: string, days = EVERY_DAY) => ({ id, name, days, start, end });
  const windows = [window("a", "", "13:00", "20:00"), window("b", "Late", "19:00", "23:00", [1, 2])];
  const lifts = (["pause", "allow"] as const).flatMap((kind) => [null, UNTIL].flatMap((until) => [null, by].map((who) => ({ active: true, until, kind, by: who }))));
  const kinds = ["internet", "category", "app", "domain"] as const;
  const builtIns = ["quarantine", "dns", "countries"] as const;
  const groups = [group()];
  const said: unknown[] = [];
  const say = (...items: unknown[]) => said.push(...items);

  // The list.
  const scheduled = rule({ mode: "scheduled", windows });
  for (const item of [...builtIns.map((builtIn) => rule({ builtIn, name: "stored", countries: ["KP"] })), ...kinds.map((kind) => rule({ kind, targetIds: [4, 99], domains: ["a.com"] }))]) {
    say(ruleBlocksLabel(item, new Map(), words), ruleAppliesTo({ ...item, groupIds: ["g1", "gone"] }, groups, [], words), ruleToggleNotice(item, words), ruleToggleNotice({ ...item, enabled: false }, words));
  }
  say(ruleAppliesTo(rule({ builtIn: "countries", groupIds: [] }), groups, [], words), ruleAppliesTo(rule({ scope: "network", networkIds: ["n"] }), groups, [], words));
  say(ruleWhenLines(rule(), words).map((line) => line.times), ruleWhenLines(scheduled, words).map((line) => [line.times, line.days]));
  for (const pause of lifts) {
    say(ruleStateLine({ pause }, NY, NOW, words), ruleStatus(rule({ groupPauses: [{ groupId: "g1", pause }] }), NY, NOW, words).line);
    for (const builtIn of [null, "dns"]) say(ruleGroupStateLines({ builtIn, groupPauses: [{ groupId: "gone", pause }] }, {}, NY, NOW, words));
  }
  const both = [lifts[0]!, lifts[4]!].map((pause, index) => ({ groupId: `g${index}`, pause }));
  for (const item of [rule(), scheduled, rule({ enabled: false }), rule({ mode: "scheduled" }), rule({ groupIds: ["g0", "g1"], groupPauses: both })]) say(ruleStatus(item, NY, new Date("2026-07-29T10:00:00Z"), words).line);
  say(rulesCopy(words), noRulesFor(group(), words), noRulesFor(group({ kind: "things" }), words), words.t("rules.unruled", { names: "Sam", count: 1 }), words.t("rules.unruled", { names: "Sam, Sam", count: 2 }));

  // The editor.
  const copy = ruleEditorCopy(words);
  say(copy, [true, false].flatMap((one) => [copy.when.websitesNote(one), copy.when.alwaysWebsitesNote(one), copy.when.addWebsitesNote(one)]));
  for (const domains of [["a.com"], ["a.com", "b.com"]]) {
    for (const categories of [["Sam"], ["Sam", "Nick"]]) say(copy.policyNames.websitesNote(categories, domains), categoryWithWebsitesNote(domains, categories.length, categories, words), categoryWithWebsitesNote(domains, 3, categories, words));
  }
  say(ruleKinds(words).map((item) => item.label));
  for (const kind of kinds) {
    const draft = { ...blankDraft({ kind }), name: "" };
    say(kindNote(kind, words), windowTimeLabels(kind, words), ruleEditorState(draft, null, undefined, words).title, ruleEditorState(draft, null, undefined, words).summary);
    const named = { ...draft, name: "Late" };
    const filled = { ...named, groupIds: ["g1"], targetIds: [4], domains: ["a.com"], mode: "scheduled" as const };
    const bad = { key: "k", name: "", start: "10:00", end: "10:00" };
    say(...[draft, named, { ...named, scope: "network" as const }, { ...named, groupIds: ["g1"] }, { ...filled, windows: [] }, { ...filled, windows: [{ ...bad, days: [] }] }, { ...filled, windows: [{ ...bad, days: [1] }] }].map((item) => validateRuleDraft(item, words)));
  }
  say(ruleEditorBack(null, [], words).label, ruleEditorBack("gone", [], words).label, ruleEditorBack("g1", groups, words).label, windowTitle({ name: "" }, 1, words), deleteRuleCopy(rule({ name: "Late" }), words), addDomain(blankDraft({ kind: "domain" }), "Late", words).error);
  say(overlapNotices(windows, words), (["NEW", "CHANGE", "DELETE", "KEEP"] as const).map((verb) => ruleWriteVerb(verb, words)));
  const details = (item: Rule, change: object, websites = {}) => say(ruleEditorState({ ...fromRule(item), ...change }, item, websites, words).writes.map((write) => write.detail));
  details(rule(), {});
  details(rule(), { name: "Late", targetIds: [8], groupIds: ["g2"] }, { video: ["a.com"] });
  details(rule(), { mode: "scheduled", windows: fromRule(scheduled).windows });
  details(scheduled, { mode: "always" });
  details(scheduled, { windows: [{ ...fromRule(scheduled).windows[0]!, start: "12:00" }] });
  details(scheduled, { windows: fromRule(scheduled).windows.map((item) => ({ ...item, start: "12:00", days: [3] })) });
  for (const kind of ["category", "app"] as const) say(catalogCopy(kind, words), catalogCopy(kind, words).none("Late"), catalogLabel(kind, 99, new Map(), words), parentFacingRuleLabel(rule({ kind, name: "", targetIds: [99] }), new Map(), words));

  // Block countries and Lock DNS.
  const countries = { enabled: true, countries: ["KP"], scope: "group" as const, groupIds: ["g1"], networkIds: [] };
  const savedCountries = rule({ builtIn: "countries", countries: ["KP"], policyNames: ["Late"] });
  const drafts = [countries, { ...countries, enabled: false, countries: ["IR"], groupIds: ["g2"] }, { ...countries, countries: [] }, { ...countries, groupIds: [] }, { ...countries, scope: "network" as const }];
  say(countriesEditorCopy(words));
  for (const draft of drafts) {
    say(countriesEditorState(draft, savedCountries, groups, words).summary, validateCountriesDraft(draft, words));
    for (const saved of [savedCountries, { ...savedCountries, enabled: false }]) say(countriesWrites(draft, saved, groups, words).map((write) => write.detail));
  }
  const dns = { enabled: true, scope: "group" as const, groupIds: ["g1"], networkIds: [], blockPrivateRelay: true };
  const dnsDrafts = [dns, { ...dns, enabled: false }, { ...dns, blockPrivateRelay: false }, { ...dns, groupIds: [] }, { ...dns, groupIds: ["g2"] }];
  say(lockDnsCopy(words), validateLockDnsDraft({ ...dns, scope: "network" }, words), (["household", "group", "network"] as const).map((source) => lockDnsOpenLabel({ source, name: "Sam" }, words)));
  for (const before of dnsDrafts) say(lockDnsSummary(before, words), dnsDrafts.flatMap((after) => lockDnsWrites(before, after, words).map((write) => write.detail)));

  // Marks and their sheets.
  for (const state of ["rule", "blocked", "partial", "open", "unknown"] satisfies CategoryMarkState[]) say(categoryMarkWord(state, words), categoryMarkLabel("Sam", state, words));
  for (const state of ["none", "off", "lifted"] satisfies InternetRuleState[]) say(internetMarkLook(group(), [], NY, NOW, state, words).word, internetMarkLabel(group(), [], NY, NOW, state, words));
  const paused = group({ suspension: { active: true, until: null, by: null } });
  say(internetMarkLook(paused, [], NY, NOW, undefined, words).word, internetMarkLabel(paused, [], NY, NOW, undefined, words));
  say([0, 1, 9].flatMap((total) => [true, false].map((more) => ({ ...moreMarkLabels(more, total, 2, words), badge: "" }))), categoryRuleWhen(rule(), words), categoryRuleWhen(scheduled, words));
  const { ordered } = cardMarks(categorySlotStates(group(), [], [], NY, NOW, words), { open: true, more: false });
  say(ordered.map((item) => item.label));
  const sheet = (overrides: object) => ({ kind: "category", name: "Late", categoryId: 4, domains: [], rule: undefined, upstream: null, activelyBlocking: false, ...overrides }) as CategorySheetState;
  const check = (verdict: string, totalCount: number) => ({ verdict, checkedAt: NOW.toISOString(), blockedCount: 1, totalCount });
  const two = rule({ name: "Late", targetIds: [4, 8], groupIds: ["g1", "g2"] });
  const states = [
    ...[check("blocked", 3), check("partial", 1), check("partial", 3)].map((upstream) => sheet({ upstream })),
    ...[[], ["a.com"], ["a.com", "b.com"]].map((domains) => sheet({ categoryId: null, domains })),
    sheet({}), sheet({ rule: two, activelyBlocking: true }), sheet({ rule: { ...two, enabled: false } }), sheet({ rule: two, upstream: check("blocked", 3) }),
    ...lifts.flatMap((pause) => [sheet({ rule: { ...two, pause } }), sheet({ rule: { ...two, groupPauses: [{ groupId: "g1", pause }] } })]),
  ];
  for (const state of states) {
    const { action: _code, choices, ...rest } = filterSheetCopy(group(), state, NOW.getTime(), words);
    say(rest, choices.map(({ label, note }) => [label, note]));
  }
  say(addAppCopy(group(), words), filterRuleName(group(), { name: "Late" }, words));

  // Siri, shortcuts and notices.
  say(siriShortcutsCopy(words), siriShortcutsCopy(words).phrases("Sam"), homeShortcutsCopy(words), homeShortcutsCopy(words).addFor("Sam"), groupShortcuts(groups, "app", words).map((item) => [item.shortLabel, item.longLabel]));
  say(internetRulePresets(group(), words).map((preset) => preset.label), internetRulePresets(group({ familyRole: "teen" }), words).map((preset) => preset.label));
  const draft = { ...fromRule(rule()), name: "Late" };
  for (const write of [
    (mutate: never) => saveRule(mutate, draft, null, words),
    (mutate: never) => saveRule(mutate, draft, rule(), words),
    (mutate: never) => deleteRule(mutate, rule({ name: "Late" }), words),
    (mutate: never) => saveCountriesRule(mutate, countries, savedCountries, words),
    (mutate: never) => saveLockDns(mutate, rule({ builtIn: "dns" }), dns, words),
  ]) say((await sentBy(write)).notices);
  return strings(said);
}

describe("everything the rules say", () => {
  // The weekday names are JavaScript's own for the locale.
  it("comes from the language files, but for names", async () => {
    const [marked, english] = [await everything(MARKED), await everything(ENGLISH)];
    expect(marked.map(unmarked)).toEqual(english);
    const loose = marked.filter((text) => /[a-z]/i.test(["Sam", "Nick", "Late", "a.com", "b.com", "Mon, Tue"].reduce((left, name) => left.replaceAll(name, ""), outsideMarks(text))));
    expect(loose).toEqual([]);
  });

  it("must be told the language", () => {
    const forgotten = () => {
      // @ts-expect-error the language is required
      ruleWhenLines(rule());
      // @ts-expect-error the language is required
      ruleStatus(rule(), NY, NOW);
      // @ts-expect-error the language is required
      ruleBlocksLabel(rule(), new Map());
      // @ts-expect-error the language is required
      filterSheetCopy(group(), {} as CategorySheetState, 0);
      // @ts-expect-error the language is required
      categorySlotStates(group(), [], [], NY, NOW);
      // @ts-expect-error the language is required
      ruleEditorState(blankDraft({ kind: "app" }), null, {});
    };
    expect(forgotten).toBeTypeOf("function");
  });
});
