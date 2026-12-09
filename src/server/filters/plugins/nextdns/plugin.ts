/**
 * The NextDNS content filtering provider (issue 607, issue 620 PR16). Content filtering only:
 * devices come from UniFi, and NextDNS profiles are never a source of devices.
 *
 * NextDNS filters by profile, and a network's DNS points at one profile, so the plugin holds one
 * profile per network (`objects: "per_target"`) with every entry for that network merged into it,
 * and declares network targets. A group rule is refused through per-group DNS (`per_group_dns`):
 * UniFi can't send one group's DNS somewhere else. NextDNS holds no window and no switched-off
 * profile, so core flips rules at window edges. An allowed website in NextDNS opens it for the whole
 * profile, beating every other rule's block, so `sites.allow` is declared unsupported.
 *
 * Every id, MAC, address and domain here is made up.
 */

import { contentFilteringProvider, declarationOf } from "../../adapters";
import type { DnsEndpoint, PluginV2, Target } from "../../../plugins/interface";
import type {
  Capabilities,
  CatalogItem,
  DeviceRef,
  FilterEntry,
  FilterObject,
  GroupRef,
  ManageLink,
  ManagePlace,
  PlannedPolicy,
  Refusal,
  RuleFilterPlugin,
  ServiceStatus,
  SettingsForm,
} from "../../plugin";
import type { FaultKind, PluginFixture } from "../../conformance/harness";
import { NEXTDNS_HOST, NextDnsHttpError, type NextDnsApi, type NextDnsMethod } from "./api";
import { blankProfile, NextDnsSimulator, RECORDED, type ApiProfile } from "./simulator";

export const NEXTDNS_PLUGIN_ID = "familyfi.nextdns";
const KIND = "nextdns.profile";
/** The most websites one rule denies; a bigger rule is refused by name, never cut. */
export const NEXTDNS_MAX_SITES = 1000;

/** What FamilyFi asks for to use NextDNS. */
export const NEXTDNS_SETTINGS: SettingsForm = { fields: [{ key: "apiKey", label: "API key", kind: "secret", help: "From your account page at my.nextdns.io." }] };

export const NEXTDNS_CAPABILITIES: Capabilities = {
  identity: "profile",
  scope: { group: false, network: true },
  policy: { schedule: false, state: false },
  unsupported: ["sites.allow"],
  failure: "open",
  resists: ["other_dns", "encrypted_dns", "private_relay", "vpn"],
  typicalApplySeconds: 60,
  writes: { perMinute: 60 },
  hosts: [NEXTDNS_HOST],
  objects: "per_target",
};

/** What the plugin declares as a version 2 content filtering provider. */
export const NEXTDNS_DECLARATION = {
  ...declarationOf(NEXTDNS_CAPABILITIES),
  // A group only through per-group DNS, which the network blocker declares; UniFi has none, so a group rule is refused there (`per_group_dns`).
  targets: ["group", "network"] as const,
  deviceIdentity: ["mac", "ip"] as const,
  dnsSteering: "can_be_steered" as const,
};

const NAMES: Record<string, string> = {
  porn: "Adult content",
  gambling: "Gambling",
  dating: "Dating",
  piracy: "Piracy",
  "social-networks": "Social networks",
  "online-gaming": "Online gaming",
  "video-streaming": "Video streaming",
};
const PRIVACY = "privacy.nextdns-recommended";
const SECURITY = "security.threat-intelligence";

function catalogOf(categories: readonly string[]): CatalogItem[] {
  return [
    ...categories.filter((id) => NAMES[id]).map((id): CatalogItem => ({ key: id, area: "parental", name: NAMES[id]!, ...(id === "porn" ? { sensitive: true } : {}) })),
    { key: "safe_search.search", area: "parental", name: "Safe Search" },
    { key: "safe_search.youtube", area: "parental", name: "YouTube Restricted Mode" },
    { key: PRIVACY, area: "privacy", name: "Ads and trackers" },
    { key: SECURITY, area: "security", name: "Threats" },
    { key: "sites.deny", area: "websites", name: "Always block" },
  ];
}

/** A profile as FamilyFi compares it: sorted lists and switches. */
type ProfileBody = {
  name: string;
  denylist: string[];
  categories: string[];
  blocklists: string[];
  threatIntelligenceFeeds: boolean;
  safeSearch: boolean;
  youtubeRestrictedMode: boolean;
};

