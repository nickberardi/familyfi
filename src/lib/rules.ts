/** Client-safe rule helpers + curated slots (mirrors server curated-categories). */

import { countriesSummary } from "./countries";
import { protectionsList, ruleParts } from "./filter-rules";
import type { IconName } from "./icons";
import { isWindowActive, nextWindowStart, windowDayBands, windowEndsAt, type InternetWindow } from "./rule-windows";
import type { Actor } from "./types";

/** `category`, `app` and `domain` are v1 rules, kept as they are; new rules block with a v2 `filter` rule. */
export type RuleKind = "internet" | "filter" | "category" | "app" | "domain";

const RULE_KINDS: readonly string[] = ["internet", "filter", "category", "app", "domain"];

/** Whether a rule's kind is one this build knows (`Rule.kind` reads any kind a newer server sends). */
export function isRuleKind(kind: string): kind is RuleKind {
  return RULE_KINDS.includes(kind);
}

/** A pause suspends a rule; an allowance overrides it. Either lifts it until `until`, or until ended when null. */
export type RulePause = { active: boolean; until: string | null; kind: "pause" | "allow"; by: Actor };

export type RuleWindow = { id?: string; name: string; days: number[]; start: string; end: string };

/**
 * The id of the household's built-in quarantine rule: it blocks unassigned devices, and its
 * switch is the household's quarantine setting. It cannot be edited or deleted, only switched,
 * paused, extended and resumed.
 */
export const QUARANTINE_RULE_ID = "quarantine";

/**
/**
 * The id of the household's built-in Lock DNS rule: it blocks the ways around the gateway's DNS
 * (other DNS servers, and known encrypted DNS services) for the groups or whole networks it covers, so
 * website rules hold; category and app rules match traffic and never depended on DNS. Only what it applies to can be edited; it is always on while switched on, and is
 * paused and allowed like any rule. It never blocks the internet, so a group's status, block and
 * unblock leave it out.
 */
export const LOCK_DNS_RULE_ID = "dns";

/**
 * The id of the household's built-in Household protections rule (`builtIn: protections`): a filter
 * rule of protection picks (Safe Search, ads, security, and Block workarounds, which took over Lock
 * DNS) set once for everyone, or for chosen groups. It covers everyone while it names no group, the
 * groups added later too. It is always on, can't be deleted, and a child can never ask for it to be
 * lifted. The Lock DNS rule (`LOCK_DNS_RULE_ID`) is kept only until protections has taken its
 * policies over (`src/server/protections.ts`).
 */
export const PROTECTIONS_RULE_ID = "protections";

/**
 * The id of the household's built-in Block countries rule: one of the recommended protections. It
 * blocks its groups' or networks' traffic to a list of countries, always. What it applies to and its
 * countries can be edited;
 * its name, kind and schedule cannot, and it cannot be deleted.
 */
export const COUNTRIES_RULE_ID = "countries";

/** A rule FamilyFi provides: which one, or null on the household's own. */
export type BuiltInRule = "quarantine" | "dns" | "countries" | "protections";

/** One item of a filter rule lifted for one group (`item` is a pick, or `site:<domain>`). */
export type RuleItemLift = { groupId: string; item: string; until: string | null; appliesAt: string; by: { accountId: string | null; name: string } | null };

