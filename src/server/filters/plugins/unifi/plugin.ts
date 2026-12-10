/**
 * The UniFi content filter plugin: FamilyFi's enforcement on a UniFi gateway, behind the plugin
 * interface. It holds two kinds of object, one per rule per group:
 *
 * - firewall policies, for what FamilyFi's rules enforce today (internet, apps, app categories,
 *   websites, the category gap-fill, Block countries and Lock DNS), planned by `planRulePolicies`
 *   and written as `rulePolicyWrite` builds them. Such an entry carries its rule (`firewall`);
 * - content-filter policies, for an entry of catalog picks (the gateway's content categories,
 *   always-deny and always-allow websites).
 *
 * Ownership is never kept in memory: every create is recorded before it is sent, with its whole
 * payload, through an `UnifiOwnership` store (`RulePolicy` and `PolicyOperation` in FamilyFi), so
 * `deregister` also removes an object a create made whose answer was lost and never adopted.
 */

import { Prisma, PolicyObjectKind, PolicyOperationIntent } from "@prisma/client";
import { AssignmentState } from "@prisma/client";
import { ruleParts, SAFE_SEARCH_PICK, WORKAROUNDS_PICK, YOUTUBE_RESTRICTED_PICK } from "@/lib/filter-rules";
import { CURATED_CATEGORY_SLOTS } from "@/lib/rules";
import { prisma } from "../../../db";
import type { UnifiClient } from "../../../unifi/client";
import { contentFilteringProvider, declarationOf } from "../../adapters";
import type { PluginV2 } from "../../../plugins/interface";
import { UnifiHttpError } from "../../../unifi/errors";
import { mapClientsToZones } from "../../../unifi/mapping";
import { loadNetworkDetails, networkDnsReach } from "../../../unifi/networks";
import { carriesWrite } from "../../../plugins/lost-creates";
import { operationRecords, rulePolicyRecords } from "../../../plugins/unifi/records";
import { ruleOnForGroup } from "../../../entries/state";
import { toPolicyUpdate } from "../../../unifi/payloads";
import { networkInScope } from "../../../unifi/scope";
import { NETWORK_GROUP_KEY, plannedRuleKey, planRulePolicies, rulePolicyWrite, type PlannedRulePolicy, type PlanRule } from "../../../unifi/plan-rules";
import type { ContentFilterDay, ContentFilterSchedule, ContentPolicy, ContentPolicyWrite, FirewallPolicy, FirewallPolicyWrite, NetworkDetails } from "../../../unifi/types";
import type {
  Capabilities,
  CatalogItem,
  FilterEntry,
  FilterObject,
  GroupRef,
  ManageLink,
  ManagePlace,
  PlannedPolicy,
  Reason,
  Refusal,
  RuleFilterPlugin,
  ServiceStatus,
} from "../../plugin";

export const UNIFI_PLUGIN_ID = "familyfi.unifi";
export const UNIFI_CYBERSECURE_PLUGIN_ID = "familyfi.unifi-cybersecure";
export const FIREWALL_KIND = "unifi.firewall_policy";
export const CONTENT_KIND = "unifi.content_policy";

/** The most sites the gateway holds in one list FamilyFi writes; a bigger rule is refused by name, never cut. */
export const UNIFI_MAX_SITES = 100;

const SITES_REQUIRE = {
  anyOf: ["FAMILY", "ADVERTISEMENT"],
  default: "FAMILY",
  why: "On this gateway, websites and Safe Search need basic filtering or ad blocking turned on in the same rule.",
} as const;

const SAFE_SEARCH_REQUIRE = {
  anyOf: ["FAMILY", "ADVERTISEMENT"],
  default: "FAMILY",
  why: "On this gateway, Safe Search needs basic filtering or ad blocking turned on in the same rule.",
} as const;

/** What each Safe Search pick turns on in a content policy's `safe_search`. */
const SAFE_SEARCH_ENGINES: Record<string, ContentPolicyWrite["safe_search"]> = {
  [SAFE_SEARCH_PICK]: ["GOOGLE", "BING"],
  [YOUTUBE_RESTRICTED_PICK]: ["YOUTUBE"],
};

/** The content categories a gateway without CyberSecure offers: basic filtering and ads. */
export const UNIFI_BASIC_CATEGORIES: ReadonlySet<string> = new Set(["FAMILY", "ADVERTISEMENT"]);

/**
 * Which of the gateway's content categories a UniFi content filter offers (issue 620): the two
 * first-party plugins share the one UniFi connection and differ only in this, held by composition.
 */
export type UnifiOffer = { id: string; offers(category: string): boolean };