function toApi(body: ProfileBody): ApiProfile {
  return {
    name: body.name,
    security: { threatIntelligenceFeeds: body.threatIntelligenceFeeds },
    privacy: { blocklists: body.blocklists.map((id) => ({ id })) },
    parentalControl: { categories: body.categories.map((id) => ({ id, active: true })), safeSearch: body.safeSearch, youtubeRestrictedMode: body.youtubeRestrictedMode },
    denylist: body.denylist.map((id) => ({ id, active: true })),
    allowlist: [],
  };
}

function fromApi(profile: Partial<ApiProfile>): ProfileBody {
  return {
    name: profile.name ?? "",
    denylist: (profile.denylist ?? []).filter((item) => item.active).map((item) => item.id),
    categories: (profile.parentalControl?.categories ?? []).filter((item) => item.active).map((item) => item.id),
    blocklists: (profile.privacy?.blocklists ?? []).map((item) => item.id),
    threatIntelligenceFeeds: profile.security?.threatIntelligenceFeeds ?? false,
    safeSearch: profile.parentalControl?.safeSearch ?? false,
    youtubeRestrictedMode: profile.parentalControl?.youtubeRestrictedMode ?? false,
  };
}

const sortedUnique = (values: Iterable<string>) => [...new Set([...values].map((value) => value.trim().toLowerCase()))].sort();

/** The policy key of a network's profile. */
const keyOf = (networkId: string) => `nextdns:network:${networkId}`;

export type NextDnsPluginOptions = {
  api: NextDnsApi;
  /** The parental control categories NextDNS offers; NextDNS has no endpoint for them, so the recorded list. */
  categories?: () => readonly string[];
  /** FamilyFi's record of the objects it owns (policy key to profile id), for a profile this run didn't write. */
  recorded?: () => Promise<readonly { key: string; objectId: string }[]>;
};

export class NextDnsContentFilterPlugin implements RuleFilterPlugin {
  readonly id = NEXTDNS_PLUGIN_ID;
  readonly interfaceVersion = 1 as const;
  readonly capabilities = NEXTDNS_CAPABILITIES;
  readonly settings = NEXTDNS_SETTINGS;
  private offered = new Set(catalogOf(RECORDED.categories).map((item) => item.key));
  /** The profiles this plugin created or was handed to update: id to the network it is for. */
  private readonly own = new Map<string, string>();

  constructor(private readonly options: NextDnsPluginOptions) {}

  /** The plugin as interface version 2 (issue 618): network targets, and the DNS endpoint of each network's profile. */
  v2(): PluginV2 {
    const provider = contentFilteringProvider(this);
    return {
      id: this.id,
      interfaceVersion: 2,
      settings: this.settings,
      declarations: { content_filtering: NEXTDNS_DECLARATION },
      providers: { content_filtering: { ...provider, dnsEndpoint: (target) => this.dnsEndpoint(target) } },
    };
  }

