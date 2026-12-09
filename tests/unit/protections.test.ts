/**
 * Household protections (#596): its picks and what the rule editor says it covers, the page's draft
 * and write preview, its place in Checkup and on the Rules page, how the sync plans it, and each step
 * of the handover from Lock DNS, which never leaves port 53 open.
 */

import { AssignmentState, GroupKind, RuleKind, RuleMode, RuleScope } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { protectionLine, protectionOn, protectionTitle, recommendedRules, turnOnRecommended } from "@/lib/checkup";
import {
  PROTECTION_PICKS,
  protectionName,
  protectionOnlyPick,
  protectionsCoverNote,
  protectionsList,
  WORKAROUNDS_PICK,
  type FilterCatalogItem,
} from "@/lib/filter-rules";
import { rulePauseSheetBody } from "@/lib/pause-sheet";
import {
  fromProtectionsRule,
  PROTECTIONS_COPY,
  protectionsAppliesNote,
  protectionsDirty,
  protectionsExtras,
  protectionsOffer,
  protectionsSummary,
  protectionsWrites,
  saveProtections,
  toggleProtection,
  validateProtectionsDraft,
} from "@/lib/protections";
import { ruleGroupStateLines } from "@/lib/rule-actions";
import { ruleAppliesTo, ruleMarkSpec, rulesListView } from "@/lib/rule-list";
import { groupScopedRules, PROTECTIONS_RULE_ID, ruleBlocksLabel, type Rule } from "@/lib/rules";
import { liveSetupDone } from "@/lib/setup-steps";
import type { Group } from "@/lib/types";
import { lockDnsHandedOver, withProtectionsGroups, workaroundsCoverage } from "@/server/protections";
import { blocksWorkarounds, firewallParts, planRulePolicies, type PlanRule } from "@/server/unifi/plan-rules";
import { memoryOwnership, ruleContentEntries, UnifiFilterPlugin } from "@/server/filters/plugins/unifi/plugin";
import { createMockUnifiState, MockUnifiClient } from "@/server/unifi/mock";
import { entry } from "@/server/filters/conformance/harness";

const CATALOG: FilterCatalogItem[] = [
  { key: "FAMILY", area: "parental", name: "Adult content" },
  { key: "ADVERTISEMENT", area: "privacy", name: "Ads" },
  { key: "MALWARE", area: "security", name: "Malware" },
  { key: "safe_search.search", area: "parental", name: "Safe Search", requires: { anyOf: ["FAMILY", "ADVERTISEMENT"], default: "FAMILY", why: "Safe Search needs basic filtering." } },
  { key: "safe_search.youtube", area: "parental", name: "YouTube Restricted Mode", requires: { anyOf: ["FAMILY", "ADVERTISEMENT"], default: "FAMILY", why: "Safe Search needs basic filtering." } },
  { key: "workarounds", area: "parental", name: "Block workarounds" },
];

const protections = (patch: Partial<Rule> = {}): Rule => ({
  id: PROTECTIONS_RULE_ID,
  name: "Household protections",
  kind: "filter",
  version: 2,
  scope: "group",
  groupIds: [],
  picks: [],
  sitesDeny: [],
  sitesAllow: [],
  blockPrivateRelay: false,
  openDns: [],
  enabled: true,
  pause: { active: false, until: null, kind: "pause", by: null },
  groupPauses: [],
  mode: "always",
  useGeneratedName: false,
  policyNames: [],
  builtIn: "protections",
  ...patch,
});

const groups: Group[] = [
  { id: "kid", name: "Sam", kind: "family" },
  { id: "tv", name: "Den TV", kind: "things" },
] as Group[];