/** UniFi: the categories every gateway has, without a subscription. */
export const UNIFI_BASIC_OFFER: UnifiOffer = { id: UNIFI_PLUGIN_ID, offers: (category) => UNIFI_BASIC_CATEGORIES.has(category) };

/** UniFi CyberSecure: basic plus every category CyberSecure adds, which is every one the gateway lists. */
export const UNIFI_CYBERSECURE_OFFER: UnifiOffer = { id: UNIFI_CYBERSECURE_PLUGIN_ID, offers: () => true };

/** The offer of a UniFi content filtering provider, by its id; null for any other provider. */
export function unifiOfferOf(providerId: string | null | undefined): UnifiOffer | null {
  return [UNIFI_BASIC_OFFER, UNIFI_CYBERSECURE_OFFER].find((offer) => offer.id === providerId) ?? null;
}

/**
 * The nine groups the UniFi console puts its content categories in, with the area FamilyFi shows
 * each under. A key in none of them is in "Other".
 */
export const UNIFI_CATEGORY_GROUPS: readonly { name: string; area: CatalogItem["area"]; keys: readonly string[] }[] = [
  { name: "Security and threat protection", area: "security", keys: ["BOTNETS", "COUNTERFEIT_BRANDS", "HACKING", "SPYWARE", "MALWARE", "ANONYMIZERS", "DECEPTIVE_ADS", "PHISHING", "DNS_TUNNELING", "QUESTIONABLE_ACTIVITIES", "DGA_DOMAINS", "SPAM"] },
  { name: "New or risky domains", area: "security", keys: ["NEWLY_REGISTERED_DOMAINS", "NEWLY_DISCOVERED_DOMAINS", "UNREACHABLE_DOMAINS", "EMPTY_DOMAINS", "PARKED_DOMAINS"] },
  { name: "Networking infrastructure", area: "more", keys: ["APIS", "PORTALS", "IT_SERVICES", "LOGIN_SCREENS", "PRIVATE_IP_ADDRESSES", "REDIRECTORS", "SEARCH_ENGINES"] },
  {
    name: "Adult and sensitive content",
    area: "parental",
    keys: ["FAMILY", "ADULT", "PROFANITY", "VIOLENCE", "UNRELIABLE_INFORMATION", "ALCOHOL", "SEXUALITY", "CHILD_ABUSE", "GAMBLING", "LINGERIE_AND_BIKINI", "SEX_EDUCATION", "DRUGS", "NUDITY", "TOBACCO", "HATE_SPEECH_AND_EXTREMISM", "PORNOGRAPHY", "WEAPONS", "CIPA", "SWIMSUITS"],
  },
  {
    name: "Social media and communications",
    area: "more",
    keys: ["CHAT", "DIGITAL_POSTCARDS", "INSTANT_MESSENGERS", "PROFESSIONAL_NETWORKING", "MESSAGING", "TRANSLATORS", "SOCIAL_NETWORKS", "WEBMAIL", "PEER_TO_PEER", "AUDIO_STREAMING", "FILE_SHARING", "INTERNET_CALLING_AND_VOIP", "MEDIA_AND_FILE_HOSTING", "PHOTO_SHARING", "RADIO", "VIDEO_STREAMING"],
  },
  { name: "Business and professional", area: "more", keys: ["BUSINESS", "NEWS_AND_MEDIA", "ECONOMY_AND_FINANCE", "MAGAZINES", "REAL_ESTATE", "TECHNOLOGY", "GOVERNMENT", "JOB_SEARCH_AND_CAREERS"] },
  { name: "Privacy", area: "privacy", keys: ["ADVERTISEMENT"] },
  { name: "AI and crypto", area: "more", keys: ["ARTIFICIAL_INTELLIGENCE", "CRYPTOMINING", "CRYPTOCURRENCY"] },
  { name: "Other", area: "more", keys: ["DIGITAL_SAFETY", "MISCELLANEOUS"] },
];

/** FamilyFi's names for the keys a parent sees by a neutral name or one clearer than the gateway's key. */
const NAMES: Record<string, string> = { FAMILY: "Adult content", ADVERTISEMENT: "Ads", MALWARE: "Malware", GAMBLING: "Gambling", PHISHING: "Phishing", BOTNETS: "Hijacked devices" };
const SENSITIVE = new Set(["FAMILY", "ADULT", "PORNOGRAPHY", "NUDITY", "SEXUALITY", "CHILD_ABUSE", "LINGERIE_AND_BIKINI", "SWIMSUITS"]);

/** "SOCIAL_NETWORKS" as "Social networks". */
export function categoryName(key: string): string {
  if (NAMES[key]) return NAMES[key];
  const words = key.toLowerCase().split("_").join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function categoryArea(key: string): CatalogItem["area"] {
  return UNIFI_CATEGORY_GROUPS.find((group) => group.keys.includes(key))?.area ?? "more";
}

const DAYS: ContentFilterDay[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim().toLowerCase()))].sort();
}

