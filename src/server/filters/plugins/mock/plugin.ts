/**
 * FamilyFi's mock content filter plugin: a small plugin over the mock UniFi gateway's content
 * filter, and the worked example for plugin authors. It holds one content policy per entry (one
 * object per rule per group), passes windows and the off state through to the gateway, and refuses
 * by name whatever it can't hold. `createMockPluginFixture` is what it hands the conformance suite:
 * the simulated service, its test targets, and the levers the cases pull.
 *
 * Every MAC, network and domain here is made up: locally administered MACs and `.example` names.
 */

import { UNIFI_CONTENT_FILTER_CONTRACT } from "../../../unifi/contract-cases";
import { createFixtureUnifiState, DEV_MOCK_CONTENT_DOMAINS } from "../../../unifi/dev-mock";
import { UnifiHttpError, UnifiNetworkError } from "../../../unifi/errors";
import { createMockUnifiState, MockUnifiClient } from "../../../unifi/mock";
import type { UnifiClient } from "../../../unifi/client";
import { contentFilteringProvider, declarationOf } from "../../adapters";
import type { Declaration, PluginV2 } from "../../../plugins/interface";
import { activeMockProfile, DEFAULT_MOCK_PROFILE, mockContentCapabilities, mockDeclarations, mockProfile, type MockProfile } from "./profiles";
import { MockDiscovery } from "./discovery";
import { MockHealth } from "./health";
import { MockNetworkBlocking, type MockClock } from "./network-blocking";
import type { devMockHousehold } from "../../../unifi/dev-mock";
import type { ContentFilterDay, ContentFilterSchedule, ContentPolicy, ContentPolicyWrite } from "../../../unifi/types";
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
  Unsupported,
} from "../../plugin";
import type { FaultKind, PluginFixture } from "../../conformance/harness";

export const MOCK_PLUGIN_ID = "familyfi.mock";
const KIND = "unifi.content_policy";
/** The most sites the mock plugin puts in one list; a bigger rule is refused by name, never cut. */
export const MOCK_PLUGIN_MAX_SITES = 100;

const SITES_REQUIRE = {
  anyOf: ["FAMILY", "ADVERTISEMENT"],
  default: "FAMILY",
  why: "On this gateway, websites need basic filtering or ad blocking turned on in the same rule.",
} as const;

const CATALOG: readonly CatalogItem[] = [
  { key: "FAMILY", area: "parental", name: "Adult content", sensitive: true },
  { key: "GAMBLING", area: "parental", name: "Gambling" },
  { key: "ADVERTISEMENT", area: "privacy", name: "Ads" },
  { key: "MALWARE", area: "security", name: "Malware" },
  { key: "sites.deny", area: "websites", name: "Always block", requires: SITES_REQUIRE },
  { key: "sites.allow", area: "websites", name: "Always allow", requires: SITES_REQUIRE },
];

