/**
 * Filter rules (v2), client-safe and pure: a filter rule holds picks from the active content
 * filter plugin's catalog and websites to always deny or allow. This module groups the catalog into
 * the editor's sections, resolves `requires`, warns about overlaps, words the focused-rule nudge, and
 * reads what a rule of any kind blocks (`ruleParts`), so code that once asked for a category, app or
 * website rule asks the same of a filter rule.
 */

import { CURATED_CATEGORY_SLOTS, type CuratedSlot } from "./rules";

/** A catalog item as the API sends it: the plugin's `CatalogItem` (src/server/filters/plugin.ts). */
export type FilterCatalogItem = {
  key: string;
  area: FilterArea;
  name: string;
  sensitive?: boolean;
  overlaps?: readonly string[];
  requires?: { anyOf: readonly string[]; default: string; why: string };
};

export type FilterArea = "parental" | "privacy" | "security" | "more" | "websites";

/** The catalog keys of the two website lists. */
export const SITES_DENY = "sites.deny";
export const SITES_ALLOW = "sites.allow";

/** The editor's sections, in order, with the words the canvas gives them. */
export const FILTER_SECTIONS: readonly { area: FilterArea; title: string; detail: string }[] = [
  { area: "parental", title: "Parental controls", detail: "What your kids can reach. Everything you don’t pick stays on." },
  { area: "privacy", title: "Privacy", detail: "What follows your family around the internet." },
  { area: "security", title: "Security", detail: "Websites that try to harm your devices or steal from you." },
  { area: "more", title: "Apps and more categories", detail: "Single apps, and everything else your filter can block." },
  { area: "websites", title: "Websites", detail: "Named websites to always deny or always allow." },
];

/** The rule fields that say what it blocks, of any kind. */
export type RuleWhat = {
  kind: string;
  targetIds?: readonly number[];
  domains?: readonly string[];
  picks?: readonly string[];
  sitesDeny?: readonly string[];
  sitesAllow?: readonly string[];
};

/** What a rule blocks, split the way the gateway holds it. */
export type RuleParts = {
  /** DPI app categories, curated slots included. */
  categoryIds: number[];
  appIds: number[];
  /** Websites to always block. */
  domains: string[];
  /** Content-filter catalog keys (everything not an app, an app category or a slot). */
  content: string[];
  /** Websites to always allow, inside this rule only. */
  allow: string[];
};

const SLOT_PICK = /^slot:(.+)$/;
const DPI_PICK = /^dpi:(\d+)$/;
const APP_PICK = /^app:(\d+)$/;

/** The pick a DPI app category id is, as the upgrade wrote it: a curated slot's, else `dpi:<id>`. */
export function categoryPick(id: number): string {
  const slot = CURATED_CATEGORY_SLOTS.find((item) => item.categoryId === id);
  return slot ? `slot:${slot.slot}` : `dpi:${id}`;
}

export function appPick(id: number): string {
  return `app:${id}`;
}

/** The DPI category a pick stands for, or null when it is no app category. */
export function pickCategoryId(pick: string): number | null {
  const slot = SLOT_PICK.exec(pick)?.[1];
  if (slot) return CURATED_CATEGORY_SLOTS.find((item) => item.slot === (slot as CuratedSlot))?.categoryId ?? null;
  const dpi = DPI_PICK.exec(pick)?.[1];
  return dpi === undefined ? null : Number(dpi);
}

export function pickAppId(pick: string): number | null {
  const app = APP_PICK.exec(pick)?.[1];
  return app === undefined ? null : Number(app);
}

/** What a rule of any kind blocks. Internet rules, Lock DNS and Block countries block none of these. */
export function ruleParts(rule: RuleWhat): RuleParts {
  const parts: RuleParts = { categoryIds: [], appIds: [], domains: [], content: [], allow: [] };
  if (rule.kind === "category") parts.categoryIds = [...(rule.targetIds ?? [])];
  else if (rule.kind === "app") parts.appIds = [...(rule.targetIds ?? [])];
  else if (rule.kind === "domain") parts.domains = [...(rule.domains ?? [])];
  else if (rule.kind === "filter") {
    for (const pick of rule.picks ?? []) {
      const category = pickCategoryId(pick);
      const app = pickAppId(pick);
      if (category !== null) parts.categoryIds.push(category);
      else if (app !== null) parts.appIds.push(app);
      else parts.content.push(pick);
    }
    parts.domains = [...(rule.sitesDeny ?? [])];
    parts.allow = [...(rule.sitesAllow ?? [])];
  }
  parts.categoryIds = [...new Set(parts.categoryIds)].sort((a, b) => a - b);
  parts.appIds = [...new Set(parts.appIds)].sort((a, b) => a - b);
  return parts;
}

/** A rule's version: 2 for a filter rule, 1 for every other kind (internet, and the category, app and website rules). */
export function ruleVersion(kind: string): 1 | 2 {
  return kind === "filter" ? 2 : 1;
}