  plan(entries: FilterEntry[]): { policies: PlannedPolicy[]; refused: Refusal[] } {
    const refused: Refusal[] = [];
    const merged = new Map<string, { entries: FilterEntry[]; picks: Set<string>; deny: Set<string> }>();
    for (const entry of entries) {
      const refuse = (code: Refusal["code"], text: string, pick?: string) => refused.push({ entryKey: entry.key, code, text, ...(pick ? { pick } : {}) });
      // FamilyFi flips state at window edges and leaves switched-off entries out (C6); anything else is refused.
      if (entry.schedule.kind === "window") {
        refuse("unsupported", "NextDNS can't hold a schedule.");
        continue;
      }
      if (entry.state === "off") continue;
      if (!entry.group.networkIds.length) {
        refuse("unsupported", "NextDNS filters whole networks, so this rule must cover a network.");
        continue;
      }
      if (entry.what.sites?.allow.length) refuse("unsupported", "NextDNS can't allow a website for one rule: it would open it for every rule on the network.", "sites.allow");
      const deny = entry.what.sites?.deny ?? [];
      if (deny.length > NEXTDNS_MAX_SITES) {
        refuse("too_large", `A rule can block up to ${NEXTDNS_MAX_SITES} websites on NextDNS.`);
        continue;
      }
      const picks = entry.what.picks.filter((pick) => {
        if (this.offered.has(pick) && pick !== "sites.deny") return true;
        refuse("unknown_pick", `NextDNS doesn't offer ${pick}.`, pick);
        return false;
      });
      if (!picks.length && !deny.length) continue;
      for (const networkId of new Set(entry.group.networkIds)) {
        const held = merged.get(networkId) ?? { entries: [], picks: new Set(), deny: new Set() };
        held.entries.push(entry);
        for (const pick of picks) held.picks.add(pick);
        for (const site of deny) held.deny.add(site);
        merged.set(networkId, held);
      }
    }
    const policies = [...merged].map(([networkId, held]): PlannedPolicy => {
      const picks = held.picks;
      const body: ProfileBody = {
        name: `FamilyFi network ${networkId}`.slice(0, 64),
        denylist: sortedUnique(held.deny),
        categories: [...picks].filter((pick) => NAMES[pick]).sort(),
        blocklists: picks.has(PRIVACY) ? ["nextdns-recommended"] : [],
        threatIntelligenceFeeds: picks.has(SECURITY),
        safeSearch: picks.has("safe_search.search"),
        youtubeRestrictedMode: picks.has("safe_search.youtube"),
      };
      const ordered = [...held.entries].sort((a, b) => a.key.localeCompare(b.key));
      // NextDNS profiles have no description, so `serviceText` has nowhere to go.
      return { key: keyOf(networkId), entryKeys: ordered.map((entry) => entry.key), kind: KIND, name: body.name, body, owned: Object.keys(body), reason: ordered[0]!.reason };
    });
    policies.sort((a, b) => a.key.localeCompare(b.key));
    return { policies, refused };
  }

  async status(): Promise<ServiceStatus> {
    try {
      await this.options.api.request("GET", "/profiles");
    } catch (error) {
      return statusOf(error);
    }
    return { kind: "ok" };
  }

  /** NextDNS sees a network once it has the network's profile; it can't tell devices apart. */
  async observe(group: GroupRef): Promise<"observed" | "not_observed" | "unknown"> {
    let present: Set<string>;
    try {
      present = new Set(((await this.options.api.request("GET", "/profiles")) as { data: { id: string }[] }).data.map((profile) => profile.id));
    } catch {
      return "unknown";
    }
    if (!group.networkIds.length) return "not_observed";
    const networks = new Set([...(await this.owned())].filter(([id]) => present.has(id)).map(([, networkId]) => networkId));
    return group.networkIds.every((id) => networks.has(id)) ? "observed" : "not_observed";
  }

  async catalog(): Promise<CatalogItem[]> {
    const items = catalogOf(this.options.categories?.() ?? RECORDED.categories);
    this.offered = new Set(items.map((item) => item.key));
    return items;
  }

  manage(place: ManagePlace): ManageLink | null {
    return place === "home" ? { url: "https://my.nextdns.io", label: "NextDNS" } : null;
  }

  async list(): Promise<FilterObject[]> {
    const listed = (await this.options.api.request("GET", "/profiles")) as { data: { id: string }[] };
    const objects: FilterObject[] = [];
    for (const { id } of listed.data) {
      const profile = ((await this.options.api.request("GET", `/profiles/${id}`)) as { data: ApiProfile }).data;
      const body = fromApi(profile);
      objects.push({ id, kind: KIND, name: body.name, body });
    }
    return objects;
  }

  async create(policy: PlannedPolicy): Promise<FilterObject> {
    const created = (await this.options.api.request("POST", "/profiles", toApi(policy.body as ProfileBody))) as { data: { id: string } };
    this.own.set(created.data.id, networkOf(policy.key));
    return { id: created.data.id, kind: KIND, name: policy.name, body: policy.body };
  }

  async update(id: string, policy: PlannedPolicy): Promise<FilterObject> {
    await this.options.api.request("PATCH", `/profiles/${id}`, toApi(policy.body as ProfileBody));
    this.own.set(id, networkOf(policy.key));
    return { id, kind: KIND, name: policy.name, body: policy.body };
  }