function toSchedule(entry: FilterEntry): ContentFilterSchedule {
  if (entry.schedule.kind === "always") return { mode: "ALWAYS" };
  const days = [...new Set(entry.schedule.days)].sort((a, b) => a - b);
  const times = { time_range_start: entry.schedule.start, time_range_end: entry.schedule.end };
  if (days.length === 7) return { mode: "EVERY_DAY", ...times };
  return { mode: "EVERY_WEEK", repeat_on_days: days.map((day) => DAYS[day]!), time_all_day: false, ...times };
}

function contentObject(policy: ContentPolicy): FilterObject {
  const { _id, ...body } = policy;
  return { id: _id, kind: CONTENT_KIND, name: policy.name, body };
}

function firewallObject(policy: FirewallPolicy): FilterObject {
  const { id, ...body } = policy;
  return { id, kind: FIREWALL_KIND, name: policy.name, body };
}

export type ObjectKind = PolicyObjectKind;

const kindOf = (policy: PlannedPolicy): ObjectKind => (policy.kind === CONTENT_KIND ? PolicyObjectKind.content : PolicyObjectKind.firewall);

/** An entry for one of FamilyFi's rules today, for one of its groups (or its networks): the rule as the firewall planner reads it. */
export type UnifiRuleEntry = FilterEntry & { firewall: { rule: PlanRule } };

/** Where a planned policy goes in FamilyFi's records. */
export type UnifiPlannedPolicy = PlannedPolicy & {
  record: { ruleId: string; windowKey: string; zoneId: string; groupKey: string; objectKind: ObjectKind };
  /** The firewall planner's policy, for a firewall object. */
  firewall?: PlannedRulePolicy;
};

/**
 * The plugin's entries for FamilyFi's rules today: one per rule per group it covers, or one for a
 * whole-network rule's networks. Each carries its rule, which the firewall planner reads whole.
 */
export function ruleEntries(rules: readonly PlanRule[], reason: (ruleId: string) => Reason): UnifiRuleEntry[] {
  return rules.flatMap((rule) => {
    const groups: GroupRef[] =
      rule.scope === "network"
        ? [{ id: NETWORK_GROUP_KEY, devices: [], networkIds: [...rule.networkIds] }]
        : [...new Set(rule.groupIds)].map((id) => ({ id, devices: [], networkIds: [] }));
    return groups.map((group) => ({
      key: `rule:${rule.id}|${group.id}`,
      ruleId: rule.id,
      group,
      name: rule.name,
      what: { picks: [] },
      state: rule.enabled ? ("on" as const) : ("off" as const),
      schedule: { kind: "always" as const },
      reason: reason(rule.id),
      firewall: { rule },
    }));
  });
}

/** A filter rule's content-filter entry: its record's window key, beside the firewall policies' own. */
export type UnifiContentEntry = FilterEntry & { content: { windowKey: string } };

/** The window key suffix of a filter rule's content-filter policy, one per window per group. */
export const CONTENT_WINDOW_SUFFIX = "+content";

/**
 * The content-filter entries for filter rules' content picks and allowed websites: one per window
 * (or one for an always-on rule) per group, or for a whole-network rule's managed networks. A rule
 * off, paused, or lifted for a group is the entry switched off, which the gateway holds disabled.
 * Its denied websites, app categories and apps stay firewall policies (`planRulePolicies`). Sync
 * takes these from the core compiler (`contentEntriesFromEntries`); this stays as the equivalence
 * test's reference until it retires with the other old planners.
 */
export function ruleContentEntries(rules: readonly PlanRule[], topology: UnifiTopology, timezone: string, reason: (ruleId: string) => Reason): UnifiContentEntry[] {
  const scope = topology.networkScope ?? { manageAllNetworks: true, managedNetworkIds: [] };
  return rules.flatMap((rule) => {
    if (rule.kind !== "filter" || rule.system) return [];
    const parts = ruleParts(rule);
    // Block workarounds is firewall policies (`firewallParts`), never the content filter.
    parts.content = parts.content.filter((pick) => pick !== WORKAROUNDS_PICK);
    if (!parts.content.length && !parts.allow.length) return [];
    const groups: GroupRef[] =
      rule.scope === "network"
        ? [{ id: NETWORK_GROUP_KEY, devices: [], networkIds: [...new Set(rule.networkIds)].filter((id) => networkInScope(scope, id)).sort() }]
        : [...new Set(rule.groupIds)].sort().map((id) => ({
            id,
            networkIds: [],
            devices: topology.devices
              .filter((device) => device.groupId === id && device.assignment === AssignmentState.assigned && device.mac && device.mac !== topology.familyfiMac && device.inScope !== false)
              .map((device) => ({ id: device.mac, mac: device.mac })),
          }));
    const windows: { key: string; schedule: FilterEntry["schedule"] }[] =
      rule.mode === "always"
        ? [{ key: "always", schedule: { kind: "always" } }]
        : [...rule.windows].sort((a, b) => a.position - b.position).map((window) => ({ key: window.id, schedule: { kind: "window", days: [...window.days], start: window.start, end: window.end, timezone } }));
    return groups.flatMap((group) =>
      windows.map((window) => {
        const windowKey = `${window.key}${CONTENT_WINDOW_SUFFIX}`;
        const on = ruleOnForGroup(rule, group.id);
        return {
          key: plannedRuleKey(rule.id, windowKey, "", group.id),
          ruleId: rule.id,
          group,
          name: rule.name,
          what: { picks: parts.content, sites: { deny: [], allow: parts.allow } },
          state: on ? ("on" as const) : ("off" as const),
          schedule: window.schedule,
          reason: reason(rule.id),
          content: { windowKey },
        };
      }),
    );
  });
}