const CATEGORY_KEYS = new Set(CATALOG.filter((item) => item.area !== "websites").map((item) => item.key));
const DAYS: ContentFilterDay[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** What the mock filter declares under the default profile; the declared limits read a profile without starting the filter. */
export const MOCK_CAPABILITIES: Capabilities = mockContentCapabilities(mockProfile(DEFAULT_MOCK_PROFILE))!;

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

function toObject(policy: ContentPolicy): FilterObject {
  const { _id, ...body } = policy;
  return { id: _id, kind: KIND, name: policy.name, body };
}

export type MockPluginOptions = {
  /** The simulated gateway: enforcement (`resolve`) for `explain`. */
  gateway: MockUnifiClient;
  /** The API the plugin calls; the gateway itself unless a test puts faults in between. */
  api?: UnifiClient;
  siteId: string;
  /** The console's time zone: a window in any other zone is refused, never shifted. */
  timezone: string;
  /** Features to declare unsupported, so a test can see the suite skip them and `plan()` refuse them by name. */
  unsupported?: readonly Unsupported[];
  /** The setup profile whose content filtering limits it declares: the process's active one, or `unifi-like`. */
  profile?: MockProfile;
};

export class MockContentFilterPlugin implements RuleFilterPlugin {
  readonly id = MOCK_PLUGIN_ID;
  readonly interfaceVersion = 1 as const;
  readonly capabilities: Capabilities;
  readonly settings = { fields: [] };
  private readonly api: UnifiClient;
  /** Catalog keys the gateway offers, as `catalog()` last read them. */
  private offered = new Set(CATALOG.map((item) => item.key));
  /** The objects this plugin created or was handed to update, and the entries each holds. */
  private readonly own = new Map<string, string[]>();

  private readonly profile: MockProfile;

  constructor(private readonly options: MockPluginOptions) {
    this.api = options.api ?? options.gateway;
    this.profile = options.profile ?? activeMockProfile() ?? mockProfile(DEFAULT_MOCK_PROFILE);
    const capabilities = mockContentCapabilities(this.profile) ?? MOCK_CAPABILITIES;
    this.capabilities = { ...capabilities, unsupported: options.unsupported ?? capabilities.unsupported };
  }

  /**
   * The plugin as interface version 2 (issue 618): a content filtering provider over name entries,
   * which plans each set of them as the entry it was, so every object keeps its key. It declares the
   * profile's targets and DNS endpoint.
   */
  v2(): PluginV2 {
    const content = this.profile.contentFiltering;
    const declaration = declarationOf(this.capabilities);
    const declared = content ? { ...declaration, targets: content.targets, dnsSteering: content.dnsEndpoint ? ("can_be_steered" as const) : ("none" as const) } : declaration;
    return { id: this.id, interfaceVersion: 2, settings: this.settings, declarations: { content_filtering: declared }, providers: { content_filtering: contentFilteringProvider(this) } };
  }

  plan(entries: FilterEntry[]): { policies: PlannedPolicy[]; refused: Refusal[] } {
    const policies: PlannedPolicy[] = [];
    const refused: Refusal[] = [];
    for (const entry of entries) {
      const refuse = (code: Refusal["code"], text: string, pick?: string) => refused.push({ entryKey: entry.key, code, text, ...(pick ? { pick } : {}) });
      if (entry.schedule.kind === "window" && entry.schedule.timezone !== this.options.timezone) {
        refuse("unsupported", `The gateway runs schedules in ${this.options.timezone}, not ${entry.schedule.timezone}.`);
        continue;
      }
      const unsupported = this.capabilities.unsupported;
      const deny = unsupported.includes("sites.deny") ? [] : (entry.what.sites?.deny ?? []);
      const allow = unsupported.includes("sites.allow") ? [] : (entry.what.sites?.allow ?? []);
      for (const pick of ["sites.deny", "sites.allow"] as const) {
        const list = pick === "sites.deny" ? entry.what.sites?.deny : entry.what.sites?.allow;
        if (list?.length && unsupported.includes(pick)) refuse("unsupported", `This service can't hold ${pick === "sites.deny" ? "blocked" : "allowed"} websites.`, pick);
      }
      if (deny.length > MOCK_PLUGIN_MAX_SITES || allow.length > MOCK_PLUGIN_MAX_SITES) {
        refuse("too_large", `A rule can hold up to ${MOCK_PLUGIN_MAX_SITES} websites in each list on this gateway.`);
        continue;
      }
      const categories: string[] = [];
      for (const pick of entry.what.picks) {
        if (CATEGORY_KEYS.has(pick) && this.offered.has(pick)) categories.push(pick);
        else refuse("unknown_pick", `The gateway doesn't offer ${pick}.`, pick);
      }
      const satisfied = SITES_REQUIRE.anyOf.some((key) => categories.includes(key));
      const sites = { deny: satisfied ? deny : [], allow: satisfied ? allow : [] };
      if (!satisfied) {
        if (deny.length) refuse("requires", SITES_REQUIRE.why, "sites.deny");
        if (allow.length) refuse("requires", SITES_REQUIRE.why, "sites.allow");
      }
      if (!categories.length) continue;
      const devices = entry.group.devices.map((device) => device.mac);
      if (!devices.length && !entry.group.networkIds.length) continue;
      const body: ContentPolicyWrite = {
        name: entry.name.slice(0, 64) || entry.key.slice(0, 64),
        enabled: entry.state === "on",
        client_macs: sortedUnique(devices),
        network_ids: [...new Set(entry.group.networkIds)].sort(),
        categories: [...new Set(categories)].sort(),
        allow_list: sortedUnique(sites.allow),
        block_list: sortedUnique(sites.deny),
        safe_search: [],
        schedule: toSchedule(entry),
      };
      // UniFi content policies have no description, so `serviceText` has nowhere to go.
      policies.push({ key: entry.key, entryKeys: [entry.key], kind: KIND, name: body.name, body, owned: Object.keys(body), reason: entry.reason });
    }
    policies.sort((a, b) => a.key.localeCompare(b.key));
    return { policies, refused };
  }

  async status(): Promise<ServiceStatus> {
    try {
      await this.api.listContentPolicies(this.options.siteId);
    } catch (error) {
      return statusOf(error);
    }
    const signature = await this.api.getGatewaySignatureType(this.options.siteId);
    return signature === "ETPRO" ? { kind: "ok" } : { kind: "ok", limits: [{ kind: "tier", text: "Only basic filtering and ad blocking: enhanced categories need CyberSecure." }] };
  }

  async observe(group: GroupRef): Promise<"observed" | "not_observed" | "unknown"> {
    let clients;
    try {
      clients = await this.api.listClients(this.options.siteId);
    } catch {
      return "unknown";
    }
    const known = new Set(clients.map((client) => client.macAddress?.toLowerCase()).filter(Boolean));
    if (!group.devices.length) return group.networkIds.length ? "observed" : "unknown";
    return group.devices.every((device) => known.has(device.mac.toLowerCase())) ? "observed" : "not_observed";
  }

  async catalog(): Promise<CatalogItem[]> {
    const keys = new Set(await this.api.listContentCategories(this.options.siteId));
    const unsupported: readonly string[] = this.capabilities.unsupported;
    const items = CATALOG.filter((item) => (item.area === "websites" || keys.has(item.key)) && !unsupported.includes(item.key));
    this.offered = new Set(items.map((item) => item.key));
    return items.map((item) => ({ ...item }));
  }

  manage(place: ManagePlace): ManageLink | null {
    return place === "home" ? { url: "https://127.0.0.1/network/default/settings/security", label: "Content filtering on the mock gateway" } : null;
  }

  async list(): Promise<FilterObject[]> {
    return (await this.api.listContentPolicies(this.options.siteId)).map(toObject);
  }

  async create(policy: PlannedPolicy): Promise<FilterObject> {
    const created = await this.api.createContentPolicy(this.options.siteId, policy.body as ContentPolicyWrite);
    this.own.set(created._id, policy.entryKeys);
    return toObject(created);
  }

  async update(id: string, policy: PlannedPolicy): Promise<FilterObject> {
    const updated = await this.api.updateContentPolicy(this.options.siteId, id, policy.body as ContentPolicyWrite);
    this.own.set(id, policy.entryKeys);
    return toObject(updated);
  }

  async remove(id: string): Promise<void> {
    try {
      await this.api.deleteContentPolicy(this.options.siteId, id);
    } catch (error) {
      // Already gone is what removing wanted.
      if (!(error instanceof UnifiHttpError && error.status === 404)) throw error;
    }
    this.own.delete(id);
  }

  async deregister(): Promise<void> {
    const present = new Set((await this.list()).map((object) => object.id));
    for (const id of [...this.own.keys()]) {
      if (present.has(id)) await this.remove(id);
      else this.own.delete(id);
    }
  }

  async explain(device: DeviceRef, target: string): Promise<{ entryKey: string } | null> {
    const answer = this.options.gateway.resolve(device.mac, target);
    if (!answer.blocked) return null;
    const entryKey = this.own.get(answer.policyId)?.[0];
    return entryKey ? { entryKey } : null;
  }
}

function statusOf(error: unknown): ServiceStatus {
  if (error instanceof UnifiHttpError && (error.status === 401 || error.status === 403)) return { kind: "not_authorised", text: "The gateway refused the key." };
  if (error instanceof UnifiHttpError && error.status === 429) return { kind: "rate_limited", text: "The gateway asked FamilyFi to slow down." };
  return { kind: "unreachable", text: "FamilyFi couldn't reach the gateway." };
}

const SITE_ID = "11111111-1111-4111-8111-111111111111";
const NETWORK_ID = "22222222-2222-4222-8222-2222222222f1";
const HOME_NETWORK_ID = "22222222-2222-4222-8222-2222222222f0";
const TIMEZONE = "America/New_York";

const device = (n: number): DeviceRef => ({ id: `device-${n}`, mac: `02:00:00:00:10:0${n}` });

/** What another plugin over the mock gateway (the UniFi plugin) is built from, in place of the mock plugin. */
export type MockGatewayPluginDeps = { gateway: MockUnifiClient; api: UnifiClient; siteId: string; timezone: string };

/**
 * The mock plugin on a fresh mock gateway, with its targets and the levers the suite pulls. With
 * `plugin`, another plugin runs over the same gateway and levers; `signatureType` sets the
 * gateway's tier (without CyberSecure, `ET`, by default).
 */
export function createMockPluginFixture(
  start = new Date("2027-01-12T17:00:00Z"),
  options: { unsupported?: readonly Unsupported[]; plugin?: (deps: MockGatewayPluginDeps) => RuleFilterPlugin; signatureType?: string; profile?: MockProfile } = {},
): PluginFixture {
  let now = start;
  const [kidsA, kidsB, teen, onNetwork, unknown] = [device(1), device(2), device(3), device(4), device(5)];
  // Kids and teens on the home network by address, the network-wide group's device by reference.
  const clients = [kidsA, kidsB, teen, onNetwork].map((item, index) => ({
    id: `client-${item.id}`,
    name: "Test device",
    type: "WIRED",
    macAddress: item.mac,
    ...(item === onNetwork ? {} : { ipAddress: `192.0.2.${10 + index}` }),
  }));
  const network = (id: string, name: string, hostIpAddress: string) => ({
    id,
    name,
    default: id === HOME_NETWORK_ID,
    enabled: true,
    management: "GATEWAY",
    vlanId: id === HOME_NETWORK_ID ? 1 : 20,
    ipv4Configuration: { hostIpAddress, prefixLength: 24, dhcpConfiguration: { mode: "SERVER", dnsServerIpAddressesOverride: null } },
  });
  const gateway = new MockUnifiClient(
    createMockUnifiState({
      sites: [{ id: SITE_ID, internalReference: "testsite", name: "Test" }],
      siteTimezone: TIMEZONE,
      clients,
      networks: [network(HOME_NETWORK_ID, "Home", "192.0.2.1"), network(NETWORK_ID, "Things", "198.51.100.1")],
      networkClientIds: new Map([[NETWORK_ID, new Set([`client-${onNetwork.id}`])]]),
      contentCategories: createFixtureUnifiState().contentCategories,
      signatureType: options.signatureType ?? "ET",
      contentDomainCategories: { ...DEV_MOCK_CONTENT_DOMAINS },
      clock: () => now,
    }),
  );
  let fault: { kind: FaultKind; method?: string; after?: boolean; times: number } | null = null;
  const api = new Proxy(gateway as UnifiClient, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        const current = fault;
        const hit = current && current.times > 0 && (!current.method || current.method === property);
        if (hit && !current.after) {
          current.times -= 1;
          throw faultError(current.kind);
        }
        const result = await (value as (...a: unknown[]) => Promise<unknown>).apply(target, args);
        if (hit && current.after) {
          current.times -= 1;
          throw faultError(current.kind);
        }
        return result;
      };
    },
  });
  const plugin = options.plugin
    ? options.plugin({ gateway, api, siteId: SITE_ID, timezone: TIMEZONE })
    : new MockContentFilterPlugin({ gateway, api, siteId: SITE_ID, timezone: TIMEZONE, unsupported: options.unsupported, profile: options.profile ?? mockProfile(DEFAULT_MOCK_PROFILE) });
  return {
    plugin,
    timezone: TIMEZONE,
    groups: {
      kids: { id: "group-kids", devices: [kidsA, kidsB], networkIds: [] },
      teens: { id: "group-teens", devices: [teen], networkIds: [] },
      network: { id: "group-network", devices: [], networkIds: [NETWORK_ID] },
    },
    deviceOnNetwork: onNetwork,
    unknownDevice: unknown,
    targets: {
      FAMILY: { block: ["adult.example", "explicit.example"], open: ["news.example"] },
      GAMBLING: { block: ["casino.example"], open: ["news.example"] },
      ADVERTISEMENT: { block: ["ads.example"], open: ["news.example"] },
      MALWARE: { block: ["malware.example"], open: ["news.example"] },
    },
    sites: { deny: "blocked.example", open: "notblocked.example" },
    limits: { sitesPerList: MOCK_PLUGIN_MAX_SITES },
    planLimited: (options.signatureType ?? "ET") !== "ETPRO",
    probe: { reachable: async (who, target, at) => !gateway.resolve(who.mac, target, at).blocked },
    clock: { now: () => now, set: (at) => void (now = at) },
    writes: () => gateway.calls.filter((call) => call.method !== "GET").length,
    hostsReached: () => [new URL("https://127.0.0.1/proxy/network").hostname],
    fail: (next) => void (fault = next ? { ...next, times: next.times ?? 1 } : null),
    withdraw: (key) => void (gateway.state.contentCategories = gateway.state.contentCategories.filter((item) => item !== key)),
    async parentObject() {
      const policy = await gateway.createContentPolicy(SITE_ID, {
        name: "Parent's own filter",
        enabled: true,
        client_macs: [kidsA.mac],
        network_ids: [],
        categories: ["MALWARE"],
        allow_list: [],
        block_list: ["parent.example"],
        safe_search: [],
        schedule: { mode: "ALWAYS" },
      });
      return policy._id;
    },
    async tamper(id, change) {
      const index = gateway.state.contentPolicies.findIndex((policy) => policy._id === id);
      gateway.state.contentPolicies[index] = { ...(change(structuredClone(gateway.state.contentPolicies[index]!) as unknown as Record<string, unknown>) as unknown as ContentPolicy), _id: id };
    },
    async contract() {
      // The mock gateway's content filter against its recorded-behaviour cases, on a gateway of its own.
      const own = new MockUnifiClient(createMockUnifiState({ sites: [{ id: SITE_ID, internalReference: "testsite", name: "Test" }], contentCategories: createFixtureUnifiState().contentCategories }));
      for (const contractCase of UNIFI_CONTENT_FILTER_CONTRACT) {
        await contractCase.run({ client: own, siteId: SITE_ID, sourceZoneId: "unused", destinationZoneId: "unused" });
      }
    },
    picksOf(policy) {
      const body = policy.body as ContentPolicyWrite;
      const engines = body.safe_search ?? [];
      return [
        ...body.categories,
        ...(body.block_list.length ? ["sites.deny"] : []),
        ...(body.allow_list.length ? ["sites.allow"] : []),
        ...(engines.includes("GOOGLE") ? ["safe_search.search"] : []),
        ...(engines.includes("YOUTUBE") ? ["safe_search.youtube"] : []),
      ];
    },
  };
}

