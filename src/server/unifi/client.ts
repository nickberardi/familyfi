import { resolveIntegrationBase } from "./base-url";
import { UnifiConfigError, UnifiHttpError, UnifiNetworkError, UnifiTimeoutError } from "./errors";
import { collectPages } from "./paginate";
import { recordUnifiRequest } from "./request-meter";
import { UNIFI_PAGE_LIMIT } from "./types";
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
  /** Whether the gateway runs CyberSecure's signatures; null when it can't be read. Never throws. */
  hasCyberSecure(siteId: string): Promise<boolean | null>;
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
  /** Content filtering policies, on the private Network API beside the official one. */
  listContentFilters(siteId: string): Promise<ContentFilterPolicy[]>;
  createContentFilter(siteId: string, body: ContentFilterWrite): Promise<ContentFilterPolicy>;
  updateContentFilter(siteId: string, id: string, body: ContentFilterWrite): Promise<ContentFilterPolicy>;
  deleteContentFilter(siteId: string, id: string): Promise<void>;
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

/** The private Network API sits beside the official one: `/proxy/network/v2/api`. */
function privateBase(baseUrl: string): string {
  return baseUrl.replace(/\/integration$/, "/v2/api");
}

export class HttpUnifiClient implements UnifiClient {
  readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly consoleId: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  /** Each site's `internalReference`, by site id, for the private Network API's paths. */
  private readonly siteReferences = new Map<string, string>();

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

  /**
   * Whether the gateway runs CyberSecure's threat signatures (`ETPRO`), from the older Network
   * API's device list. Reads only that one field and never logs the body. Null when it can't be
   * read. Every console lists CyberSecure's categories, so this is the only sign of a subscription.
   * Through Cloud console ID the older API isn't reachable this way, so a cloud connection is always null.
   */
  async hasCyberSecure(siteId: string): Promise<boolean | null> {
    try {
      const site = (await this.listSites()).find((candidate) => candidate.id === siteId);
      if (!site) return null;
      const legacy = this.baseUrl.replace(/\/integration$/, "/api");
      const listed = await this.request<{ data?: unknown }>("GET", `/s/${encodeURIComponent(site.internalReference)}/stat/device`, undefined, legacy);
      return cyberSecureSignatures(listed);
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

  async listContentFilters(siteId: string): Promise<ContentFilterPolicy[]> {
    return this.request("GET", await this.contentFilterPath(siteId), undefined, privateBase(this.baseUrl));
  }

  async createContentFilter(siteId: string, body: ContentFilterWrite): Promise<ContentFilterPolicy> {
    return this.request("POST", `${await this.contentFilterPath(siteId)}/create`, body, privateBase(this.baseUrl));
  }

  async updateContentFilter(siteId: string, id: string, body: ContentFilterWrite): Promise<ContentFilterPolicy> {
    return this.request("PUT", `${await this.contentFilterPath(siteId)}/${encodeURIComponent(id)}`, body, privateBase(this.baseUrl));
  }

  async deleteContentFilter(siteId: string, id: string): Promise<void> {
    await this.request("DELETE", `${await this.contentFilterPath(siteId)}/${encodeURIComponent(id)}`, undefined, privateBase(this.baseUrl));
  }

  private async contentFilterPath(siteId: string): Promise<string> {
    let reference = this.siteReferences.get(siteId);
    if (!reference) {
      const site = (await this.listSites()).find((candidate) => candidate.id === siteId);
      if (!site) throw new UnifiConfigError("The UniFi site was not found.");
      reference = site.internalReference;
      this.siteReferences.set(siteId, reference);
    }
    return `/site/${encodeURIComponent(reference)}/content-filtering`;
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

/** Whether any gateway in an older-API device list runs CyberSecure's signatures. Null when none says. */
export function cyberSecureSignatures(listed: { data?: unknown } | null): boolean | null {
  const devices = Array.isArray(listed?.data) ? listed.data : [];
  const types = devices.flatMap((device) => {
    const signature = (device as { ids_ips_signature?: { signature_type?: unknown } } | null)?.ids_ips_signature;
    return typeof signature?.signature_type === "string" ? [signature.signature_type] : [];
  });
  return types.length === 0 ? null : types.includes("ETPRO");
}