export type UnifiPlan = {
  policies: UnifiPlannedPolicy[];
  refused: Refusal[];
  /** Rules whose policies stay while some of their devices or networks are out of view (`planRulePolicies`). */
  retainRuleIds: Set<string>;
  /** Whole-network rules left with no managed network, which sync deletes once their policies are gone. */
  orphanRuleIds: Set<string>;
};

/** What the firewall planner needs beyond the entries: the household's zones, devices and networks this pass. */
export type UnifiTopology = Omit<Parameters<typeof planRulePolicies>[0], "rules">;

/**
 * Where the plugin keeps what it owns. Every create is recorded before it is sent, with its whole
 * payload, and settled when it answers; an object is the plugin's only by a recorded id, or by a
 * create whose answer was lost and whose whole payload it carries. Never by name.
 */
export type UnifiOwnership = {
  beginCreate(kind: ObjectKind, payload: Record<string, unknown>): Promise<string>;
  createApplied(token: string, objectId: string): Promise<void>;
  /** The service refused the create, so it made nothing. */
  createRefused(token: string): Promise<void>;
  /** An object FamilyFi already has on record, written again (an update). */
  claim(objectId: string, kind: ObjectKind): Promise<void>;
  owned(): Promise<{ id: string; kind: ObjectKind }[]>;
  /** Creates whose answer never came, with the payload each sent. */
  pending(): Promise<{ kind: ObjectKind; payload: Record<string, unknown> }[]>;
  /** The object is gone from the service: nothing of it is evidence any more. */
  removed(objectId: string): Promise<void>;
};

/** Ownership in memory, for the conformance suite: the same rules as the database store, kept for one fixture. */
export function memoryOwnership(): UnifiOwnership {
  const operations = new Map<string, { kind: ObjectKind; payload: Record<string, unknown>; status: "pending" | "applied" | "failed" | "removed"; objectId?: string }>();
  let next = 0;
  return {
    async beginCreate(kind, payload) {
      const token = `op-${++next}`;
      operations.set(token, { kind, payload: structuredClone(payload), status: "pending" });
      return token;
    },
    async createApplied(token, objectId) {
      Object.assign(operations.get(token)!, { status: "applied", objectId });
    },
    async createRefused(token) {
      operations.get(token)!.status = "failed";
    },
    async claim(objectId, kind) {
      if (![...operations.values()].some((operation) => operation.objectId === objectId && operation.status === "applied")) {
        operations.set(`claim-${++next}`, { kind, payload: {}, status: "applied", objectId });
      }
    },
    async owned() {
      return [...operations.values()].filter((operation) => operation.status === "applied").map((operation) => ({ id: operation.objectId!, kind: operation.kind }));
    },
    async pending() {
      return [...operations.values()].filter((operation) => operation.status === "pending").map(({ kind, payload }) => ({ kind, payload }));
    },
    async removed(objectId) {
      for (const operation of operations.values()) if (operation.objectId === objectId) operation.status = "removed";
    },
  };
}

/**
 * Ownership in FamilyFi's database for one console and site: rule policy records and the plugin's own
 * create operations (with an `objectKind`), which `settleLostCreates` and the orphan sweep read too.
 * Both are read from the neutral store; writes still go to `RulePolicy` and `PolicyOperation`.
 */