describe("protection picks and the rule editor's note", () => {
  it("names each pick in the page's order, and keeps Block workarounds to protections alone", () => {
    expect(PROTECTION_PICKS.map((item) => item.key).at(-1)).toBe(WORKAROUNDS_PICK);
    expect(protectionName("BOTNETS")).toBe("Hijacked devices");
    expect(protectionName("GAMBLING", [{ key: "GAMBLING", name: "Gambling" }])).toBe("Gambling");
    expect(protectionName("OTHER")).toBe("OTHER");
    expect(protectionsList(["workarounds", "ADVERTISEMENT", "safe_search.search"])).toBe("Safe Search, Block ads and Block workarounds");
    expect(protectionsList(["MALWARE"])).toBe("Malware");
    expect(protectionsList(["OTHER", "MALWARE"])).toBe("Malware and OTHER");
    expect(protectionsList([])).toBe("");
    expect([protectionOnlyPick("workarounds"), protectionOnlyPick("ADVERTISEMENT")]).toEqual([true, false]);
  });

  it("says what protections already cover for the rule's groups, and nothing when they cover none of them", () => {
    expect(protectionsCoverNote(undefined, ["kid"])).toBeNull();
    expect(protectionsCoverNote(protections(), ["kid"])).toBeNull();
    expect(protectionsCoverNote(protections({ picks: ["ADVERTISEMENT"] }), ["kid"])).toBe("Block ads is already on for everyone in");
    expect(protectionsCoverNote(protections({ picks: ["ADVERTISEMENT", "MALWARE"], groupIds: ["kid"] }), ["kid", "tv"])).toBe("Block ads and Malware are already on for some of them in");
    expect(protectionsCoverNote(protections({ picks: ["ADVERTISEMENT"], groupIds: ["kid"] }), ["tv"])).toBeNull();
    expect(protectionsCoverNote(protections({ picks: ["ADVERTISEMENT"], scope: "network", networkIds: ["n1"] }), ["kid"])).toBeNull();
  });
});

