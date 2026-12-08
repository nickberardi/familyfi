import { randomUUID } from "node:crypto";
import type { UnifiClient } from "./client";
import { windowActive } from "../filters/translate";
import { UnifiHttpError } from "./errors";
import type {
  ApplicationInfo,
  ContentFilterSchedule,
  ContentPolicy,
  ContentPolicyWrite,
  NatRule,
  ClientOverview,
  DeviceLatestStatistics,
  DpiCatalogItem,
  FirewallPolicy,
  FirewallPolicyWrite,
  FirewallZone,
  NetworkDetails,
  NetworkOverview,
  NetworkReferences,
  PolicyOrdering,
  SiteLocation,
  SiteOverview,
  SiteDeviceOverview,
  UnifiPage,
  WifiBroadcastDetails,
  WifiBroadcastOverview,
} from "./types";
import { UNIFI_PAGE_LIMIT } from "./types";

export type MockUnifiState = {
  version: string;
  sites: SiteOverview[];
  /** Where the console's map puts the site (the older API); null when none is set or it can't be read. */
  siteLocation: SiteLocation | null;
  /** The console's time zone (the older API's locale); null when it can't be read. */
  siteTimezone: string | null;
  networks: NetworkDetails[];
  zones: FirewallZone[];
  wifiBroadcasts: WifiBroadcastDetails[];
  clients: ClientOverview[];
  siteDevices: SiteDeviceOverview[];
  deviceStatistics: Map<string, DeviceLatestStatistics>;
  policies: FirewallPolicy[];
  ordering: PolicyOrdering;
  networkClientIds: Map<string, Set<string>>;
  dpiCategories: DpiCatalogItem[];
  dpiApplications: DpiCatalogItem[];
  /** Content filtering (the private Network API). Listed in creation order, as the console does. */
  contentPolicies: ContentPolicy[];
  contentCategories: string[];
  /** The gateway's IPS signature: `ET` without CyberSecure, `ETPRO` with it; null when it can't be read. */
  signatureType: string | null;
  natRules: NatRule[];
  /** Which content categories a domain (and its subdomains) falls in, for `resolve`. */
  contentDomainCategories: Record<string, string[]>;
  /** The gateway's clock, for schedules and the gap a write opens. */
  clock: () => Date;
  /** When a content-filter write last touched each device (`mac`) or network (`net:<id>`). */
  contentWrites: Map<string, Date>;
};

/** A domain answer from the gateway's content filter, as `resolve` simulates it. */
export type ContentAnswer = { blocked: true; address: "0.0.0.0"; ttl: 3600; policyId: string } | { blocked: false };

/** After a write to a device's content policies, its blocks lapse for about 5 to 7 seconds (recorded 2026-12-08). */
export const CONTENT_FILTER_GAP_MS = 7_000;