function faultError(kind: FaultKind): Error {
  if (kind === "not_authorised") return new UnifiHttpError(401, "GET", "/content-filtering", "Unauthorized");
  if (kind === "rate_limited") return new UnifiHttpError(429, "GET", "/content-filtering", "Too Many Requests");
  return new UnifiNetworkError("UniFi request failed: connection refused", { cause: new Error("ECONNREFUSED") });
}

/**
 * `familyfi.mock` with every capability its profile turns on (issue 618, step 2), each declared as
 * the profile says: content filtering is `content` (the plugin above), network blocking keeps its own
 * store on `clock`, discovery reads the dev mock's devices, health the profile.
 */
export function createMockPlugin(profile: MockProfile, deps: { content?: MockContentFilterPlugin; clock?: MockClock; household?: () => ReturnType<typeof devMockHousehold> } = {}): PluginV2 & { providers: { network_blocking?: MockNetworkBlocking; health?: MockHealth } } {
  const declarations = mockDeclarations(profile);
  const content = profile.contentFiltering && deps.content ? deps.content.v2() : null;
  return {
    id: MOCK_PLUGIN_ID,
    interfaceVersion: 2,
    settings: { fields: [] },
    declarations: content ? declarations : withoutContent(declarations),
    providers: {
      ...(declarations.discovery ? { discovery: new MockDiscovery(deps.household) } : {}),
      ...(declarations.network_blocking ? { network_blocking: new MockNetworkBlocking(declarations.network_blocking, deps.clock) } : {}),
      ...(content ? { content_filtering: content.providers.content_filtering } : {}),
      ...(profile.health ? { health: new MockHealth(profile.health) } : {}),
    },
  };
}

function withoutContent(declarations: Partial<Declaration>): Partial<Declaration> {
  const { content_filtering: _content, ...rest } = declarations;
  return rest;
}