describe("the Household protections page", () => {
  it("offers what the catalog holds, Block workarounds always, and shows what a pick turned on", () => {
    expect(protectionsOffer(CATALOG).map((item) => item.key)).toEqual(["safe_search.search", "safe_search.youtube", "ADVERTISEMENT", "MALWARE", "workarounds"]);
    expect(protectionsOffer(null).map((item) => item.key)).toEqual(["workarounds"]);
    const on = toggleProtection(fromProtectionsRule(protections()), "safe_search.search", CATALOG);
    expect([on.picks, on.addedFor]).toEqual([["safe_search.search", "FAMILY"], { FAMILY: "Safe Search" }]);
    expect(protectionsExtras(on, CATALOG)).toEqual([{ key: "FAMILY", name: "Basic filtering", why: "Safe Search needs basic filtering." }]);
    expect(protectionsExtras({ picks: ["GAMBLING"] }, null)).toEqual([{ key: "GAMBLING", name: "GAMBLING", why: null }]);
    // A second pick that needs it adds nothing more; dropping the last one that needs it drops it.
    const both = toggleProtection(on, "safe_search.youtube", CATALOG);
    expect(both.picks).toEqual(["safe_search.search", "FAMILY", "safe_search.youtube"]);
    const one = toggleProtection(both, "safe_search.search", CATALOG);
    expect(one.picks).toEqual(["FAMILY", "safe_search.youtube"]);
    const none = toggleProtection(one, "safe_search.youtube", CATALOG);
    expect([none.picks, none.addedFor]).toEqual([[], {}]);
    // A pick with what it needs already on adds nothing.
    expect(toggleProtection({ ...fromProtectionsRule(protections({ picks: ["ADVERTISEMENT"] })) }, "safe_search.search", CATALOG).picks).toEqual(["ADVERTISEMENT", "safe_search.search"]);
    expect(toggleProtection(fromProtectionsRule(protections()), "workarounds", null).picks).toEqual(["workarounds"]);
  });

  it("says whom it covers, what it holds, and when it has changed", () => {
    const draft = fromProtectionsRule(protections({ picks: ["ADVERTISEMENT"] }));
    expect(protectionsSummary(draft)).toBe("Built in · always on · Block ads");
    expect(protectionsSummary({ picks: [] })).toBe("Built in · always on");
    expect(protectionsAppliesNote(draft)).toBe(PROTECTIONS_COPY.appliesTo.everyone);
    expect(protectionsAppliesNote({ ...draft, groupIds: ["kid"] })).toBe(PROTECTIONS_COPY.appliesTo.some);
    expect(protectionsAppliesNote({ ...draft, scope: "network" })).toBe(PROTECTIONS_COPY.appliesTo.networks);
    expect(validateProtectionsDraft({ ...draft, scope: "network", networkIds: [] })).toBe(PROTECTIONS_COPY.appliesTo.noNetwork);
    expect(validateProtectionsDraft(draft)).toBeNull();
    const saved = protections({ picks: ["ADVERTISEMENT"] });
    expect(protectionsDirty(saved, draft)).toBe(false);
    expect(protectionsDirty(saved, { ...draft, picks: ["MALWARE"] })).toBe(true);
    expect(protectionsDirty(saved, { ...draft, blockPrivateRelay: true })).toBe(true);
    expect(protectionsDirty(saved, { ...draft, groupIds: ["kid"] })).toBe(true);
    expect(fromProtectionsRule({ scope: "group" } as Rule)).toMatchObject({ groupIds: [], networkIds: [], picks: [], blockPrivateRelay: false });
  });

  it("previews its content policy and Block workarounds' parts, everyone counting as something", () => {
    const empty = fromProtectionsRule(protections());
    expect(protectionsWrites(empty, empty)).toEqual([]);
    const ads = { ...empty, picks: ["ADVERTISEMENT"] };
    expect(protectionsWrites(empty, ads)).toEqual([{ verb: "NEW", name: "FamilyFi Household protections", detail: "Filters Block ads" }]);
    expect(protectionsWrites(ads, ads)).toEqual([{ verb: "KEEP", name: "FamilyFi Household protections", detail: "Filters Block ads" }]);
    expect(protectionsWrites(ads, { ...ads, picks: ["MALWARE"] })[0]).toMatchObject({ verb: "CHANGE" });
    expect(protectionsWrites(ads, { ...ads, groupIds: ["kid"] })[0]).toMatchObject({ verb: "CHANGE" });
    expect(protectionsWrites(ads, empty)).toEqual([{ verb: "DELETE", name: "FamilyFi Household protections", detail: "Nothing to filter" }]);
    const workarounds = protectionsWrites(empty, { ...empty, picks: ["workarounds"] });
    expect(workarounds.map((write) => [write.verb, write.name])).toEqual([
      ["NEW", "FamilyFi Block workarounds"],
      ["NEW", "FamilyFi Block workarounds services"],
      ["NEW", "FamilyFi Block workarounds services IPv6"],
      ["NEW", "FamilyFi Block workarounds names"],
    ]);
    const chosen = { ...empty, picks: ["workarounds"], groupIds: ["kid"] };
    expect(protectionsWrites(chosen, chosen).every((write) => write.verb === "KEEP")).toBe(true);
    // Whole networks with none picked can't be saved, so it previews nothing changing.
    expect(protectionsWrites(chosen, { ...chosen, scope: "network", networkIds: [] }).every((write) => write.verb === "KEEP")).toBe(true);
    expect(protectionsWrites({ ...chosen, scope: "network", networkIds: ["n1"] }, { ...chosen, scope: "network", networkIds: ["n1"] }).every((write) => write.verb === "KEEP")).toBe(true);
  });

  it("saves its picks, what it applies to and Private Relay in one PATCH", async () => {
    const sent: { path: string; body: unknown }[] = [];
    const mutate = (async (run: (send: (path: string, init: { body: unknown }) => Promise<unknown>) => Promise<unknown>) =>
      run(async (path, init) => {
        sent.push({ path, body: init.body });
        return { rule: protections() };
      })) as never;
    await saveProtections(mutate, { id: PROTECTIONS_RULE_ID }, { ...fromProtectionsRule(protections()), picks: ["workarounds", "ADVERTISEMENT"], groupIds: ["kid"] });
    expect(sent).toEqual([{ path: "/api/v1/rules/protections", body: { picks: ["ADVERTISEMENT", "workarounds"], scope: "group", groupIds: ["kid"], blockPrivateRelay: false } }]);
  });
});

