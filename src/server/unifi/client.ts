import { resolveIntegrationBase } from "./base-url";
import { UnifiHttpError, UnifiNetworkError, UnifiTimeoutError } from "./errors";
import { collectPages } from "./paginate";
import { recordUnifiRequest } from "./request-meter";
import { UNIFI_PAGE_LIMIT } from "./types";
import type {
  ApplicationInfo,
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

export type UnifiClient = {
  getInfo(): Promise<ApplicationInfo>;
  listSites(): Promise<SiteOverview[]>;
  /**
   * Where the console's map puts the site, read only and best effort: null when the console has none
   * set, or doesn't answer the older API with this key. Never throws.
   */
  getSiteLocation(siteId: string): Promise<SiteLocation | null>;
  listNetworks(siteId: string): Promise<NetworkOverview[]>;
  getNetwork(siteId: string, networkId: string): Promise<NetworkDetails>;
  getNetworkReferences(siteId: string, networkId: string): Promise<NetworkReferences>;
  listZones(siteId: string): Promise<FirewallZone[]>;
  listWifiBroadcasts(siteId: string): Promise<WifiBroadcastOverview[]>;
  getWifiBroadcast(siteId: string, wifiBroadcastId: string): Promise<WifiBroadcastDetails>;
  listClients(siteId: string, filter?: string): Promise<ClientOverview[]>;
  listSiteDevices(siteId: string): Promise<SiteDeviceOverview[]>;
  getDeviceStatistics(siteId: string, deviceId: string): Promise<DeviceLatestStatistics>;
  getClient(siteId: string, clientId: string): Promise<ClientOverview>;
  listPolicies(siteId: string): Promise<FirewallPolicy[]>;
  getPolicy(siteId: string, policyId: string): Promise<FirewallPolicy>;
  createPolicy(siteId: string, body: FirewallPolicyWrite): Promise<FirewallPolicy>;
  updatePolicy(siteId: string, policyId: string, body: FirewallPolicyWrite): Promise<FirewallPolicy>;
  deletePolicy(siteId: string, policyId: string): Promise<void>;
  getPolicyOrdering(siteId: string, sourceFirewallZoneId?: string): Promise<PolicyOrdering>;
  listDpiCategories(filter?: string): Promise<DpiCatalogItem[]>;
  listDpiApplications(filter?: string): Promise<DpiCatalogItem[]>;
};

export type HttpUnifiClientOptions = {
  apiKey: string;
  baseUrl?: string;
  consoleId?: string;
  timeoutMs?: number;
  tlsInsecure?: boolean;
  fetchImpl?: typeof fetch;
};

export function assertNotPolicyOrderingPut(method: string, path: string): void {
  if (method.toUpperCase() === "PUT" && path.includes("/firewall/policies/ordering")) {
    throw new Error("FamilyFi never reorders UniFi firewall policies.");
  }
}

function joinPath(base: string, path: string): string {
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

function withQuery(path: string, query: Record<string, string | number | undefined>): string {
  const dummy = new URL(path, "https://unifi.invalid");
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === "") continue;
    dummy.searchParams.set(key, String(value));
  }
  return `${dummy.pathname}${dummy.search}`;
}

