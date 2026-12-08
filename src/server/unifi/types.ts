export const UNIFI_PAGE_LIMIT = 200;
export { FAMILYFI_POLICY_PREFIX } from "@/lib/policy-names";
export const UNIFI_API_VERSION = "10.4.57";

export type UnifiPage<T> = {
  count: number;
  data: T[];
  limit: number;
  offset: number;
  totalCount: number;
};

export type ApplicationInfo = {
  applicationVersion: string;
};

export type SiteOverview = {
  id: string;
  internalReference: string;
  name: string;
};

/**
 * Where the console's map says a site is ("Edit Location on Map"), from the older Network API's site
 * list (`GET /proxy/network/api/stat/sites`: `location_lat`, `location_lng`, `location_accuracy`),
 * which the official API doesn't carry. `accuracyMeters` is 0 when the console gives none.
 */
export type SiteLocation = {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
};

export type NetworkOverview = {
  id: string;
  name: string;
  default: boolean;
  enabled: boolean;
  management: string;
  vlanId: number;
  zoneId?: string;
};

export type GatewayIpv4Configuration = {
  hostIpAddress: string;
  prefixLength: number;
  additionalHostIpSubnets?: string[];
  dhcpConfiguration?: {
    mode: "SERVER" | "RELAY" | string;
    dnsServerIpAddressesOverride?: string[] | null;
  } | null;
};

export type NetworkDetails = NetworkOverview & {
  /** Set by FamilyFi when the network's own read failed and only its overview is known. */
  detailsUnread?: boolean;
  internetAccessEnabled?: boolean;
  /** Whether the gateway forwards mDNS into and out of this network; absent on networks it does not manage. */
  mdnsForwardingEnabled?: boolean;
  ipv4Configuration?: GatewayIpv4Configuration;
  ipv6Configuration?: {
    additionalHostIpSubnets?: string[];
  };
};

export type NetworkReferenceResource = {
  resourceType: string;
  referenceCount: number;
  references?: { referenceId: string }[];
};

export type NetworkReferences = {
  referenceResources: NetworkReferenceResource[];
};

/** `GET /v1/sites/{siteId}/wifi/broadcasts`: one Wi-Fi network (SSID). */
export type WifiBroadcastOverview = {
  id: string;
  name: string;
  type: "STANDARD" | "IOT_OPTIMIZED" | string;
  enabled: boolean;
  /** The network it carries: `NATIVE` is the default network, `SPECIFIC` names one. */
  network?: { type: "NATIVE" } | { type: "SPECIFIC"; networkId: string } | { type: string; networkId?: string };
  securityConfiguration: { type: string };
};

/** `GET /v1/sites/{siteId}/wifi/broadcasts/{id}`; only the fields the checkup reads. */
export type WifiBroadcastDetails = WifiBroadcastOverview & {
  multicastToUnicastConversionEnabled: boolean;
  clientIsolationEnabled: boolean;
  /** 2.4, 5 and 6; standard broadcasts only. */
  broadcastingFrequenciesGHz?: number[];
};

export type FirewallZone = {
  id: string;
  name: string;
  networkIds: string[];
};

export type ClientOverview = {
  id: string;
  name: string;
  type: string;
  ipAddress?: string;
  macAddress?: string;
  connectedAt?: string;
  uplinkDeviceId?: string;
};

export type SiteDeviceOverview = {
  id: string;
  name: string;
  model?: string;
  state?: string;
  /** The address the console knows the device by. */
  ipAddress?: string;
  /** What the device does on the site: `gateway`, `switching`, `accessPoint`. */
  features?: string[];
};

/** `GET /v1/sites/{siteId}/devices/{deviceId}/statistics/latest`; the API omits what a device does not report. */
export type DeviceLatestStatistics = {
  uptimeSec?: number;
  lastHeartbeatAt?: string;
  loadAverage1Min?: number;
  loadAverage5Min?: number;
  loadAverage15Min?: number;
  cpuUtilizationPct?: number;
  memoryUtilizationPct?: number;
};

export type FirewallPolicyAction = {
  type: "ALLOW" | "BLOCK" | "REJECT" | string;
};

export type MacAddressFilter = {
  macAddresses: string[];
};

export type NetworkFilter = {
  matchOpposite: boolean;
  networkIds: string[];
};

export type SourceTrafficFilter = {
  type: string;
  macAddressFilter?: MacAddressFilter;
  networkFilter?: NetworkFilter;
};

export type ApplicationCategoryFilter = {
  applicationCategoryIds: number[];
};

export type ApplicationFilter = {
  applicationIds: number[];
};

export type DomainFilter = {
  type: "DOMAINS";
  domains: string[];
};

export type PortFilter = {
  type: "PORTS";
  matchOpposite: boolean;
  items: { type: "PORT_NUMBER"; value: number }[];
};

export type IpAddressFilter = {
  type: "IP_ADDRESSES";
  matchOpposite: boolean;
  items: { type: "IP_ADDRESS" | "SUBNET"; value: string }[];
};