describe("Household protections in Checkup, Setup and the Rules page", () => {
  const quarantine = { ...protections(), id: "quarantine", name: "Quarantine", kind: "internet", builtIn: "quarantine", enabled: true } as Rule;
  const countries = { ...protections(), id: "countries", name: "Block countries", kind: "domain", builtIn: "countries", countries: ["RU"], enabled: true } as Rule;

  it("is a recommended protection, on once it holds a pick, and Lock DNS stands in for it from an older server", () => {
    const empty = protections();
    expect(recommendedRules([countries, empty, quarantine]).map((rule) => rule.id)).toEqual(["quarantine", "protections", "countries"]);
    expect(recommendedRules([{ ...countries, id: "dns", builtIn: "dns" } as Rule]).map((rule) => rule.id)).toEqual(["dns"]);
    expect([protectionOn(empty), protectionOn(protections({ picks: ["ADVERTISEMENT"] })), protectionOn(countries)]).toEqual([false, true, true]);
    expect(protectionTitle(empty)).toBe("Household protections");
    expect(protectionLine(empty, groups)).toBe(PROTECTIONS_COPY.title === "Household protections" ? "Nothing picked yet. Turning it on blocks workarounds for your family" : "");
    expect(protectionLine(protections({ picks: ["ADVERTISEMENT"] }), groups)).toBe("Block ads for everyone");
    expect(protectionLine(protections({ picks: ["ADVERTISEMENT"], groupIds: ["kid", "gone"] }), groups)).toBe("Block ads for Sam and Deleted group");
    expect(protectionLine(protections({ picks: ["MALWARE"], scope: "network", networkIds: ["n1"] }), groups, [{ id: "n1", name: "Main" }])).toBe("Malware for everything on Main");
    const live = (rules: Rule[]) => liveSetupDone({ household: { consoleTimezone: null, timezone: "UTC" }, devices: [], groups: [], accounts: [], rules } as never).protection;
    expect([live([quarantine, empty, countries]), live([quarantine, protections({ picks: ["MALWARE"] }), countries])]).toEqual([false, true]);
  });

  it("turns on only what is off: protections with nothing picked", async () => {
    const sent: string[] = [];
    const mutate = (async (run: (send: (path: string) => Promise<unknown>) => Promise<unknown>) =>
      run(async (path) => {
        sent.push(path);
        return { rule: protections() };
      })) as never;
    await turnOnRecommended(mutate, [quarantine, protections(), countries]);
    await turnOnRecommended(mutate, [quarantine, protections({ picks: ["MALWARE"] }), countries]);
    expect(sent).toEqual(["/api/v1/rules/protections/on"]);
  });

  it("reads as everyone with no group, never as a block on a group, and has its own glyph and words", () => {
    const rule = protections({ picks: ["ADVERTISEMENT", "workarounds"], groupIds: ["kid"] });
    expect(ruleAppliesTo(protections(), groups, [])).toEqual(["Everyone"]);
    expect(ruleAppliesTo(rule, groups, [])).toEqual(["Sam"]);
    expect(ruleMarkSpec(rule)).toEqual({ icon: "shield-check" });
    expect(groupScopedRules([rule], "kid")).toEqual([]);
    expect(rulesListView([rule], groups, null).unruled).toEqual(["Sam", "Den TV"]);
    expect(ruleBlocksLabel(rule, new Map())).toBe("Block ads and Block workarounds");
    expect(ruleBlocksLabel(protections(), new Map())).toBe("Nothing picked yet");
    expect(rulePauseSheetBody(rule, "pause")).toMatch(/^Household protections are off/);
    const allowed = protections({ groupPauses: [{ groupId: "kid", pause: { active: true, until: null, kind: "allow", by: null } }] });
    expect(ruleGroupStateLines(allowed, { kid: "Sam" }, "UTC", new Date())).toEqual(["Allowed for Sam until resumed"]);
  });
});

