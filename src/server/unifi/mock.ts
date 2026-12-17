import { randomUUID } from "node:crypto";
import type { UnifiClient } from "./client";
import { UnifiHttpError } from "./errors";
import type {
  ApplicationInfo,
  ClientOverview,
  ContentFilterPolicy,
  ContentFilterWrite,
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
  /** Whether the gateway runs CyberSecure's signatures; null when its device list doesn't say. */
  cybersecure: boolean | null;
  /** The gateway refuses a content filter policy holding a CyberSecure category, as one without the subscription might. */
  refuseCyberSecureCategories: boolean;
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
  contentFilters: ContentFilterPolicy[];
};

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
    cybersecure: partial.cybersecure ?? null,
    refuseCyberSecureCategories: partial.refuseCyberSecureCategories ?? false,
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
    contentFilters: partial.contentFilters ?? [],
  };
}

export class MockUnifiClient implements UnifiClient {
  readonly calls: { method: string; path: string; body?: unknown }[] = [];
  /** Throw instead of creating. May inspect the write body. */
  createError?: Error | ((body: FirewallPolicyWrite) => Error | undefined);
  /** Persist the policy, then throw — interrupted create. */
  throwAfterCreate = false;
  /** When true, the next content filter create, update or delete clears it and fails. */
  failNextContentFilterWrite = false;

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

  async hasCyberSecure(siteId: string): Promise<boolean | null> {
    this.record("GET", "/stat/device");
    return this.state.sites.some((site) => site.id === siteId) ? this.state.cybersecure : null;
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

  async listContentFilters(_siteId: string): Promise<ContentFilterPolicy[]> {
    this.record("GET", CONTENT_FILTERS);
    return this.state.contentFilters.map((policy) => structuredClone(policy));
  }

  async createContentFilter(_siteId: string, body: ContentFilterWrite): Promise<ContentFilterPolicy> {
    const path = `${CONTENT_FILTERS}/create`;
    this.record("POST", path, body);
    this.refuseContentFilterWrite("POST", path, body);
    const policy: ContentFilterPolicy = { ...structuredClone(body), _id: randomUUID() };
    this.state.contentFilters.push(policy);
    return structuredClone(policy);
  }

  async updateContentFilter(_siteId: string, id: string, body: ContentFilterWrite): Promise<ContentFilterPolicy> {
    const path = `${CONTENT_FILTERS}/${encodeURIComponent(id)}`;
    this.record("PUT", path, body);
    this.refuseContentFilterWrite("PUT", path, body);
    const index = this.state.contentFilters.findIndex((policy) => policy._id === id);
    if (index === -1) throw notFound("PUT", path);
    const next: ContentFilterPolicy = { ...structuredClone(body), _id: id };
    this.state.contentFilters[index] = next;
    return structuredClone(next);
  }

  async deleteContentFilter(_siteId: string, id: string): Promise<void> {
    const path = `${CONTENT_FILTERS}/${encodeURIComponent(id)}`;
    this.record("DELETE", path);
    this.refuseContentFilterWrite("DELETE", path);
    if (!this.state.contentFilters.some((policy) => policy._id === id)) throw notFound("DELETE", path);
    this.state.contentFilters = this.state.contentFilters.filter((policy) => policy._id !== id);
  }

  pageForTests<T>(items: T[], offset: number, limit = UNIFI_PAGE_LIMIT): UnifiPage<T> {
    return page(items, offset, limit);
  }

  private refuseContentFilterWrite(method: string, path: string, body?: ContentFilterWrite) {
    if (this.failNextContentFilterWrite) {
      this.failNextContentFilterWrite = false;
      throw new UnifiHttpError(500, method, path, "The mock refused the write.");
    }
    if (body && body.categories.length === 0) throw new UnifiHttpError(400, method, path, "categories must not be empty");
    const refused = this.state.refuseCyberSecureCategories ? body?.categories.find((id) => id !== "FAMILY" && id !== "ADVERTISEMENT") : undefined;
    if (refused) throw new UnifiHttpError(400, method, path, `Category ${refused} needs CyberSecure.`);
  }

  private record(method: string, path: string, body?: unknown) {
    this.calls.push(body === undefined ? { method, path } : { method, path, body });
  }
}

/** The path the real client sends for content filtering, for the mock site’s reference. */
const CONTENT_FILTERS = "/site/default/content-filtering";

/** What the Integration API answers for an id it does not have, as `HttpUnifiClient` surfaces it. */
function notFound(method: string, path: string): UnifiHttpError {
  return new UnifiHttpError(404, method, path, "Not Found");
}