export function databaseOwnership(scope: { connectionIdentity: string; siteId: string }): UnifiOwnership {
  const where = { connectionIdentity: scope.connectionIdentity, siteId: scope.siteId };
  return {
    async beginCreate(kind, payload) {
      const operation = await prisma().policyOperation.create({
        data: { ...where, intent: PolicyOperationIntent.create, objectKind: kind, payload: payload as Prisma.InputJsonValue, status: "pending" },
      });
      return operation.id;
    },
    async createApplied(token, objectId) {
      await prisma().policyOperation.update({ where: { id: token }, data: { status: "applied", unifiPolicyId: objectId, payload: Prisma.DbNull } });
    },
    async createRefused(token) {
      await prisma().policyOperation.update({ where: { id: token }, data: { status: "failed", payload: Prisma.DbNull } });
    },
    // An update is only ever to a recorded id (`withPolicyOwnership`); its `RulePolicy` row is the record.
    async claim() {},
    async owned() {
      const [rows, creations] = await Promise.all([
        rulePolicyRecords(where, { objectId: { not: null } }),
        operationRecords(where, { intent: PolicyOperationIntent.create, status: "applied", objectKind: "any", objectId: "any" }),
      ]);
      return [...rows, ...creations].map((row) => ({ id: row.unifiPolicyId!, kind: row.objectKind! }));
    },
    async pending() {
      const rows = await operationRecords(where, { intent: PolicyOperationIntent.create, status: "pending", objectKind: "any" });
      return rows.filter((row) => row.payload).map((row) => ({ kind: row.objectKind!, payload: row.payload as Record<string, unknown> }));
    },
    async removed(objectId) {
      await prisma().policyOperation.updateMany({ where: { ...where, unifiPolicyId: objectId, intent: PolicyOperationIntent.create }, data: { status: "removed" } });
      await prisma().rulePolicy.deleteMany({ where: { ...where, unifiPolicyId: objectId } });
    },
  };
}

export const UNIFI_CAPABILITIES: Omit<Capabilities, "hosts"> = {
  identity: "device",
  scope: { group: true, network: true },
  policy: { schedule: true, state: true },
  unsupported: [],
  failure: "open",
  resists: ["other_dns"],
  typicalApplySeconds: 20,
  // Well above what one household's pass writes, so a normal sync is never held back.
  writes: { perMinute: 120 },
};

export type UnifiPluginOptions = {
  client: UnifiClient;
  siteId: string;
  /** The console's time zone: a window in any other zone is refused, never shifted. */
  timezone: string;
  ownership: UnifiOwnership;
  /** The gateway's host, the only one the plugin reaches. */
  hosts: readonly string[];
  /** This pass's zones, devices and networks, for entries that carry a rule (`UnifiRuleEntry`). */
  topology?: UnifiTopology;
  /** Which content categories it offers: UniFi's basic ones (the default) or CyberSecure's. */
  offer?: UnifiOffer;
  /** The console's content filtering page, for `manage("home")`. */
  manageUrl?: string;
};

const isRuleEntry = (entry: FilterEntry): entry is UnifiRuleEntry => "firewall" in entry && Boolean((entry as UnifiRuleEntry).firewall);

export class UnifiFilterPlugin implements RuleFilterPlugin {
  readonly id: string;
  readonly interfaceVersion = 1 as const;
  readonly capabilities: Capabilities;
  readonly settings = { fields: [] };
  readonly offer: UnifiOffer;
  /** Content categories this plugin offers on the gateway, as `catalog()` last read them; null until read. */
  private offered: Set<string> | null = null;
  private view: ReturnType<UnifiFilterPlugin["dnsView"]> | null = null;

  constructor(readonly options: UnifiPluginOptions) {
    this.capabilities = { ...UNIFI_CAPABILITIES, hosts: [...options.hosts] };
    this.offer = options.offer ?? UNIFI_BASIC_OFFER;
    this.id = this.offer.id;
  }

  /**
   * The plugin as interface version 2 (issue 618): a content filtering provider over name entries,
   * which plans each set of them as the entry it was, so every object keeps its key.
   */
  v2(): PluginV2 {
    return { id: this.id, interfaceVersion: 2, settings: this.settings, declarations: { content_filtering: declarationOf(this.capabilities) }, providers: { content_filtering: contentFilteringProvider(this) } };
  }

  plan(entries: FilterEntry[]): UnifiPlan {
    const policies: UnifiPlannedPolicy[] = [];
    const refused: Refusal[] = [];
    const rules = entries.filter(isRuleEntry);
    const firewall = this.planFirewall(rules);
    policies.push(...firewall.policies);
    for (const entry of entries) {
      if (isRuleEntry(entry)) continue;
      const planned = this.planContent(entry, refused);
      if (planned) policies.push(planned);
    }
    // In the firewall planner's order, then the content entries' order: the same entries always plan the same way.
    return { policies, refused, retainRuleIds: firewall.retainRuleIds, orphanRuleIds: firewall.orphanRuleIds };
  }