const planRule = (patch: Partial<PlanRule> = {}): PlanRule => ({
  id: PROTECTIONS_RULE_ID,
  name: "Household protections",
  useGeneratedName: false,
  kind: RuleKind.filter,
  scope: RuleScope.group,
  groupIds: ["kid"],
  networkIds: [],
  targetIds: [],
  domains: [],
  picks: ["workarounds", "ADVERTISEMENT"],
  enabled: true,
  paused: false,
  system: false,
  liftedGroupIds: [],
  mode: RuleMode.always,
  windows: [],
  ...patch,
});

describe("planning Household protections", () => {
  const devices = [{ mac: "02:00:00:00:00:01", assignment: AssignmentState.assigned, groupId: "kid", zoneId: "zone-1", inScope: true }];

  it("plans Block workarounds as Lock DNS's parts under its own name, and its other picks as content", () => {
    expect(blocksWorkarounds(planRule())).toBe(true);
    expect(blocksWorkarounds(planRule({ picks: ["ADVERTISEMENT"] }))).toBe(false);
    expect(blocksWorkarounds({ id: "dns" })).toBe(true);
    expect(blocksWorkarounds({ id: "r1", picks: ["workarounds"] })).toBe(false);
    expect(firewallParts(planRule({ picks: ["ADVERTISEMENT"] }))).toEqual([]);
    const planned = planRulePolicies({ destinationZoneId: "ext", zoneNames: { "zone-1": "Internal" }, groups: [{ id: "kid", kind: GroupKind.family }], devices, rules: [planRule()] });
    expect(planned.policies.map((policy) => [policy.windowKey, policy.name])).toEqual([
      ["ports", "FamilyFi Block workarounds"],
      ["addresses", "FamilyFi Block workarounds services"],
      ["addresses-v6", "FamilyFi Block workarounds services IPv6"],
      ["names", "FamilyFi Block workarounds names"],
    ]);
    // Never an orphan with no network left: it is built in.
    const none = planRulePolicies({ destinationZoneId: "ext", groups: [], devices, rules: [planRule({ scope: RuleScope.network, networkIds: [] })] });
    expect([none.policies, [...none.orphanRuleIds]]).toEqual([[], []]);
    const entries = ruleContentEntries([planRule()], { destinationZoneId: "ext", groups: [], devices }, "UTC", () => ({ code: "sync", serviceText: "", changeId: "c" }));
    expect(entries.map((item) => item.what.picks)).toEqual([["ADVERTISEMENT"]]);
    expect(ruleContentEntries([planRule({ picks: ["workarounds"] })], { destinationZoneId: "ext", groups: [], devices }, "UTC", () => ({ code: "sync", serviceText: "", changeId: "c" }))).toEqual([]);
  });

  it("writes Safe Search to the gateway's content policy, and refuses it without basic filtering", async () => {
    const SITE = "11111111-1111-4111-8111-111111111111";
    const client = new MockUnifiClient(createMockUnifiState({ sites: [{ id: SITE, internalReference: "default", name: "Test" }], contentCategories: ["FAMILY", "ADVERTISEMENT"], signatureType: "ET" }));
    const plugin = new UnifiFilterPlugin({ client, siteId: SITE, timezone: "UTC", ownership: memoryOwnership(), hosts: [] });
    await plugin.catalog();
    const group = { id: "kid", devices: [{ id: "m", mac: "02:00:00:00:00:01" }], networkIds: [] };
    const ok = plugin.plan([entry(group, { picks: ["FAMILY", "safe_search.search", "safe_search.youtube"] })]);
    expect(ok.policies[0]!.body).toMatchObject({ categories: ["FAMILY"], safe_search: ["BING", "GOOGLE", "YOUTUBE"] });
    const alone = plugin.plan([entry(group, { picks: ["safe_search.search"] })]);
    expect([alone.policies, alone.refused.map((refusal) => [refusal.code, refusal.pick])]).toEqual([[], [["requires", "safe_search.search"]]]);
  });
});