/** The catalog keys a rule asks for: its picks, plus a website list's key when it has websites. */
export function ruleItems(rule: { picks: readonly string[]; sitesDeny: readonly string[]; sitesAllow: readonly string[] }): string[] {
  return [...rule.picks, ...(rule.sitesDeny.length ? [SITES_DENY] : []), ...(rule.sitesAllow.length ? [SITES_ALLOW] : [])];
}

/** The catalog's items in the editor's sections, in catalog order; the website lists are the Websites section. */
export function catalogSections(catalog: readonly FilterCatalogItem[]): { area: FilterArea; title: string; detail: string; items: FilterCatalogItem[] }[] {
  return FILTER_SECTIONS.map((section) => ({ ...section, items: catalog.filter((item) => item.area === section.area) })).filter((section) => section.items.length > 0);
}

/** A pick's `requires` left unmet: which pick needs it, and what turns it on. */
export type UnmetRequirement = { for: string; forName: string; default: string; defaultName: string; why: string };

/** Each pick (or website list) whose `requires` none of the rule's picks meets, once per default. */
export function unmetRequirements(
  rule: { picks: readonly string[]; sitesDeny: readonly string[]; sitesAllow: readonly string[] },
  catalog: readonly FilterCatalogItem[],
): UnmetRequirement[] {
  const byKey = new Map(catalog.map((item) => [item.key, item]));
  const unmet: UnmetRequirement[] = [];
  for (const key of ruleItems(rule)) {
    const item = byKey.get(key);
    const requires = item?.requires;
    if (!item || !requires || requires.anyOf.some((option) => rule.picks.includes(option))) continue;
    if (unmet.some((entry) => entry.default === requires.default)) continue;
    unmet.push({ for: key, forName: item.area === "websites" ? "Websites" : item.name, default: requires.default, defaultName: byKey.get(requires.default)?.name ?? requires.default, why: requires.why });
  }
  return unmet;
}

/** The picks with every unmet requirement's default turned on, and which ones that added. */
export function meetRequirements(
  rule: { picks: readonly string[]; sitesDeny: readonly string[]; sitesAllow: readonly string[] },
  catalog: readonly FilterCatalogItem[],
): { picks: string[]; added: string[] } {
  const added = unmetRequirements(rule, catalog).map((entry) => entry.default);
  return { picks: [...rule.picks, ...added.filter((key) => !rule.picks.includes(key))], added };
}

/** The named problem a saved rule shows while a requirement is unmet: "Websites aren’t being blocked". */
export function requirementProblem(unmet: UnmetRequirement): { title: string; text: string; action: string } {
  const what = unmet.for === SITES_ALLOW ? "Allowed websites aren’t being opened" : unmet.for === SITES_DENY ? "Websites aren’t being blocked" : `${unmet.forName} isn’t being blocked`;
  return { title: what, text: `${unmet.why} Nothing was changed without you.`, action: "Turn it on" };
}

/** Pairs of picked items that share sites, once each, in catalog order. */
export function overlapWarnings(picks: readonly string[], catalog: readonly FilterCatalogItem[]): { a: string; b: string; text: string }[] {
  const picked = catalog.filter((item) => picks.includes(item.key));
  const warnings: { a: string; b: string; text: string }[] = [];
  for (const item of picked) {
    for (const other of picked) {
      if (warnings.some((warning) => warning.a === other.key && warning.b === item.key)) continue;
      if (other.key === item.key || !(item.overlaps ?? []).includes(other.key)) continue;
      warnings.push({ a: item.key, b: other.key, text: `${item.name} and ${other.name} share some websites. Lifting one for a while may not fully open it.` });
    }
  }
  return warnings;
}

/** How many picks make a rule broad enough to nudge toward smaller ones. */
export const FOCUSED_RULE_PICKS = 6;

/** The nudge toward focused rules, once a rule holds many picks; null while it is small. */
export function focusedRuleNudge(rule: { picks: readonly string[]; sitesDeny: readonly string[]; sitesAllow: readonly string[] }): string | null {
  if (rule.picks.length < FOCUSED_RULE_PICKS) return null;
  return "Smaller rules are easier to pause and to lift for one child. Try one rule per purpose, like streaming on the TV.";
}

/** The note a schedule shows when the plugin can't hold windows and FamilyFi switches the rule at each edge. */
export const SCHEDULE_ONLINE_NOTE = "Your filter can’t run schedules itself, so FamilyFi turns this rule on and off at each start and end. It needs FamilyFi to be running and online at those times.";

/** What the editor needs of a plugin to say whether it treats each group separately (`Capabilities`). */
export type GroupSeparation = { identity: "device" | "network" | "profile" | "household"; scope: { group: boolean } };

/** Whether the filter tells one group's devices from another's, so a lift for one child leaves the others. */
export function separatesGroups(plugin: GroupSeparation): boolean {
  return plugin.scope.group && plugin.identity === "device";
}

/**
 * The warning a rule shows before saving when its filter can't treat a group separately: who else
 * shares the filter with each group the rule covers. Null when the filter tells groups apart.
 */