  /** FamilyFi's rules as today: each rule's entries (one per group) go back together through `planRulePolicies`. */
  private planFirewall(entries: UnifiRuleEntry[]) {
    if (!entries.length) return { policies: [], retainRuleIds: new Set<string>(), orphanRuleIds: new Set<string>() };
    if (!this.options.topology) throw new Error("The UniFi plugin needs the household's topology to plan its rules.");
    // By the rule each entry carries: one rule may come as several, a group's own with fewer items.
    const byRule = new Map<PlanRule, UnifiRuleEntry[]>();
    for (const entry of entries) byRule.set(entry.firewall.rule, [...(byRule.get(entry.firewall.rule) ?? []), entry]);
    const rules = [...byRule.values()].map((list) => ({
      ...list[0]!.firewall.rule,
      groupIds: list.flatMap((entry) => (entry.group.id === NETWORK_GROUP_KEY ? [] : [entry.group.id])),
    }));
    const planned = planRulePolicies({ ...this.options.topology, rules });
    const policies = planned.policies.map((policy): UnifiPlannedPolicy => {
      const holders = entries.filter((entry) => entry.ruleId === policy.ruleId && entry.group.id === policy.groupKey);
      const body = rulePolicyWrite(policy) as unknown as Record<string, unknown>;
      return {
        key: policy.key,
        entryKeys: holders.map((entry) => entry.key),
        kind: FIREWALL_KIND,
        name: policy.name,
        body,
        owned: Object.keys(body),
        reason: holders[0]?.reason ?? entries.find((entry) => entry.ruleId === policy.ruleId)!.reason,
        record: { ruleId: policy.ruleId, windowKey: policy.windowKey, zoneId: policy.zoneId, groupKey: policy.groupKey, objectKind: PolicyObjectKind.firewall },
        firewall: policy,
      };
    });
    return { policies, retainRuleIds: planned.retainRuleIds, orphanRuleIds: planned.orphanRuleIds };
  }

  /** One content-filter policy for an entry of catalog picks, or nothing, with each refusal named. */
  private planContent(entry: FilterEntry, refused: Refusal[]): UnifiPlannedPolicy | null {
    const refuse = (code: Refusal["code"], text: string, pick?: string) => refused.push({ entryKey: entry.key, code, text, ...(pick ? { pick } : {}) });
    if (entry.schedule.kind === "window" && entry.schedule.timezone !== this.options.timezone) {
      refuse("unsupported", `The gateway runs schedules in ${this.options.timezone}, not ${entry.schedule.timezone}.`);
      return null;
    }
    const deny = entry.what.sites?.deny ?? [];
    const allow = entry.what.sites?.allow ?? [];
    if (deny.length > UNIFI_MAX_SITES || allow.length > UNIFI_MAX_SITES) {
      refuse("too_large", `A rule can hold up to ${UNIFI_MAX_SITES} websites in each list on this gateway.`);
      return null;
    }
    const categories: string[] = [];
    const engines: ContentPolicyWrite["safe_search"] = [];
    for (const pick of entry.what.picks) {
      if (SAFE_SEARCH_ENGINES[pick]) engines.push(...SAFE_SEARCH_ENGINES[pick]);
      else if (this.offered?.has(pick) ?? this.offer.offers(pick)) categories.push(pick);
      else if (/^(app|dpi|slot):/.test(pick)) refuse("unsupported", "Apps and app categories are blocked by the rule's firewall policies, not its content filter.", pick);
      else refuse("unknown_pick", `The gateway doesn't offer ${pick}.`, pick);
    }
    const satisfied = SITES_REQUIRE.anyOf.some((key) => categories.includes(key));
    if (!satisfied) {
      if (deny.length) refuse("requires", SITES_REQUIRE.why, "sites.deny");
      if (allow.length) refuse("requires", SITES_REQUIRE.why, "sites.allow");
      for (const pick of entry.what.picks.filter((item) => SAFE_SEARCH_ENGINES[item])) refuse("requires", SAFE_SEARCH_REQUIRE.why, pick);
    }
    if (!categories.length) return null;
    const devices = entry.group.devices.map((device) => device.mac);
    if (!devices.length && !entry.group.networkIds.length) return null;
    const body: ContentPolicyWrite = {
      name: entry.name.slice(0, 64) || entry.key.slice(0, 64),
      enabled: entry.state === "on",
      client_macs: sortedUnique(devices),
      network_ids: [...new Set(entry.group.networkIds)].sort(),
      categories: [...new Set(categories)].sort(),
      allow_list: satisfied ? sortedUnique(allow) : [],
      block_list: satisfied ? sortedUnique(deny) : [],
      safe_search: satisfied ? [...new Set(engines)].sort() : [],
      schedule: toSchedule(entry),
    };
    // UniFi content policies have no description, so `serviceText` has nowhere to go.
    return {
      key: entry.key,
      entryKeys: [entry.key],
      kind: CONTENT_KIND,
      name: body.name,
      body,
      owned: Object.keys(body),
      reason: entry.reason,
      record: { ruleId: entry.ruleId, windowKey: (entry as Partial<UnifiContentEntry>).content?.windowKey ?? entry.key, zoneId: "", groupKey: entry.group.id, objectKind: PolicyObjectKind.content },
    };
  }