  async remove(id: string): Promise<void> {
    try {
      await this.options.api.request("DELETE", `/profiles/${id}`);
    } catch (error) {
      // Already gone is what removing wanted.
      if (!(error instanceof NextDnsHttpError && error.status === 404)) throw error;
    }
    this.own.delete(id);
  }

  async deregister(): Promise<void> {
    const present = new Set((await this.list()).map((object) => object.id));
    for (const id of [...(await this.owned()).keys()]) {
      if (present.has(id)) await this.remove(id);
      else this.own.delete(id);
    }
  }

  /** Every profile FamilyFi holds, id to network: this run's writes, then FamilyFi's record of earlier ones. */
  private async owned(): Promise<Map<string, string>> {
    const owned = new Map(this.own);
    for (const record of (await this.options.recorded?.()) ?? []) {
      if (record.key.startsWith(keyOf("")) && !owned.has(record.objectId)) owned.set(record.objectId, networkOf(record.key));
    }
    return owned;
  }

  /** The profile this plugin holds for a network, if any. */
  profileFor(networkId: string): string | null {
    return [...this.own].find(([, network]) => network === networkId)?.[0] ?? null;
  }

  /** Where a network's DNS goes for NextDNS to see it: its profile's addresses and DNS-over-HTTPS address. */
  async dnsEndpoint(target: Target): Promise<DnsEndpoint | null> {
    if (target.kind !== "network") return null;
    const id = [...(await this.owned())].find(([, network]) => network === target.networkId)?.[0] ?? null;
    if (!id) return null;
    const profile = ((await this.options.api.request("GET", `/profiles/${id}`)) as { data: { setup?: { ipv4?: string[]; ipv6?: string[] } } }).data;
    return { addresses: [...(profile.setup?.ipv4 ?? []), ...(profile.setup?.ipv6 ?? [])], dohUrl: `https://dns.nextdns.io/${id}` };
  }
}

const networkOf = (key: string) => key.slice(keyOf("").length);

function statusOf(error: unknown): ServiceStatus {
  if (error instanceof NextDnsHttpError && (error.status === 401 || error.status === 403)) return { kind: "not_authorised", text: "NextDNS refused the API key." };
  if (error instanceof NextDnsHttpError && error.status === 429) return { kind: "rate_limited", text: "NextDNS asked FamilyFi to slow down." };
  return { kind: "unreachable", text: "FamilyFi couldn't reach NextDNS." };
}

const KIDS_NETWORK = "22222222-2222-4222-8222-2222222222a1";
const TEENS_NETWORK = "22222222-2222-4222-8222-2222222222a2";
const THINGS_NETWORK = "22222222-2222-4222-8222-2222222222a3";
const TIMEZONE = "America/New_York";
const device = (n: number): DeviceRef => ({ id: `device-${n}`, mac: `02:00:00:00:20:0${n}` });

/** The method a suite fault names, as the NextDNS call it stands for. */
const FAULT_METHODS: Record<string, NextDnsMethod> = { createContentPolicy: "POST", updateContentPolicy: "PATCH", deleteContentPolicy: "DELETE" };

/**
 * The NextDNS plugin on a fresh simulated account, with its targets and the levers the suite pulls.
 * Each group is on a network of its own, whose DNS points at the network's profile.
 */
