import { resolveIntegrationBase } from "./base-url";
import { UnifiHttpError, UnifiNetworkError, UnifiTimeoutError } from "./errors";
import { collectPages } from "./paginate";
import { recordUnifiRequest } from "./request-meter";
import { UNIFI_PAGE_LIMIT } from "./types";
import type {
  ApplicationInfo,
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

export type UnifiClient = {
  getInfo(): Promise<ApplicationInfo>;
  listSites(): Promise<SiteOverview[]>;
  /**
   * Where the console's map puts the site, read only and best effort: null when the console has none
   * set, or this key can't read it. Never throws. A local key reads only the older Network API's site
   * list, which current consoles leave without a place (UniFi OS keeps it, out of a local key's reach);
   * a cloud key also reads the console's host record from Ubiquiti's Site Manager API.
   */
  getSiteLocation(siteId: string): Promise<SiteLocation | null>;
  /**
   * The console's time zone (IANA), read only and best effort: the older Network API's locale setting
   * for the site, else, with a cloud key, the console's host record. Null when neither says. Never throws.
   */
  getSiteTimezone(siteId: string): Promise<string | null>;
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
  /** The whole catalog: the gateway's `filter` takes an expression, never a search word. */
  listDpiCategories(): Promise<DpiCatalogItem[]>;
  listDpiApplications(): Promise<DpiCatalogItem[]>;
  /** Content filtering, on the console's private Network API for the site. */
  listContentCategories(siteId: string): Promise<string[]>;
  listContentPolicies(siteId: string): Promise<ContentPolicy[]>;
  createContentPolicy(siteId: string, body: ContentPolicyWrite): Promise<ContentPolicy>;
  /** Replaces the whole policy: PUT is not a merge, and pausing is `enabled: false` sent back whole. */
  updateContentPolicy(siteId: string, policyId: string, body: ContentPolicyWrite): Promise<ContentPolicy>;
  deleteContentPolicy(siteId: string, policyId: string): Promise<void>;
  /** The gateway's IPS signature (`ET`, `ETPRO`), read only and best effort: null when it can't be read. Never throws. */
  getGatewaySignatureType(siteId: string): Promise<string | null>;
  listNatRules(siteId: string): Promise<NatRule[]>;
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
  private readonly consoleId: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpUnifiClientOptions) {
    this.baseUrl = resolveIntegrationBase({ baseUrl: options.baseUrl, consoleId: options.consoleId });
    this.apiKey = options.apiKey;
    this.consoleId = options.consoleId?.trim() || undefined;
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
      const listed = await this.request<{ data?: unknown }>("GET", "/stat/sites", undefined, legacy).catch(() => null);
      const fromSite = siteLocationOf(listed, site.internalReference);
      if (fromSite || !this.consoleId) return fromSite;
      // UniFi OS keeps the place now ("Edit Location on Map" in the console's settings), which only
      // Ubiquiti's cloud shows a key: the host record's reported state, beside the connector.
      const host = await this.request<unknown>("GET", `/v1/hosts/${encodeURIComponent(this.consoleId)}`, undefined, SITE_MANAGER_BASE);
      return hostLocationOf(host);
    } catch {
      return null;
    }
  }

  async getSiteTimezone(siteId: string): Promise<string | null> {
    try {
      const site = (await this.listSites()).find((candidate) => candidate.id === siteId);
      if (!site) return null;
      const legacy = this.baseUrl.replace(/\/integration$/, "/api");
      const locale = await this.request<unknown>("GET", `/s/${encodeURIComponent(site.internalReference)}/get/setting/locale`, undefined, legacy).catch(() => null);
      const fromSite = siteTimezoneOf(locale);
      if (fromSite || !this.consoleId) return fromSite;
      const host = await this.request<unknown>("GET", `/v1/hosts/${encodeURIComponent(this.consoleId)}`, undefined, SITE_MANAGER_BASE);
      return hostTimezoneOf(host);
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

  async listDpiCategories(): Promise<DpiCatalogItem[]> {
    return this.paginate("/v1/dpi/categories");
  }

  async listDpiApplications(): Promise<DpiCatalogItem[]> {
    return this.paginate("/v1/dpi/applications");
  }

  async listContentCategories(siteId: string): Promise<string[]> {
    return this.request("GET", "/content-filtering/categories", undefined, await this.privateBase(siteId));
  }

  async listContentPolicies(siteId: string): Promise<ContentPolicy[]> {
    return this.request("GET", "/content-filtering", undefined, await this.privateBase(siteId));
  }

  async createContentPolicy(siteId: string, body: ContentPolicyWrite): Promise<ContentPolicy> {
    return this.request("POST", "/content-filtering/create", body, await this.privateBase(siteId));
  }

  async updateContentPolicy(siteId: string, policyId: string, body: ContentPolicyWrite): Promise<ContentPolicy> {
    return this.request("PUT", `/content-filtering/${encodeURIComponent(policyId)}`, body, await this.privateBase(siteId));
  }

  async deleteContentPolicy(siteId: string, policyId: string): Promise<void> {
    await this.request("DELETE", `/content-filtering/${encodeURIComponent(policyId)}`, undefined, await this.privateBase(siteId));
  }

  async getGatewaySignatureType(siteId: string): Promise<string | null> {
    try {
      const site = await this.siteOf(siteId);
      const legacy = this.baseUrl.replace(/\/integration$/, "/api");
      const devices = await this.request<{ data?: unknown }>("GET", `/s/${encodeURIComponent(site.internalReference)}/stat/device`, undefined, legacy);
      return signatureTypeOf(devices);
    } catch {
      return null;
    }
  }

  async listNatRules(siteId: string): Promise<NatRule[]> {
    return this.request("GET", "/nat", undefined, await this.privateBase(siteId));
  }

  private async siteOf(siteId: string): Promise<SiteOverview> {
    const site = (await this.listSites()).find((candidate) => candidate.id === siteId);
    if (!site) throw new UnifiHttpError(404, "GET", `/v1/sites/${siteId}`, "Not Found");
    return site;
  }

  /** The private Network API for a site: it takes the site's short name, never the official API's UUID. */
  private async privateBase(siteId: string): Promise<string> {
    const site = await this.siteOf(siteId);
    return `${this.baseUrl.replace(/\/integration$/, "/v2/api/site")}/${encodeURIComponent(site.internalReference)}`;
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

/** The IPS signature of the first device that reports one (the gateway), from the older API's device list. */
export function signatureTypeOf(devices: unknown): string | null {
  const rows = (devices as { data?: unknown } | null)?.data;
  if (!Array.isArray(rows)) return null;
  for (const row of rows) {
    const type = (row as { ids_ips_signature?: { signature_type?: unknown } } | null)?.ids_ips_signature?.signature_type;
    if (typeof type === "string" && type) return type;
  }
  return null;
}

/** Ubiquiti's Site Manager API, which a cloud key reaches; the connector to a console sits under it. */
const SITE_MANAGER_BASE = "https://api.ui.com";

/**
 * The console's map location from a Site Manager host record (`{data: {reportedState: {location:
 * {lat, long, radius}}}}`, as UniFi OS reports it); null when it isn't there or isn't a real place.
 * The radius is taken as metres, as the console's map draws it.
 */
export function hostLocationOf(host: unknown): SiteLocation | null {
  const data = (host as { data?: unknown } | null)?.data;
  const reported = (data as { reportedState?: unknown } | null | undefined)?.reportedState;
  const location = (reported as { location?: unknown } | null | undefined)?.location as Record<string, unknown> | null | undefined;
  if (!location || typeof location !== "object") return null;
  return siteLocationOf({ data: [{ name: "host", location_lat: location.lat, location_lng: location.long, location_accuracy: location.radius }] }, "host");
}

/** A real IANA time zone name, else null. */
function ianaZone(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value.trim() }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** The site's time zone from the older API's locale setting (`{data: [{key: "locale", timezone}]}`). */
export function siteTimezoneOf(locale: unknown): string | null {
  const rows = (locale as { data?: unknown } | null)?.data;
  if (!Array.isArray(rows)) return null;
  return ianaZone((rows.find((row) => (row as { key?: unknown } | null)?.key === "locale") as { timezone?: unknown } | undefined)?.timezone);
}

/** The console's time zone from a Site Manager host record (`{data: {reportedState: {timezone}}}`). */
export function hostTimezoneOf(host: unknown): string | null {
  const data = (host as { data?: unknown } | null)?.data;
  const reported = (data as { reportedState?: unknown } | null | undefined)?.reportedState;
  return ianaZone((reported as { timezone?: unknown } | null | undefined)?.timezone);
}

// One agent for the process, so requests reuse kept-alive connections instead of making the
// console negotiate TLS again for each one.
let insecureDispatcher: import("undici").Agent | undefined;

const insecureFetch: typeof fetch = async (input, init) => {
  const undici = await import("undici");
  const dispatcher = (insecureDispatcher ??= new undici.Agent({ connect: { rejectUnauthorized: false } }));
  return undici.fetch(String(input), { ...(init as object), dispatcher } as never) as unknown as Response;
};