export type Rule = {
  id: string;
  name: string;
  /** A kind a newer server adds reads as itself (`RuleKindRead`); code that acts on the kind treats it as no kind it knows. */
  kind: RuleKind | (string & {});
  /** 2 for a filter rule, 1 for every other kind (`ruleVersion`). Absent from servers before filter rules. */
  version?: 1 | 2;
  scope: "group" | "network";
  // Fields that apply to some rules only are left out of the others, never sent empty.
  /** The groups it covers; only when scope is group. */
  groupIds?: string[];
  /** The managed networks it covers; only when scope is network. */
  networkIds?: string[];
  /** DPI ids; only on category and app rules. */
  targetIds?: number[];
  /** Websites; only on website rules (Lock DNS lists the encrypted DNS services it blocks). */
  domains?: string[];
  /** A filter rule's picks from the active content filter's catalog; only on filter rules. */
  picks?: string[];
  /** A filter rule's websites to always block; only on filter rules. */
  sitesDeny?: string[];
  /** A filter rule's websites to always allow, inside this rule only; only on filter rules. */
  sitesAllow?: string[];
  /** A filter rule's items a child may ask for; only on filter rules. */
  askable?: string[];
  /**
   * A filter rule's items as a child's phone reads them (FamilyFi Me): the askable ones by key and
   * name, the others under a neutral name with no key. Only on filter rules, only to FamilyFi Me.
   */
  items?: { item?: string; name: string; askable: boolean }[];
  /** Children's asks for one item of a filter rule in the last day (`GroupAsk` by `askId`); only on filter rules. */
  itemAsks?: { askId: string; groupId: string; item: string }[];
  /** A filter rule's items lifted for one group, still in force; only on filter rules. */
  itemLifts?: RuleItemLift[];
  /** The Block countries rule's ISO 3166-1 alpha-2 codes; only on that rule. */
  countries?: string[];
  /** Lock DNS, or Household protections' Block workarounds, also turns off iCloud Private Relay (experimental); only on those rules. */
  blockPrivateRelay?: boolean;
  /** The DNS Lock DNS (or Block workarounds) left open at its last sync; only on those rules. */
  openDns?: LockDnsOpen[];
  enabled: boolean;
  /** A pause or allowance lifts the rule for every group it covers until `until`, or until ended. */
  pause: RulePause;
  /** The same lift for one group alone; only the active ones, and only when scope is group. */
  groupPauses?: { groupId: string; pause: RulePause }[];
  mode: "always" | "scheduled";
  /** Only when mode is scheduled. */
  windows?: (RuleWindow & { id: string })[];
  useGeneratedName: boolean;
  policyNames: string[];
  /** Set on a rule FamilyFi provides, which cannot be deleted or renamed; null on the household's own. A built-in a newer server adds reads as itself: built-in, read-only, with no editor of its own. */
  builtIn: BuiltInRule | (string & {}) | null;
  /** False when the household's setup can't enforce the rule (issue 618); absent from servers before declared limits. */
  enforceable?: boolean;
  /** Only when `enforceable` is false: why, each a code and a sentence. */
  unenforceableReasons?: { code: string; text: string }[];
};

/**
 * One DNS server Lock DNS leaves open: a resolver set in FamilyFi (the household's, or a group's
 * override) with the addresses its name looked up to, or a server a network hands out.
 */
export type LockDnsOpen = {
  source: "household" | "group" | "network";
  /** The group's or network's name; null for the household's resolver. */
  name: string | null;
  /** The resolver's host name; null for an address. */
  host: string | null;
  addresses: string[];
};

export const MAX_RULE_NAME = 60;
export const MAX_WINDOW_NAME = 30;
export const MAX_RULE_WINDOWS = 12;
export const MAX_RULE_DOMAINS = 100;

const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/**
 * "https://www.TikTok.com/foryou" → "www.tiktok.com". The gateway blocks a domain and its
 * subdomains. Null when what is left is not a hostname with a dot.
 */