export function createNextDnsPluginFixture(start = new Date("2027-01-12T17:00:00Z")): PluginFixture & { plugin: NextDnsContentFilterPlugin; service: NextDnsSimulator } {
  let now = start;
  const [kidsA, kidsB, teen, onNetwork, unknown] = [device(1), device(2), device(3), device(4), device(5)];
  const networkOfDevice = new Map([
    [kidsA.mac, KIDS_NETWORK],
    [kidsB.mac, KIDS_NETWORK],
    [teen.mac, TEENS_NETWORK],
    [onNetwork.mac, THINGS_NETWORK],
  ]);
  const service = new NextDnsSimulator(
    { "adult.example": "porn", "explicit.example": "porn", "casino.example": "gambling", "social.example": "social-networks", "games.example": "online-gaming" },
    { threats: ["malware.example"], trackers: ["ads.example"] },
  );
  const plugin = new NextDnsContentFilterPlugin({ api: service, categories: () => service.categories });
  return {
    plugin,
    service,
    timezone: TIMEZONE,
    groups: {
      kids: { id: "group-kids", devices: [kidsA, kidsB], networkIds: [KIDS_NETWORK] },
      teens: { id: "group-teens", devices: [teen], networkIds: [TEENS_NETWORK] },
      network: { id: "group-network", devices: [], networkIds: [THINGS_NETWORK] },
    },
    deviceOnNetwork: onNetwork,
    unknownDevice: unknown,
    targets: {
      porn: { block: ["adult.example", "explicit.example"], open: ["news.example"] },
      gambling: { block: ["casino.example"], open: ["news.example"] },
      "social-networks": { block: ["social.example"], open: ["news.example"] },
      [SECURITY]: { block: ["malware.example"], open: ["news.example"] },
      [PRIVACY]: { block: ["ads.example"], open: ["news.example"] },
    },
    sites: { deny: "blocked.example", open: "notblocked.example" },
    limits: { sitesPerList: NEXTDNS_MAX_SITES },
    planLimited: false,
    probe: {
      async reachable(who, target) {
        const networkId = networkOfDevice.get(who.mac);
        const profile = networkId ? plugin.profileFor(networkId) : null;
        return !(profile && service.blocks(profile, target));
      },
    },
    clock: { now: () => now, set: (at) => void (now = at) },
    writes: () => service.calls.filter((call) => call.method !== "GET").length,
    hostsReached: () => [NEXTDNS_HOST],
    fail: (next: { kind: FaultKind; method?: string; after?: boolean; times?: number } | null) =>
      void (service.fault = next ? { kind: next.kind, ...(next.method ? { method: FAULT_METHODS[next.method] ?? (next.method as NextDnsMethod) } : {}), after: next.after, times: next.times ?? 1 } : null),
    withdraw: (key) => void (service.categories = service.categories.filter((item) => item !== key)),
    async parentObject() {
      return service.add({ ...blankProfile("Parent's own profile"), denylist: [{ id: "parent.example", active: true }] });
    },
    async tamper(id, change) {
      const current = service.profiles.get(id)!;
      service.profiles.set(id, toApi(change(fromApi(current) as unknown as Record<string, unknown>) as unknown as ProfileBody));
    },
    picksOf(policy) {
      const body = policy.body as ProfileBody;
      return [
        ...body.categories,
        ...(body.blocklists.length ? [PRIVACY] : []),
        ...(body.threatIntelligenceFeeds ? [SECURITY] : []),
        ...(body.safeSearch ? ["safe_search.search"] : []),
        ...(body.youtubeRestrictedMode ? ["safe_search.youtube"] : []),
        ...(body.denylist.length ? ["sites.deny"] : []),
      ];
    },
    async contract() {
      // The simulator answers in the recorded shapes, on an account of its own.
      const own = new NextDnsSimulator();
      const shape = (value: unknown): unknown =>
        Array.isArray(value) ? (value.length ? [shape(value[0])] : []) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, shape((value as Record<string, unknown>)[key])])) : typeof value;
      const same = (actual: unknown, expected: unknown, what: string) => {
        if (JSON.stringify(shape(actual)) !== JSON.stringify(shape(expected))) throw new Error(`The simulator's ${what} doesn't match the recorded answer.`);
      };
      const created = (await own.request("POST", "/profiles", toApi({ ...fromApi(RECORDED.getProfile.body.data as unknown as ApiProfile), name: "Test profile" }))) as unknown;
      same(created, RECORDED.createProfile.body, "create");
      const id = (created as { data: { id: string } }).data.id;
      same(await own.request("GET", "/profiles"), RECORDED.listProfiles.body, "profile list");
      same(await own.request("GET", `/profiles/${id}`), RECORDED.getProfile.body, "profile");
      same(await own.request("PATCH", `/profiles/${id}`, { name: "Renamed" }), RECORDED.updateProfile.body, "update");
      same(await own.request("DELETE", `/profiles/${id}`), RECORDED.deleteProfile.body, "delete");
      const missing = await own.request("GET", `/profiles/${id}`).then(
        () => null,
        (error: unknown) => (error instanceof NextDnsHttpError ? error.status : null),
      );
      if (missing !== RECORDED.notFound.status) throw new Error("The simulator doesn't answer 404 for a profile that's gone.");
    },
  };
}