describe("the handover from Lock DNS", () => {
  const rule = (id: string, patch: Partial<{ scope: "group" | "network"; groupIds: string[]; networkIds: string[]; picks: string[]; enabled: boolean }> = {}) => ({
    id,
    scope: "group" as const,
    groupIds: [] as string[],
    networkIds: [] as string[],
    picks: [] as string[],
    enabled: true,
    ...patch,
  });

  it("covers every group while protections names none, and leaves every other rule as it is", () => {
    const [own, everyone, some] = withProtectionsGroups([rule("r1"), rule(PROTECTIONS_RULE_ID), rule("x")], ["a", "b"]);
    expect([own!.groupIds, everyone!.groupIds, some!.groupIds]).toEqual([[], ["a", "b"], []]);
    expect(withProtectionsGroups([rule(PROTECTIONS_RULE_ID, { groupIds: ["a"] })], ["a", "b"])[0]!.groupIds).toEqual(["a"]);
    expect(withProtectionsGroups([rule(PROTECTIONS_RULE_ID, { scope: "network" })], ["a"])[0]!.groupIds).toEqual([]);
  });

  it("leaves open the DNS of every group either rule covers while it blocks workarounds", () => {
    const devices = [
      { groupId: "a", networkId: "n1" },
      { groupId: "b", networkId: "n2" },
      { groupId: null, networkId: "n1" },
    ];
    const covered = workaroundsCoverage([rule("dns", { groupIds: ["a"] }), rule(PROTECTIONS_RULE_ID, { scope: "network", networkIds: ["n2"], picks: ["workarounds"] })], devices);
    expect([[...covered.groupIds].sort(), covered.covers]).toEqual([["a", "b"], true]);
    expect(workaroundsCoverage([rule("dns", { enabled: false, groupIds: ["a"] }), rule(PROTECTIONS_RULE_ID, { groupIds: ["a"] })], devices)).toEqual({ groupIds: new Set(), covers: false });
    expect(workaroundsCoverage([rule(PROTECTIONS_RULE_ID, { scope: "network", picks: ["workarounds"] })], devices).covers).toBe(false);
  });

  it("drops Lock DNS's policies only once every Block workarounds policy is on the gateway", () => {
    const recorded = new Map<string, { unifiPolicyId: string | null; lastError: string | null }>([
      ["k1", { unifiPolicyId: "p1", lastError: null }],
      ["k2", { unifiPolicyId: "p2", lastError: null }],
    ]);
    const on = { enabled: true, picks: ["workarounds"] };
    const base = { lockDns: { enabled: true }, protections: on, planned: ["k1", "k2"], recorded, onGateway: new Set(["p1", "p2"]) };
    // Each step of the handover.
    expect(lockDnsHandedOver({ ...base, lockDns: undefined })).toBe(false);
    expect(lockDnsHandedOver({ ...base, protections: undefined })).toBe(false);
    expect(lockDnsHandedOver({ ...base, recorded: new Map() })).toBe(false);
    expect(lockDnsHandedOver({ ...base, recorded: new Map([...recorded, ["k2", { unifiPolicyId: null, lastError: null }]]) })).toBe(false);
    expect(lockDnsHandedOver({ ...base, recorded: new Map([...recorded, ["k2", { unifiPolicyId: "p2", lastError: "boom" }]]) })).toBe(false);
    expect(lockDnsHandedOver({ ...base, onGateway: new Set(["p1"]) })).toBe(false);
    expect(lockDnsHandedOver(base)).toBe(true);
    // Nothing of Lock DNS's to keep: it was off, or the parent took Block workarounds out.
    expect(lockDnsHandedOver({ ...base, lockDns: { enabled: false }, recorded: new Map() })).toBe(true);
    expect(lockDnsHandedOver({ ...base, protections: { enabled: true, picks: [] }, recorded: new Map() })).toBe(true);
  });
});