export function normalizeDomain(raw: string): string | null {
  let value = raw.trim().toLowerCase();
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  value = value.replace(/[/?#].*$/, "").replace(/:\d+$/, "").replace(/\.$/, "");
  if (value.startsWith("*.")) value = value.slice(2);
  return HOSTNAME.test(value) ? value : null;
}

export type CuratedSlot = "video" | "social" | "gaming" | "vpn" | "messaging";

export type CuratedCategorySlot = {
  slot: CuratedSlot;
  label: string;
  categoryId: number;
  catalogName: string;
};

/**
 * Confirmed curated slots (Porn OUT). Mirrors
 * `src/server/unifi/curated-categories.ts` — including Messaging's id of 0, which
 * is a real DPI category, so never test a target id for truthiness.
 */
export const CURATED_CATEGORY_SLOTS: readonly CuratedCategorySlot[] = [
  { slot: "video", label: "Video", categoryId: 4, catalogName: "Media streaming services" },
  { slot: "social", label: "Social", categoryId: 24, catalogName: "Social networks" },
  { slot: "gaming", label: "Gaming", categoryId: 8, catalogName: "Online games" },
  { slot: "vpn", label: "VPN", categoryId: 11, catalogName: "Tunneling and proxy services" },
  { slot: "messaging", label: "Messaging", categoryId: 0, catalogName: "Instant messengers" },
] as const;

/**
 * The curated slot a Categories entry stands for, when a rule can block it: a built-in category whose
 * slug is a slot's. Only these have domains with a Block switch (`UpstreamDomain.block`).
 */
export function curatedSlotOfCategory(category: { slug: string; source: "seed" | "user" }): CuratedCategorySlot | undefined {
  return category.source === "seed" ? CURATED_CATEGORY_SLOTS.find((slot) => slot.slot === category.slug) : undefined;
}

/** Websites each curated slot blocks too, by slot; what `GET /upstream/categories` says, as the editor reads it. */
export type CategoryWebsites = Partial<Record<CuratedSlot, readonly string[]>>;

/** The curated slots whose lists give a category rule websites to block too, in slot order. */
export function ruleWebsiteSlots(rule: { kind: RuleKind; targetIds?: readonly number[]; picks?: readonly string[] }, websites: CategoryWebsites): CuratedCategorySlot[] {
  const ids = new Set(ruleParts(rule).categoryIds);
  return CURATED_CATEGORY_SLOTS.filter((slot) => ids.has(slot.categoryId) && (websites[slot.slot]?.length ?? 0) > 0);
}

/** The websites a category rule blocks too, because its gateway categories miss them. */
export function ruleCategoryWebsites(rule: { kind: RuleKind; targetIds?: readonly number[]; picks?: readonly string[] }, websites: CategoryWebsites): string[] {
  const domains = ruleWebsiteSlots(rule, websites).flatMap((slot) => websites[slot.slot] ?? []);
  return [...new Set(domains)].sort();
}

/** Each curated slot's Phosphor glyph, the same set the seeded upstream categories draw from. */
export const CURATED_SLOT_ICONS: Record<CuratedSlot, IconName> = {
  video: "play-circle",
  social: "users-three",
  gaming: "game-controller",
  vpn: "shield-check",
  messaging: "chat-circle",
};

/**
 * What a picked category or app is called in the rule editor: a category FamilyFi knows
 * by its familiar name ("Video"), otherwise the gateway catalog's name, otherwise its id.
 */
export function catalogLabel(kind: "category" | "app", id: number, names: ReadonlyMap<number, string>): string {
  const slot = kind === "category" ? CURATED_CATEGORY_SLOTS.find((item) => item.categoryId === id) : undefined;
  return slot?.label ?? names.get(id) ?? `${kind === "category" ? "Category" : "App"} ${id}`;
}

/** The rules that block something for the group. Lock DNS and Household protections, which protect rather than block, are not. */
export function groupScopedRules(rules: Rule[], groupId: string): Rule[] {
  return rules.filter((rule) => rule.scope === "group" && rule.builtIn !== "dns" && rule.builtIn !== "protections" && (rule.groupIds ?? []).includes(groupId));
}

/** The group's internet rules, oldest first. */
export function internetRulesForGroup(rules: Rule[], groupId: string): Rule[] {
  return groupScopedRules(rules, groupId).filter((rule) => rule.kind === "internet");
}

/** Find the category rule for a curated slot (prefer enabled). */
export function categoryRuleForSlot(rules: Rule[], groupId: string, categoryId: number): Rule | undefined {
  const matches = categoryRulesForSlot(rules, groupId, categoryId);
  return matches.find((rule) => rule.enabled) ?? matches[0];
}

/** Every one of the group's category rules that blocks `categoryId`, oldest first. */
export function categoryRulesForSlot(rules: Rule[], groupId: string, categoryId: number): Rule[] {
  return groupScopedRules(rules, groupId).filter((rule) => ruleParts(rule).categoryIds.includes(categoryId));
}

export function appRulesForGroup(rules: Rule[], groupId: string): Rule[] {
  return groupScopedRules(rules, groupId).filter((rule) => ruleParts(rule).appIds.length > 0);
}

/** Parent-facing label: curated slot name, else catalog name, else generic — never raw DPI ids. */
export function parentFacingRuleLabel(
  rule: Rule,
  catalogNames: Map<string, string>,
): string {
  const parts = ruleParts(rule);
  const slot = CURATED_CATEGORY_SLOTS.find((s) => parts.categoryIds.includes(s.categoryId));
  if (slot) return slot.label;
  const targets = [...parts.categoryIds.map((id) => `category:${id}`), ...parts.appIds.map((id) => `app:${id}`)];
  // One app is called by its name; a rule blocking several ("Kid apps") by its own name, as is
  // one whose app the catalog has not named yet, so a mark never reads a bare "App".
  if (targets.length === 1) {
    const single = catalogNames.get(targets[0]!);
    if (single) return single;
  }
  if (parts.appIds.length > 0 && rule.name.trim()) return rule.name;
  if (rule.kind === "filter") return rule.name;
  return parts.categoryIds.length ? "Category" : parts.appIds.length ? "App" : rule.name;
}

/** A mark's two letters: a name of several words by their initials ("Kid apps" → KA), one word by its first two (TikTok → TI). */
export function glyphForAppName(name: string): string {
  const words = name.split(/\s+/).map((word) => word.replace(/[^a-zA-Z0-9]/g, "")).filter(Boolean);
  if (words.length >= 2) return (words[0]![0]! + words[1]![0]!).toUpperCase();
  return (words.join("").slice(0, 2) || "AP").toUpperCase();
}

export type InternetRulePreset = { name: string; days: number[]; start: string; end: string; label: string };

/**
 * One-tap internet rules offered to a group with none. Only children and teens get them;
 * adults and things start from a custom schedule.
 */
export function internetRulePresets(group: { kind: "family" | "things"; familyRole: string | null }): InternetRulePreset[] {
  if (group.kind !== "family") return [];
  const bedtime = { name: "Bedtime", days: [0, 1, 2, 3, 4, 5, 6], start: "21:00", end: "07:00", label: "Bedtime 9 PM–7 AM" };
  if (group.familyRole === "child") {
    return [bedtime, { name: "Homework", days: [1, 2, 3, 4, 5], start: "15:00", end: "18:00", label: "Homework 3–6 PM" }];
  }
  if (group.familyRole === "teen") {
    return [bedtime, { name: "School nights", days: [0, 1, 2, 3, 4], start: "23:00", end: "06:00", label: "School nights 11 PM–6 AM" }];
  }
  return [];
}

function lifting(pause: Pick<RulePause, "active" | "until">, now: Date): boolean {
  return pause.active && (pause.until === null || now.getTime() < new Date(pause.until).getTime());
}

/** Whether the rule's pause or allowance is lifting it for every group at `now`. */
export function rulePaused(rule: Pick<Rule, "pause">, now: Date): boolean {
  return lifting(rule.pause, now);
}

/** Whether the rule is lifted for this group alone at `now`. */
export function ruleLiftedForGroup(rule: Pick<Rule, "groupPauses">, groupId: string, now: Date): boolean {
  return (rule.groupPauses ?? []).some((item) => item.groupId === groupId && lifting(item.pause, now));
}

/** The rule's pause or allowance for this group alone, while it lifts the rule; null otherwise. */
export function groupLift(rule: Pick<Rule, "groupPauses">, groupId: string, now: Date): RulePause | null {
  return (rule.groupPauses ?? []).find((item) => item.groupId === groupId && lifting(item.pause, now))?.pause ?? null;
}

/**
 * Until when the rule's windows active now last: the latest end, or null when one never ends.
 * Undefined when none is active, so the rule is not blocking now.
 */
export function activeWindowsEnd(windows: InternetWindow[], now: Date, timezone: string): Date | null | undefined {
  const active = windows.filter((window) => isWindowActive(window, now, timezone));
  if (active.length === 0) return undefined;
  const ends = active.map((window) => windowEndsAt(window, now, timezone));
  if (ends.some((end) => end === null)) return null;
  return ends.reduce<Date | null>((latest, end) => (!latest || end!.getTime() > latest.getTime() ? end : latest), null);
}

/**
 * How long before a window starts a person can already ask for more time on it, unless the household
 * chose otherwise (`askAheadMinutes`, 0 for off): the heads-up's lead (familyfi issue 457), so the
 * countdown's Ask for more time works before the block is on.
 */
export const ASK_AHEAD_MINUTES = 5;

/**
 * The windows a person can ask for time off now: those active now (`from` is now), or else the one
 * starting within `ahead` minutes (`from` is its start), with when they end (null: never).
 * Undefined when neither, so there is nothing to ask about. A yes's time counts from `from`, so time
 * asked before the start pushes the start back.
 */
export function askableWindows(
  windows: InternetWindow[],
  now: Date,
  timezone: string,
  ahead: number = ASK_AHEAD_MINUTES,
): { from: Date; end: Date | null } | undefined {
  const active = activeWindowsEnd(windows, now, timezone);
  if (active !== undefined) return { from: now, end: active };
  const soon = windows
    .map((window) => ({ window, start: nextWindowStart(window, now, timezone) }))
    .filter((item): item is { window: InternetWindow; start: Date } => item.start !== null && item.start.getTime() - now.getTime() <= ahead * 60_000)
    .sort((a, b) => a.start.getTime() - b.start.getTime())[0];
  if (!soon) return undefined;
  return { from: soon.start, end: windowEndsAt(soon.window, soon.start, timezone) };
}

/**
 * The windows of the group's enabled, unpaused internet rules, with the rule each came from. An
 * always-on rule is one window with no end.
 */
export function internetWindowsForGroup(rules: Rule[], groupId: string, now: Date): InternetWindow[] {
  return internetRulesForGroup(rules, groupId)
    .filter((rule) => rule.enabled && !rulePaused(rule, now) && !ruleLiftedForGroup(rule, groupId, now))
    .flatMap(ruleInternetWindows);
}

/** One rule's windows, each with the rule it came from. An always-on rule is one window with no end. */
export function ruleInternetWindows(rule: Pick<Rule, "name" | "mode" | "windows">): InternetWindow[] {
  return rule.mode === "always" ? [alwaysWindow(rule.name)] : (rule.windows ?? []).map((window) => ({ ...window, ruleName: rule.name }));
}

/** An always-on internet rule as a window: all day, every day, never ending. */
export function alwaysWindow(ruleName: string): InternetWindow {
  return { name: "", days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "00:00", always: true, ruleName };
}

/** What a rule blocks, in the words its card uses. */
export function ruleBlocksLabel(
  rule: Pick<Rule, "kind" | "targetIds" | "domains"> & Partial<Pick<Rule, "builtIn" | "countries" | "picks" | "sitesDeny" | "sitesAllow">>,
  catalogNames: Map<string, string>,
): string {
  if (rule.builtIn === "quarantine") return "All internet · every unassigned device";
  if (rule.builtIn === "dns") return "Other DNS servers · everything else stays on";
  if (rule.builtIn === "countries") return `${countriesSummary(rule.countries ?? [])} · everything else stays on`;
  if (rule.builtIn === "protections") return (rule.picks ?? []).length ? protectionsList(rule.picks ?? []) : "Nothing picked yet";
  if (rule.kind === "internet") return "All internet · every device";
  const parts = ruleParts(rule);
  const websites = (list: string[]) => `${list.length} ${list.length === 1 ? "website" : "websites"} · ${list.slice(0, 2).join(", ")}${list.length > 2 ? "…" : ""}`;
  if (rule.kind === "domain") return websites(parts.domains);
  const names = [
    ...parts.categoryIds.map((id) => CURATED_CATEGORY_SLOTS.find((item) => item.categoryId === id)?.label ?? catalogNames.get(`category:${id}`) ?? "Category"),
    ...parts.appIds.map((id) => catalogNames.get(`app:${id}`) ?? "App"),
    ...parts.content.map((key) => catalogNames.get(key) ?? key),
  ];
  if (names.length === 0 && parts.domains.length) return websites(parts.domains);
  const sites = names.length && parts.domains.length ? `, ${parts.domains.length} ${parts.domains.length === 1 ? "website" : "websites"}` : "";
  return `${names.join(", ")}${sites} only · everything else stays on`;
}

/** A rule's bands on a day that is `weekday`, in minutes after midnight. */
export function ruleDayBands(rule: Pick<Rule, "mode" | "windows">, weekday: number): { from: number; to: number; window: RuleWindow }[] {
  if (rule.mode === "always") return [{ from: 0, to: 1440, window: { name: "Always", days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "00:00" } }];
  return (rule.windows ?? []).flatMap((window) => windowDayBands(window, weekday).map((band) => ({ from: band.from, to: band.to, window })));
}

/** A window's shape on a 24-hour bar, whatever the day: one band, or two across midnight. */
export function windowSegments(window: Pick<RuleWindow, "start" | "end">): { from: number; to: number }[] {
  const [sh, sm] = window.start.split(":").map(Number);
  const [eh, em] = window.end.split(":").map(Number);
  const from = (sh ?? 0) * 60 + (sm ?? 0);
  const to = (eh ?? 0) * 60 + (em ?? 0);
  if (from === to) return [];
  return from < to ? [{ from, to }] : [{ from, to: 1440 }, { from: 0, to }];
}