/** ISO 3166-1 alpha-2 codes the gateway matches destination addresses against. */
export type RegionFilter = {
  regions: string[];
};

/** Destination traffic filter — internet (zone only), DPI APPLICATION_*, DOMAIN, PORT, IP_ADDRESS or REGION shapes. */
export type DestinationTrafficFilter =
  | {
      type: "PORT";
      portFilter: PortFilter;
    }
  | {
      type: "IP_ADDRESS";
      ipAddressFilter: IpAddressFilter;
      portFilter?: PortFilter;
    }
  | {
      type: "APPLICATION_CATEGORY";
      applicationCategoryFilter: ApplicationCategoryFilter;
      portFilter?: unknown;
    }
  | {
      type: "APPLICATION";
      applicationFilter: ApplicationFilter;
      portFilter?: unknown;
    }
  | {
      type: "DOMAIN";
      domainFilter: DomainFilter;
      portFilter?: unknown;
    }
  | {
      type: "REGION";
      regionFilter: RegionFilter;
      portFilter?: unknown;
    }
  | {
      type: string;
      macAddressFilter?: MacAddressFilter;
      applicationCategoryFilter?: ApplicationCategoryFilter;
      applicationFilter?: ApplicationFilter;
      portFilter?: unknown;
    };

export type FirewallPolicySourceEndpoint = {
  zoneId: string;
  trafficFilter?: SourceTrafficFilter;
};

export type FirewallPolicyDestinationEndpoint = {
  zoneId: string;
  trafficFilter?: DestinationTrafficFilter;
};

/** @deprecated Prefer source/destination-specific endpoint types. */
export type FirewallPolicyEndpoint = FirewallPolicySourceEndpoint | FirewallPolicyDestinationEndpoint;

export type DpiCatalogItem = {
  id: number;
  name: string;
};

export type IpProtocolScope = {
  ipVersion: "IPV4" | "IPV6" | "IPV4_AND_IPV6" | string;
  protocolFilter?: unknown;
};

export type UnifiWeekday =
  | "SUNDAY"
  | "MONDAY"
  | "TUESDAY"
  | "WEDNESDAY"
  | "THURSDAY"
  | "FRIDAY"
  | "SATURDAY";

export type UnifiScheduleTime = {
  startTime: string;
  stopTime: string;
};

export type UnifiFirewallSchedule =
  | { mode: "EVERY_DAY"; timeFilter: UnifiScheduleTime }
  | { mode: "EVERY_WEEK"; repeatOnDays: UnifiWeekday[]; timeFilter: UnifiScheduleTime };

export type FirewallPolicyWrite = {
  name: string;
  description?: string;
  enabled: boolean;
  loggingEnabled: boolean;
  action: FirewallPolicyAction;
  ipProtocolScope: IpProtocolScope;
  source: FirewallPolicySourceEndpoint;
  destination: FirewallPolicyDestinationEndpoint;
  connectionStateFilter?: string[];
  ipsecFilter?: string;
  schedule?: UnifiFirewallSchedule | null;
};

export type FirewallPolicy = FirewallPolicyWrite & {
  id: string;
  index: number;
  metadata: { origin: string };
};

export type PolicyOrdering = {
  afterSystemDefined: string[];
  beforeSystemDefined: string[];
};

export type ClientZoneMapping = {
  clientId: string;
  macAddress: string;
  ipAddress: string | null;
  networkId: string | null;
  sourceZoneId: string | null;
  method: "network-reference" | "ipv4-subnet" | "unresolved";
};

/**
 * Content filtering lives on the console's private Network API
 * (`/proxy/network/v2/api/site/{internalReference}/content-filtering`), not the Integration API.
 * Field names, routes and refusals are as recorded on a console (Network 11.1.61, 2026-12-08).
 */
export type ContentFilterDay = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

/** Times are "HH:MM" in the console's time zone; an end at or before the start runs overnight. */
export type ContentFilterSchedule =
  | { mode: "ALWAYS" }
  | { mode: "EVERY_DAY"; time_range_start: string; time_range_end: string }
  | { mode: "EVERY_WEEK"; repeat_on_days: ContentFilterDay[]; time_all_day: boolean; time_range_start?: string; time_range_end?: string };

export type ContentPolicyWrite = {
  name: string;
  enabled: boolean;
  client_macs: string[];
  network_ids: string[];
  categories: string[];
  allow_list: string[];
  block_list: string[];
  safe_search: ("GOOGLE" | "BING" | "YOUTUBE")[];
  schedule: ContentFilterSchedule;
};

/** A saved policy: the write plus its UUID `_id`; the server adds nothing else. */
export type ContentPolicy = ContentPolicyWrite & { _id: string };

/** `GET /proxy/network/v2/api/site/{site}/nat`: the fields FamilyFi reads from a NAT rule. */
export type NatRule = {
  _id: string;
  enabled: boolean;
  type: "DNAT" | "SNAT" | string;
  description?: string;
  in_interface?: string;
  destination_filter?: { port?: string };
  ip_address?: string;
  port?: string;
};