  async status(): Promise<ServiceStatus> {
    try {
      await this.options.client.listContentPolicies(this.options.siteId);
    } catch (error) {
      return statusOf(error);
    }
    return { kind: "ok" };
  }

  /**
   * Whether the group's lookups reach the gateway's filter: each device's network, and each network
   * the group covers, by the DNS server its DHCP hands out (`networkDnsReach`). A device the gateway
   * doesn't see is not observed (P8); a network that hands out a server on itself is not observed;
   * anything FamilyFi can't read is unknown, never observed.
   */
  async observe(group: GroupRef): Promise<"observed" | "not_observed" | "unknown"> {
    let view;
    try {
      view = await this.dnsView();
    } catch {
      return "unknown";
    }
    const verdicts: ("observed" | "not_observed" | "unknown")[] = [];
    const ofNetwork = (id: string | null) => {
      const network = id ? view.networks.find((item) => item.id === id) : undefined;
      const reach = network ? networkDnsReach(network).reach : "unknown";
      return reach === "gateway" ? "observed" : reach === "same_network" ? "not_observed" : "unknown";
    };
    for (const device of group.devices) {
      const mac = device.mac.toLowerCase();
      verdicts.push(view.onNetwork.has(mac) ? ofNetwork(view.onNetwork.get(mac)!) : "not_observed");
    }
    for (const id of group.networkIds) verdicts.push(ofNetwork(id));
    if (!verdicts.length) return "unknown";
    return verdicts.includes("not_observed") ? "not_observed" : verdicts.includes("unknown") ? "unknown" : "observed";
  }

  /** The networks and which one each client is on, read once for this plugin (one per sync pass); a failed read is tried again. */
  private dnsView(): Promise<{ networks: NetworkDetails[]; onNetwork: Map<string, string | null> }> {
    const { client, siteId } = this.options;
    this.view ??= Promise.all([loadNetworkDetails(client, siteId), client.listClients(siteId)]).then(([networks, clients]) => ({
      networks,
      onNetwork: new Map(mapClientsToZones({ clients, networks, zones: [] }).flatMap((mapping) => (mapping.macAddress ? [[mapping.macAddress, mapping.networkId] as const] : []))),
    }));
    this.view.catch(() => (this.view = null));
    return this.view;
  }

  /**
   * The gateway's content categories this plugin offers (`UnifiOffer`), websites and their
   * `requires`, the gateway's app categories and apps, and FamilyFi's curated slots.
   */
  async catalog(): Promise<CatalogItem[]> {
    const { client, siteId } = this.options;
    const [keys, categories, applications] = await Promise.all([
      client.listContentCategories(siteId),
      client.listDpiCategories().catch(() => []),
      client.listDpiApplications().catch(() => []),
    ]);
    const allowed = keys.filter((key) => this.offer.offers(key));
    this.offered = new Set(allowed);
    const items: CatalogItem[] = allowed.map((key) => ({ key, area: categoryArea(key), name: categoryName(key), ...(SENSITIVE.has(key) ? { sensitive: true } : {}) }));
    if (allowed.some((key) => UNIFI_BASIC_CATEGORIES.has(key))) {
      items.push(
        { key: SAFE_SEARCH_PICK, area: "parental", name: "Safe Search", requires: SAFE_SEARCH_REQUIRE },
        { key: YOUTUBE_RESTRICTED_PICK, area: "parental", name: "YouTube Restricted Mode", requires: SAFE_SEARCH_REQUIRE },
        { key: "sites.deny", area: "websites", name: "Always block", requires: SITES_REQUIRE },
        { key: "sites.allow", area: "websites", name: "Always allow", requires: SITES_REQUIRE },
      );
    }
    // FamilyFi's own firewall policies block the ways around the gateway's DNS, with either offer.
    items.push({ key: WORKAROUNDS_PICK, area: "parental", name: "Block workarounds" });
    items.push(
      ...CURATED_CATEGORY_SLOTS.map((slot) => ({ key: `slot:${slot.slot}`, area: "more" as const, name: slot.label })),
      // A curated slot's category is offered once, as the slot.
      ...categories.filter((item) => !CURATED_CATEGORY_SLOTS.some((slot) => slot.categoryId === item.id)).map((item) => ({ key: `dpi:${item.id}`, area: "more" as const, name: item.name })),
      ...applications.map((item) => ({ key: `app:${item.id}`, area: "more" as const, name: item.name })),
    );
    return items;
  }