export function sharedProfileWarning(plugin: GroupSeparation, covered: readonly { id: string; name: string }[], all: readonly { id: string; name: string }[]): string | null {
  if (separatesGroups(plugin) || covered.length === 0) return null;
  const others = all.filter((group) => !covered.some((item) => item.id === group.id)).map((group) => group.name);
  const who = covered.map((group) => group.name).join(", ");
  return others.length
    ? `Your filter can’t treat ${who} separately. ${others.join(", ")} share the same settings, so this rule applies to them too.`
    : `Your filter can’t treat ${who} separately, so time off can’t be given to one child alone.`;
}

/** A website a filter rule blocks, as one item a parent lifts or a child asks for. */
export function siteItem(domain: string): string {
  return `site:${domain}`;
}

/** The items of a filter rule a parent may lift one at a time: each pick, and each website it blocks. */
export function liftableItems(rule: { picks: readonly string[]; sitesDeny: readonly string[] }): string[] {
  return [...rule.picks, ...rule.sitesDeny.map(siteItem)];
}

/**
 * Whether a child may ask for an item until a parent says otherwise: never adult content or a
 * Security item. An item the catalog doesn't name (an app, a website) may be asked for.
 */
export function askableByDefault(itemKey: string, catalog: readonly FilterCatalogItem[] | null): boolean {
  if (catalog === null) return false;
  const item = catalog.find((entry) => entry.key === itemKey);
  return !item || (!item.sensitive && item.area !== "security");
}

/** The neutral name a child sees for an item they can't ask for. */
export function neutralItemName(item: Pick<FilterCatalogItem, "sensitive" | "area"> | undefined): string {
  if (item?.sensitive) return "Adult content";
  if (item?.area === "security") return "Safety";
  return "Always on";
}

/** The catalog key of Block workarounds: other DNS servers and encrypted DNS, which Lock DNS blocked. Household protections only. */
export const WORKAROUNDS_PICK = "workarounds";
/** Safe Search on Google and Bing, and YouTube's Restricted Mode, as catalog keys (`safe_search.*`). */
export const SAFE_SEARCH_PICK = "safe_search.search";
export const YOUTUBE_RESTRICTED_PICK = "safe_search.youtube";

/**
 * What Household protections offers, in the order its page lists them, with FamilyFi's words for
 * each; only those the active filter's catalog holds are shown. Block workarounds is enforced by
 * FamilyFi's own firewall policies, so every gateway offers it.
 */
export const PROTECTION_PICKS: readonly { key: string; name: string; detail: string }[] = [
  { key: SAFE_SEARCH_PICK, name: "Safe Search", detail: "Hides explicit results on Google and Bing." },
  { key: YOUTUBE_RESTRICTED_PICK, name: "YouTube Restricted Mode", detail: "Hides videos marked for adults." },
  { key: "ADVERTISEMENT", name: "Block ads", detail: "Ads on websites and in apps." },
  { key: "MALWARE", name: "Malware", detail: "Websites that install harmful software." },
  { key: "PHISHING", name: "Phishing", detail: "Fake websites that ask for passwords or card numbers." },
  { key: "BOTNETS", name: "Hijacked devices", detail: "Servers that control infected devices." },
  { key: WORKAROUNDS_PICK, name: "Block workarounds", detail: "Other DNS servers and encrypted DNS, so rules can’t be got around." },
];

/** A protection pick's name, or the catalog's, or its key. */
export function protectionName(key: string, catalog: readonly Pick<FilterCatalogItem, "key" | "name">[] = []): string {
  return PROTECTION_PICKS.find((item) => item.key === key)?.name ?? catalog.find((item) => item.key === key)?.name ?? key;
}

/** Whether a pick belongs only to Household protections: an ordinary filter rule can't hold it. */
export function protectionOnlyPick(key: string): boolean {
  return key === WORKAROUNDS_PICK;
}

/** "Safe Search, Block ads and Malware": the picks by name, in the page's order. */
export function protectionsList(picks: readonly string[], catalog: readonly Pick<FilterCatalogItem, "key" | "name">[] = []): string {
  const order = (key: string) => {
    const index = PROTECTION_PICKS.findIndex((item) => item.key === key);
    return index < 0 ? PROTECTION_PICKS.length : index;
  };
  const names = [...picks].sort((a, b) => order(a) - order(b)).map((key) => protectionName(key, catalog));
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * What the rule editor says Household protections already covers, before a link to it, or null when
 * it covers none of the groups the rule does or holds nothing: "Safe Search and Block ads are already
 * on for everyone in". Picking them here too adds nothing for those groups.
 */
export function protectionsCoverNote(
  protections: { picks?: readonly string[]; scope: "group" | "network"; groupIds?: readonly string[] } | undefined,
  ruleGroupIds: readonly string[],
  catalog: readonly Pick<FilterCatalogItem, "key" | "name">[] = [],
): string | null {
  const picks = protections?.picks ?? [];
  if (!protections || picks.length === 0 || protections.scope !== "group") return null;
  const covered = protections.groupIds ?? [];
  const everyone = covered.length === 0;
  if (!everyone && !ruleGroupIds.some((id) => covered.includes(id))) return null;
  return `${protectionsList(picks, catalog)} ${picks.length === 1 ? "is" : "are"} already on for ${everyone ? "everyone" : "some of them"} in`;
}
