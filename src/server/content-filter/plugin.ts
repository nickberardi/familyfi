/**
 * The interface every content filtering plugin implements: UniFi, NextDNS, Pi-hole or any other
 * service with an API. Each plugin says what it offers, and FamilyFi hands it the whole set of
 * filters at once, so the plugin lays out its own objects however its service needs. Nothing
 * calls a plugin yet. Every plugin must pass `conformance-cases.ts`.
 */

/** Where an item appears in the rule editor. */
export type FilterSection = "parental" | "privacy" | "security" | "apps" | "more";

/** Something the plugin can block: a category or a single app. */
export type FilterItem = {
  id: string;
  name: string;
  description?: string;
  section: FilterSection;
  // A switch has its own row. A pick is chosen from a list: shown up front as a chip in the
  // parental, privacy and security sections, and found by search in apps and more.
  show: "switch" | "pick";
};

/** What a plugin supports. */
export type ContentFilterOffer = {
  name: string; // the service's name, e.g. "UniFi Network"
  blockDomains: boolean;
  allowDomains: boolean;
  items: FilterItem[]; // the plugin's own list; empty if it has none
  safeSearch: { engines: string[] } | null; // engine names for display; null if not offered
  youtubeRestricted: boolean;
  targets: { devices: boolean; networks: boolean }; // neither means the whole household
  schedules: boolean; // the service keeps a filter's windows itself
};

/** A time a filter is on, on the given days (0 is Sunday). */
export type FilterWindow = { id: string; days: number[]; start: string; end: string };

/** One filter FamilyFi wants the service to have. */
export type DesiredFilter = {
  key: string; // unique in the set; a rule may have more than one filter
  ruleId: string;
  name: string;
  enabled: boolean; // false while the rule is off or paused for everyone
  devices: string[]; // MAC addresses
  networkIds: string[];
  windows: FilterWindow[]; // empty means always
  blockItems: string[]; // FilterItem ids
  blockDomains: string[];
  allowDomains: string[];
  safeSearch: boolean;
  youtubeRestricted: boolean;
};

/** Why a filter can't be applied. `needs`: item ids, any one of which would fix the problem. */
export type FilterProblem = { field: string; message: string; needs?: string[] };

/** What happened to one filter in a sync. */
export type FilterOutcome = { key: string; ruleId: string; error: string | null };

/**
 * One object the plugin would create, change or remove. The plugin gives the parts and FamilyFi
 * writes the sentence a parent reads, so every plugin's entries are worded the same way.
 */
export type PlannedEntry = {
  ruleId: string | null;
  name: string; // the object's name in the service
  change: "new" | "changed" | "removed";
  kind: string; // what the service calls it, e.g. "Website filter" or "Profile"
  devices: string[]; // MAC addresses; empty with no networks means everyone
  networkIds: string[];
  blockItems: string[]; // FilterItem ids
  blockDomains: string[];
  allowDomains: string[];
  safeSearch: boolean;
  youtubeRestricted: boolean;
};

export interface ContentFilterPlugin {
  /** What the plugin supports. */
  offer(): Promise<ContentFilterOffer>;
  /** The plugin's own objections to one filter. Empty when it has none. */
  check(filter: DesiredFilter): FilterProblem[];
  /** What `sync` would create, change and remove for this set. Writes nothing. */
  plan(filters: DesiredFilter[]): Promise<PlannedEntry[]>;
  /**
   * Makes the service match the whole set. One outcome per filter, in the order given.
   *
   * - It writes nothing when the service already matches.
   * - It changes and removes only objects it made. `sync([])` removes all of them.
   * - A filter with problems (`checkAgainstOffer` or `check`) is not applied. Its outcome carries
   *   the first problem's message, and what the plugin made for it earlier stays as it was.
   * - A write that fails is reported in that filter's outcome. The other filters still apply.
   * - Blocks from several filters on one device add up. An allowed domain opens that domain
   *   against a blocked item. A domain a filter blocks by name stays blocked.
   * - `plan` lists exactly what `sync` would then do for filters without problems, and nothing
   *   when the service already matches.
   */
  sync(filters: DesiredFilter[]): Promise<FilterOutcome[]>;
}

/** The problems with a filter that come from asking for something the offer doesn't have. */
export function checkAgainstOffer(offer: ContentFilterOffer, filter: DesiredFilter): FilterProblem[] {
  const name = offer.name;
  const problems: FilterProblem[] = [];
  if (filter.blockDomains.length > 0 && !offer.blockDomains) {
    problems.push({ field: "blockDomains", message: `${name} can't block websites.` });
  }
  if (filter.allowDomains.length > 0 && !offer.allowDomains) {
    problems.push({ field: "allowDomains", message: `${name} can't allow websites.` });
  }
  const itemIds = new Set(offer.items.map((item) => item.id));
  for (const id of filter.blockItems) {
    if (!itemIds.has(id)) problems.push({ field: "blockItems", message: `${name} has nothing called ${id}.` });
  }
  if (filter.safeSearch && offer.safeSearch === null) {
    problems.push({ field: "safeSearch", message: `${name} has no Safe Search.` });
  }
  if (filter.youtubeRestricted && !offer.youtubeRestricted) {
    problems.push({ field: "youtubeRestricted", message: `${name} can't restrict YouTube.` });
  }
  if (filter.windows.length > 0 && !offer.schedules) {
    problems.push({ field: "windows", message: `${name} has no schedules.` });
  }
  if (filter.devices.length > 0 && !offer.targets.devices) {
    problems.push({ field: "devices", message: `${name} can't filter single devices.` });
  }
  if (filter.networkIds.length > 0 && !offer.targets.networks) {
    problems.push({ field: "networkIds", message: `${name} can't filter networks.` });
  }
  return problems;
}