  manage(place: ManagePlace): ManageLink | null {
    return place === "home" && this.options.manageUrl ? { url: this.options.manageUrl, label: "Content filtering on the UniFi console" } : null;
  }

  /** The gateway's firewall policies its administrator made, FamilyFi's, and every content-filter policy. */
  async list(): Promise<FilterObject[]> {
    const { client, siteId } = this.options;
    const [firewall, content] = await Promise.all([client.listPolicies(siteId), client.listContentPolicies(siteId)]);
    return [...firewall.filter((policy) => policy.metadata?.origin !== "SYSTEM_DEFINED").map(firewallObject), ...content.map(contentObject)];
  }

  async create(policy: PlannedPolicy): Promise<FilterObject> {
    const kind = kindOf(policy);
    const token = await this.options.ownership.beginCreate(kind, policy.body);
    let created: FilterObject;
    try {
      created =
        kind === PolicyObjectKind.content
          ? contentObject(await this.options.client.createContentPolicy(this.options.siteId, policy.body as ContentPolicyWrite))
          : firewallObject(await this.options.client.createPolicy(this.options.siteId, policy.body as unknown as FirewallPolicyWrite));
    } catch (error) {
      // Only a refusal is known to have made nothing. A lost answer, or a 5xx a proxy may have sent
      // after the gateway committed the create, stays pending until its object is found.
      if (error instanceof UnifiHttpError && error.status >= 400 && error.status < 500) await this.options.ownership.createRefused(token);
      throw error;
    }
    await this.options.ownership.createApplied(token, created.id);
    return created;
  }

  async update(id: string, policy: PlannedPolicy): Promise<FilterObject> {
    const { client, siteId } = this.options;
    const kind = kindOf(policy);
    await this.options.ownership.claim(id, kind);
    if (kind === PolicyObjectKind.content) return contentObject(await client.updateContentPolicy(siteId, id, policy.body as ContentPolicyWrite));
    const write = policy.body as unknown as FirewallPolicyWrite;
    const current = await client.getPolicy(siteId, id);
    return firewallObject(await client.updatePolicy(siteId, id, toPolicyUpdate(current, { ...write, schedule: write.schedule ?? null })));
  }

  async remove(id: string, _reason?: Reason, kind?: ObjectKind): Promise<void> {
    // Without a kind, the record says which; an object FamilyFi adopted from a lost create, the service's own list.
    const objectKind =
      kind ??
      (await this.options.ownership.owned()).find((owned) => owned.id === id)?.kind ??
      ((await this.list()).find((object) => object.id === id)?.kind === CONTENT_KIND ? PolicyObjectKind.content : PolicyObjectKind.firewall);
    try {
      if (objectKind === PolicyObjectKind.content) await this.options.client.deleteContentPolicy(this.options.siteId, id);
      else await this.options.client.deletePolicy(this.options.siteId, id);
    } catch (error) {
      // Already gone is what removing wanted.
      if (!(error instanceof UnifiHttpError && error.status === 404)) throw error;
    }
    await this.options.ownership.removed(id);
  }

  /**
   * Removes every object the plugin has on record, and every object a lost create made (matched by
   * its whole payload, never by name), and nothing else.
   */
  async deregister(reason: Reason): Promise<void> {
    const listed = await this.list();
    const present = new Set(listed.map((object) => object.id));
    const owned = await this.options.ownership.owned();
    const claimed = new Set(owned.map((object) => object.id));
    const lost: { id: string; kind: ObjectKind }[] = [];
    for (const create of await this.options.ownership.pending()) {
      const wanted = create.kind === PolicyObjectKind.content ? CONTENT_KIND : FIREWALL_KIND;
      const match = listed.find((object) => object.kind === wanted && !claimed.has(object.id) && carriesWrite(object.body, create.payload));
      if (match) {
        claimed.add(match.id);
        lost.push({ id: match.id, kind: create.kind });
      }
    }
    for (const object of [...owned, ...lost]) {
      if (present.has(object.id)) await this.remove(object.id, reason, object.kind);
      else await this.options.ownership.removed(object.id);
    }
  }
}

function statusOf(error: unknown): ServiceStatus {
  if (error instanceof UnifiHttpError && (error.status === 401 || error.status === 403)) return { kind: "not_authorised", text: "The gateway refused the key." };
  if (error instanceof UnifiHttpError && error.status === 429) return { kind: "rate_limited", text: "The gateway asked FamilyFi to slow down." };
  return { kind: "unreachable", text: "FamilyFi couldn't reach the gateway." };
}