const CONTENT_DAYS: string[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/**
 * The mock's refusal for a content-policy write, or null. Only an empty `categories` was seen refused by
 * the server; the name, source and `*.` rules are the console form's, and the same domain in both lists
 * was accepted by the server but is refused here, which is stricter and never what FamilyFi sends.
 */
export function contentPolicyRefusal(body: ContentPolicyWrite): string | null {
  if (!body.categories?.length) return "categories must not be empty";
  if (!body.name || body.name.length > 64) return "name must be 1 to 64 characters";
  if (!body.client_macs?.length && !body.network_ids?.length) return "client_macs or network_ids must not be empty";
  const lists = [...(body.allow_list ?? []), ...(body.block_list ?? [])];
  if (lists.some((domain) => domain.startsWith("*."))) return "domains must not start with *.";
  const allowed = new Set(body.allow_list ?? []);
  if ((body.block_list ?? []).some((domain) => allowed.has(domain))) return "a domain cannot be in both allow_list and block_list";
  return null;
}

function domainCovers(entry: string, domain: string): boolean {
  return domain === entry || domain.endsWith(`.${entry}`);
}

function scheduleActive(schedule: ContentFilterSchedule, at: Date, timezone: string): boolean {
  if (schedule.mode === "ALWAYS") return true;
  if (schedule.mode === "EVERY_WEEK" && schedule.time_all_day) {
    return windowActive({ kind: "window", days: schedule.repeat_on_days.map((day) => CONTENT_DAYS.indexOf(day)), start: "00:00", end: "00:00", timezone }, at);
  }
  const days = schedule.mode === "EVERY_DAY" ? [0, 1, 2, 3, 4, 5, 6] : schedule.repeat_on_days.map((day) => CONTENT_DAYS.indexOf(day));
  return windowActive({ kind: "window", days, start: schedule.time_range_start ?? "00:00", end: schedule.time_range_end ?? "00:00", timezone }, at);
}

function page<T>(items: T[], offset: number, limit: number): UnifiPage<T> {
  const data = items.slice(offset, offset + limit);
  return { count: data.length, data, limit, offset, totalCount: items.length };
}

export function createMockUnifiState(partial: Partial<MockUnifiState> = {}): MockUnifiState {
  return {
    version: partial.version ?? "9.5.0",
    sites: partial.sites ?? [],
    siteLocation: partial.siteLocation ?? null,
    siteTimezone: partial.siteTimezone ?? null,
    networks: partial.networks ?? [],
    zones: partial.zones ?? [],
    wifiBroadcasts: partial.wifiBroadcasts ?? [],
    clients: partial.clients ?? [],
    siteDevices: partial.siteDevices ?? [],
    deviceStatistics: partial.deviceStatistics ?? new Map(),
    policies: partial.policies ?? [],
    ordering: partial.ordering ?? { beforeSystemDefined: [], afterSystemDefined: [] },
    networkClientIds: partial.networkClientIds ?? new Map(),
    dpiCategories: partial.dpiCategories ?? [],
    dpiApplications: partial.dpiApplications ?? [],
    contentPolicies: partial.contentPolicies ?? [],
    contentCategories: partial.contentCategories ?? [],
    signatureType: partial.signatureType ?? null,
    natRules: partial.natRules ?? [],
    contentDomainCategories: partial.contentDomainCategories ?? {},
    clock: partial.clock ?? (() => new Date()),
    contentWrites: partial.contentWrites ?? new Map(),
  };
}

export class MockUnifiClient implements UnifiClient {
  readonly calls: { method: string; path: string; body?: unknown }[] = [];
  /** Throw instead of creating. May inspect the write body. */
  createError?: Error | ((body: FirewallPolicyWrite) => Error | undefined);
  /** Persist the policy, then throw — interrupted create. */
  throwAfterCreate = false;

  constructor(readonly state: MockUnifiState) {}

  async getInfo(): Promise<ApplicationInfo> {
    this.record("GET", "/v1/info");
    return { applicationVersion: this.state.version };
  }

  async listSites(): Promise<SiteOverview[]> {
    this.record("GET", "/v1/sites");
    return [...this.state.sites];
  }

  async getSiteLocation(siteId: string): Promise<SiteLocation | null> {
    this.record("GET", "/stat/sites");
    return this.state.sites.some((site) => site.id === siteId) ? this.state.siteLocation : null;
  }

  async getSiteTimezone(siteId: string): Promise<string | null> {
    this.record("GET", "/get/setting/locale");
    return this.state.sites.some((site) => site.id === siteId) ? this.state.siteTimezone : null;
  }

  async listNetworks(siteId: string): Promise<NetworkOverview[]> {
    this.record("GET", `/v1/sites/${siteId}/networks`);
    return [...this.state.networks];
  }

  async getNetwork(siteId: string, networkId: string): Promise<NetworkDetails> {
    this.record("GET", `/v1/sites/${siteId}/networks/${networkId}`);
    const network = this.state.networks.find((item) => item.id === networkId);
    if (!network) throw notFound("GET", `/v1/sites/${siteId}/networks/${networkId}`);
    return network;
  }

  async getNetworkReferences(siteId: string, networkId: string): Promise<NetworkReferences> {
    this.record("GET", `/v1/sites/${siteId}/networks/${networkId}/references`);
    const ids = [...(this.state.networkClientIds.get(networkId) ?? [])];
    return {
      referenceResources: [
        {
          resourceType: "CLIENT",
          referenceCount: Math.max(ids.length, 1),
          references: ids.map((referenceId) => ({ referenceId })),
        },
      ],
    };
  }

  async listZones(siteId: string): Promise<FirewallZone[]> {
    this.record("GET", `/v1/sites/${siteId}/firewall/zones`);
    return [...this.state.zones];
  }

  async listWifiBroadcasts(siteId: string): Promise<WifiBroadcastOverview[]> {
    this.record("GET", `/v1/sites/${siteId}/wifi/broadcasts`);
    return this.state.wifiBroadcasts.map(({ id, name, type, enabled, network, securityConfiguration }) => ({ id, name, type, enabled, network, securityConfiguration }));
  }

  async getWifiBroadcast(siteId: string, wifiBroadcastId: string): Promise<WifiBroadcastDetails> {
    const path = `/v1/sites/${siteId}/wifi/broadcasts/${wifiBroadcastId}`;
    this.record("GET", path);
    const wifi = this.state.wifiBroadcasts.find((item) => item.id === wifiBroadcastId);
    if (!wifi) throw notFound("GET", path);
    return { ...wifi };
  }

  async listClients(siteId: string): Promise<ClientOverview[]> {
    this.record("GET", `/v1/sites/${siteId}/clients`);
    return [...this.state.clients];
  }

  async listSiteDevices(siteId: string): Promise<SiteDeviceOverview[]> {
    this.record("GET", `/v1/sites/${siteId}/devices`);
    return [...this.state.siteDevices];
  }

  async getDeviceStatistics(siteId: string, deviceId: string): Promise<DeviceLatestStatistics> {
    const path = `/v1/sites/${siteId}/devices/${deviceId}/statistics/latest`;
    this.record("GET", path);
    const statistics = this.state.deviceStatistics.get(deviceId);
    if (!statistics) throw notFound("GET", path);
    return { ...statistics };
  }

  async getClient(siteId: string, clientId: string): Promise<ClientOverview> {
    this.record("GET", `/v1/sites/${siteId}/clients/${clientId}`);
    const client = this.state.clients.find((item) => item.id === clientId);
    if (!client) throw notFound("GET", `/v1/sites/${siteId}/clients/${clientId}`);
    return client;
  }

  async listPolicies(siteId: string): Promise<FirewallPolicy[]> {
    this.record("GET", `/v1/sites/${siteId}/firewall/policies`);
    return [...this.state.policies];
  }

  async getPolicy(siteId: string, policyId: string): Promise<FirewallPolicy> {
    this.record("GET", `/v1/sites/${siteId}/firewall/policies/${policyId}`);
    const policy = this.state.policies.find((item) => item.id === policyId);
    if (!policy) throw notFound("GET", `/v1/sites/${siteId}/firewall/policies/${policyId}`);
    return policy;
  }

  async createPolicy(siteId: string, body: FirewallPolicyWrite): Promise<FirewallPolicy> {
    this.record("POST", `/v1/sites/${siteId}/firewall/policies`, body);
    const failure = typeof this.createError === "function" ? this.createError(body) : this.createError;
    if (failure) throw failure;
    const policy: FirewallPolicy = {
      ...body,
      id: randomUUID(),
      index: this.state.policies.length + 1,
      metadata: { origin: "USER_DEFINED" },
    };
    this.state.policies.push(policy);
    this.state.ordering.afterSystemDefined.push(policy.id);
    if (this.throwAfterCreate) throw new Error("interrupted after UniFi create");
    return policy;
  }

  async updatePolicy(siteId: string, policyId: string, body: FirewallPolicyWrite): Promise<FirewallPolicy> {
    this.record("PUT", `/v1/sites/${siteId}/firewall/policies/${policyId}`, body);
    const index = this.state.policies.findIndex((item) => item.id === policyId);
    if (index === -1) throw notFound("PUT", `/v1/sites/${siteId}/firewall/policies/${policyId}`);
    const current = this.state.policies[index]!;
    // PUT replaces the policy with the full write body; only server-owned fields carry over.
    const next: FirewallPolicy = { ...body, id: current.id, index: current.index, metadata: current.metadata };
    this.state.policies[index] = next;
    return next;
  }

  async deletePolicy(siteId: string, policyId: string): Promise<void> {
    this.record("DELETE", `/v1/sites/${siteId}/firewall/policies/${policyId}`);
    if (!this.state.policies.some((item) => item.id === policyId)) {
      throw notFound("DELETE", `/v1/sites/${siteId}/firewall/policies/${policyId}`);
    }
    this.state.policies = this.state.policies.filter((item) => item.id !== policyId);
    this.state.ordering.afterSystemDefined = this.state.ordering.afterSystemDefined.filter((id) => id !== policyId);
    this.state.ordering.beforeSystemDefined = this.state.ordering.beforeSystemDefined.filter((id) => id !== policyId);
  }

  async getPolicyOrdering(siteId: string, sourceFirewallZoneId?: string): Promise<PolicyOrdering> {
    this.record("GET", `/v1/sites/${siteId}/firewall/policies/ordering`);
    // The live console refuses an ordering read without a source zone.
    if (!sourceFirewallZoneId) {
      throw new UnifiHttpError(400, "GET", `/v1/sites/${siteId}/firewall/policies/ordering`, "sourceFirewallZoneId is required");
    }
    // Each source zone has its own ordering document, listing that zone's policies.
    const inZone = (id: string) =>
      this.state.policies.some((policy) => policy.id === id && policy.source.zoneId === sourceFirewallZoneId);
    return {
      afterSystemDefined: this.state.ordering.afterSystemDefined.filter(inZone),
      beforeSystemDefined: this.state.ordering.beforeSystemDefined.filter(inZone),
    };
  }

  async listDpiCategories(): Promise<DpiCatalogItem[]> {
    this.record("GET", "/v1/dpi/categories");
    return [...this.state.dpiCategories];
  }

  async listDpiApplications(): Promise<DpiCatalogItem[]> {
    this.record("GET", "/v1/dpi/applications");
    return [...this.state.dpiApplications];
  }

  async listContentCategories(siteId: string): Promise<string[]> {
    this.record("GET", `${this.contentBase(siteId)}/categories`);
    return [...this.state.contentCategories];
  }

  async listContentPolicies(siteId: string): Promise<ContentPolicy[]> {
    this.record("GET", this.contentBase(siteId));
    return this.state.contentPolicies.map((policy) => structuredClone(policy));
  }

  async createContentPolicy(siteId: string, body: ContentPolicyWrite): Promise<ContentPolicy> {
    const path = `${this.contentBase(siteId)}/create`;
    this.record("POST", path, body);
    const refusal = contentPolicyRefusal(body);
    if (refusal) throw new UnifiHttpError(400, "POST", path, refusal);
    const policy: ContentPolicy = { ...structuredClone(body), _id: randomUUID() };
    this.state.contentPolicies.push(policy);
    this.touchContent(policy);
    return structuredClone(policy);
  }

  async updateContentPolicy(siteId: string, policyId: string, body: ContentPolicyWrite): Promise<ContentPolicy> {
    const path = `${this.contentBase(siteId)}/${policyId}`;
    this.record("PUT", path, body);
    const index = this.state.contentPolicies.findIndex((item) => item._id === policyId);
    if (index === -1) throw notFound("PUT", path);
    const refusal = contentPolicyRefusal(body);
    if (refusal) throw new UnifiHttpError(400, "PUT", path, refusal);
    this.touchContent(this.state.contentPolicies[index]!);
    // Whole-object PUT: only `_id` carries over.
    const next: ContentPolicy = { ...structuredClone(body), _id: policyId };
    this.state.contentPolicies[index] = next;
    this.touchContent(next);
    return structuredClone(next);
  }

  async deleteContentPolicy(siteId: string, policyId: string): Promise<void> {
    const path = `${this.contentBase(siteId)}/${policyId}`;
    this.record("DELETE", path);
    const current = this.state.contentPolicies.find((item) => item._id === policyId);
    if (!current) throw notFound("DELETE", path);
    this.state.contentPolicies = this.state.contentPolicies.filter((item) => item._id !== policyId);
    this.touchContent(current);
  }

  async getGatewaySignatureType(siteId: string): Promise<string | null> {
    this.record("GET", "/stat/device");
    return this.state.sites.some((site) => site.id === siteId) ? this.state.signatureType : null;
  }

  async listNatRules(siteId: string): Promise<NatRule[]> {
    this.record("GET", `${this.privateBase(siteId)}/nat`);
    return this.state.natRules.map((rule) => ({ ...rule }));
  }

  /**
   * What the gateway's content filter answers a device (by MAC) looking up `domain` at `at`, as
   * tested on a console on 2026-12-08. A policy applies when it is enabled, names the device or its
   * network, and its schedule is in force in the console's time zone (overnight enforcement across
   * midnight is assumed: the console accepts such windows, but it was not observed).
   * Inside one policy its allow list beats its own categories and block list; a block from any
   * policy beats an allow from another. For `CONTENT_FILTER_GAP_MS` after a write that touches the
   * device's policies, its blocks lapse. A block answers `0.0.0.0` with TTL 3600.
   */
  resolve(mac: string, domain: string, at: Date = this.state.clock()): ContentAnswer {
    const name = domain.toLowerCase();
    const networks = this.networksOf(mac);
    const touched = [mac, ...networks.map((id) => `net:${id}`)].some((key) => {
      const written = this.state.contentWrites.get(key);
      return written !== undefined && at.getTime() >= written.getTime() && at.getTime() < written.getTime() + CONTENT_FILTER_GAP_MS;
    });
    if (touched) return { blocked: false };
    const timezone = this.state.siteTimezone ?? "UTC";
    const categories = this.categoriesOf(name);
    for (const policy of this.state.contentPolicies) {
      if (!policy.enabled) continue;
      if (!policy.client_macs.includes(mac) && !policy.network_ids.some((id) => networks.includes(id))) continue;
      if (!scheduleActive(policy.schedule, at, timezone)) continue;
      if (policy.allow_list.some((entry) => domainCovers(entry, name))) continue;
      if (policy.block_list.some((entry) => domainCovers(entry, name)) || policy.categories.some((key) => categories.includes(key))) {
        return { blocked: true, address: "0.0.0.0", ttl: 3600, policyId: policy._id };
      }
    }
    return { blocked: false };
  }

  private categoriesOf(domain: string): string[] {
    return Object.entries(this.state.contentDomainCategories)
      .filter(([entry]) => domainCovers(entry, domain))
      .flatMap(([, keys]) => keys);
  }

  private networksOf(mac: string): string[] {
    const client = this.state.clients.find((item) => item.macAddress?.toLowerCase() === mac.toLowerCase());
    if (!client) return [];
    return [...this.state.networkClientIds].filter(([, ids]) => ids.has(client.id)).map(([id]) => id);
  }

  private touchContent(policy: ContentPolicyWrite) {
    const at = this.state.clock();
    for (const mac of policy.client_macs) this.state.contentWrites.set(mac, at);
    for (const id of policy.network_ids) this.state.contentWrites.set(`net:${id}`, at);
  }

  private privateBase(siteId: string): string {
    const site = this.state.sites.find((item) => item.id === siteId);
    if (!site) throw notFound("GET", `/v1/sites/${siteId}`);
    return `/v2/api/site/${site.internalReference}`;
  }

  private contentBase(siteId: string): string {
    return `${this.privateBase(siteId)}/content-filtering`;
  }

  pageForTests<T>(items: T[], offset: number, limit = UNIFI_PAGE_LIMIT): UnifiPage<T> {
    return page(items, offset, limit);
  }

  private record(method: string, path: string, body?: unknown) {
    this.calls.push(body === undefined ? { method, path } : { method, path, body });
  }
}

/** What the Integration API answers for an id it does not have, as `HttpUnifiClient` surfaces it. */
function notFound(method: string, path: string): UnifiHttpError {
  return new UnifiHttpError(404, method, path, "Not Found");
}