export class HttpUnifiClient implements UnifiClient {
  readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpUnifiClientOptions) {
    this.baseUrl = resolveIntegrationBase({ baseUrl: options.baseUrl, consoleId: options.consoleId });
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.fetchImpl = options.fetchImpl ?? (options.tlsInsecure ? insecureFetch : fetch);
  }

  async getInfo(): Promise<ApplicationInfo> {
    return this.request("GET", "/v1/info");
  }

  async listSites(): Promise<SiteOverview[]> {
    return this.paginate("/v1/sites");
  }

  async getSiteLocation(siteId: string): Promise<SiteLocation | null> {
    try {
      const site = (await this.listSites()).find((candidate) => candidate.id === siteId);
      if (!site) return null;
      // The older Network API sits beside the official one on the same console, local or through the
      // cloud connector: `/proxy/network/api` for `/proxy/network/integration`.
      const legacy = this.baseUrl.replace(/\/integration$/, "/api");
      const listed = await this.request<{ data?: unknown }>("GET", "/stat/sites", undefined, legacy);
      return siteLocationOf(listed, site.internalReference);
    } catch {
      return null;
    }
  }

  async listNetworks(siteId: string): Promise<NetworkOverview[]> {
    return this.paginate(`/v1/sites/${siteId}/networks`);
  }

  async getNetwork(siteId: string, networkId: string): Promise<NetworkDetails> {
    return this.request("GET", `/v1/sites/${siteId}/networks/${networkId}`);
  }

  async getNetworkReferences(siteId: string, networkId: string): Promise<NetworkReferences> {
    return this.request("GET", `/v1/sites/${siteId}/networks/${networkId}/references`);
  }

  async listZones(siteId: string): Promise<FirewallZone[]> {
    return this.paginate(`/v1/sites/${siteId}/firewall/zones`);
  }

  async listWifiBroadcasts(siteId: string): Promise<WifiBroadcastOverview[]> {
    return this.paginate(`/v1/sites/${siteId}/wifi/broadcasts`);
  }

  async getWifiBroadcast(siteId: string, wifiBroadcastId: string): Promise<WifiBroadcastDetails> {
    return this.request("GET", `/v1/sites/${siteId}/wifi/broadcasts/${wifiBroadcastId}`);
  }

  async listClients(siteId: string, filter?: string): Promise<ClientOverview[]> {
    return this.paginate(`/v1/sites/${siteId}/clients`, filter);
  }

  async listSiteDevices(siteId: string): Promise<SiteDeviceOverview[]> {
    return this.paginate(`/v1/sites/${siteId}/devices`);
  }

  async getDeviceStatistics(siteId: string, deviceId: string): Promise<DeviceLatestStatistics> {
    return this.request("GET", `/v1/sites/${siteId}/devices/${deviceId}/statistics/latest`);
  }

  async getClient(siteId: string, clientId: string): Promise<ClientOverview> {
    return this.request("GET", `/v1/sites/${siteId}/clients/${clientId}`);
  }

  async listPolicies(siteId: string): Promise<FirewallPolicy[]> {
    return this.paginate(`/v1/sites/${siteId}/firewall/policies`);
  }

  async getPolicy(siteId: string, policyId: string): Promise<FirewallPolicy> {
    return this.request("GET", `/v1/sites/${siteId}/firewall/policies/${policyId}`);
  }

  async createPolicy(siteId: string, body: FirewallPolicyWrite): Promise<FirewallPolicy> {
    return this.request("POST", `/v1/sites/${siteId}/firewall/policies`, body);
  }

  async updatePolicy(siteId: string, policyId: string, body: FirewallPolicyWrite): Promise<FirewallPolicy> {
    return this.request("PUT", `/v1/sites/${siteId}/firewall/policies/${policyId}`, body);
  }

  async deletePolicy(siteId: string, policyId: string): Promise<void> {
    await this.request("DELETE", `/v1/sites/${siteId}/firewall/policies/${policyId}`);
  }

  async getPolicyOrdering(siteId: string, sourceFirewallZoneId?: string): Promise<PolicyOrdering> {
    return this.request(
      "GET",
      withQuery(`/v1/sites/${siteId}/firewall/policies/ordering`, {
        sourceFirewallZoneId,
      }),
    );
  }

  async listDpiCategories(filter?: string): Promise<DpiCatalogItem[]> {
    return this.paginate("/v1/dpi/categories", filter);
  }

  async listDpiApplications(filter?: string): Promise<DpiCatalogItem[]> {
    return this.paginate("/v1/dpi/applications", filter);
  }

  private async paginate<T>(path: string, filter?: string): Promise<T[]> {
    return collectPages((offset, limit) =>
      this.request<UnifiPage<T>>("GET", withQuery(path, { offset, limit, filter })),
    );
  }

  private async request<T>(method: string, path: string, body?: unknown, base: string = this.baseUrl): Promise<T> {
    assertNotPolicyOrderingPut(method, path);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const started = performance.now();
    let ok = false;
    try {
      const init: RequestInit = {
        method,
        headers: {
          Accept: "application/json",
          "X-API-KEY": this.apiKey,
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        signal: controller.signal,
        body: body === undefined ? undefined : JSON.stringify(body),
      };
      const response = await this.fetchImpl(joinPath(base, path), init);
      const text = await response.text();
      if (!response.ok) {
        throw new UnifiHttpError(response.status, method, path, text.slice(0, 2000));
      }
      ok = true;
      if (!text) return undefined as T;
      return JSON.parse(text) as T;
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new UnifiTimeoutError(method, path);
      }
      if (error instanceof Error && error.cause) {
        throw new UnifiNetworkError(`UniFi ${method} ${path} failed: ${error.message} (${String(error.cause)})`, { cause: error });
      }
      throw error;
    } finally {
      clearTimeout(timer);
      recordUnifiRequest(method, path, performance.now() - started, ok);
    }
  }
}

export const defaultPageLimit = UNIFI_PAGE_LIMIT;

/**
 * The site's map location from the older API's site list (`{data: [{name, location_lat, location_lng,
 * location_accuracy}]}`), by the site's short name (the official API's `internalReference`); null
 * when it isn't there, isn't a real place, or is the 0, 0 a console reports with no location set.
 */
export function siteLocationOf(listed: unknown, siteName: string): SiteLocation | null {
  const sites = (listed as { data?: unknown } | null)?.data;
  if (!Array.isArray(sites)) return null;
  const site = sites.find((candidate) => (candidate as { name?: unknown } | null)?.name === siteName) as Record<string, unknown> | undefined;
  if (!site) return null;
  const latitude = Number(site.location_lat);
  const longitude = Number(site.location_lng);
  if (site.location_lat == null || site.location_lng == null || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || (latitude === 0 && longitude === 0)) return null;
  const accuracy = Number(site.location_accuracy);
  return { latitude, longitude, accuracyMeters: Number.isFinite(accuracy) && accuracy > 0 ? accuracy : 0 };
}

// One agent for the process, so requests reuse kept-alive connections instead of making the
// console negotiate TLS again for each one.
let insecureDispatcher: import("undici").Agent | undefined;

const insecureFetch: typeof fetch = async (input, init) => {
  const undici = await import("undici");
  const dispatcher = (insecureDispatcher ??= new undici.Agent({ connect: { rejectUnauthorized: false } }));
  return undici.fetch(String(input), { ...(init as object), dispatcher } as never) as unknown as Response;
};
