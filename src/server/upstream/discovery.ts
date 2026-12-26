import { isIP } from "node:net";
import { ENGLISH } from "@/i18n/english";
import { messageText, say, type Message } from "@/i18n/message";
import type { Words } from "@/i18n/words";
import { prisma } from "../db";
import { clientForHousehold } from "../unifi/connection";
import { networkInScope } from "../unifi/scope";
import { loadNetworkDetails } from "../unifi/networks";
import { withUpstreamLock } from "./transaction";
import { currentHouseholdId } from "../household-context";
import { UnifiConfigError } from "../unifi/errors";

export type ResolverNetwork<Reason = Message> = {
  id: string;
  name: string;
  servers: string[];
  reason: Reason | null;
};

export type ResolverContext<Reason = Message> = {
  source: "doh" | "dhcp" | "unknown";
  url: string | null;
  networks: ResolverNetwork<Reason>[];
  reason: Reason | null;
};

/** A context with its reasons written out: for an answer in the reader's language, or saved in English. */
export type WrittenContext = ResolverContext<string>;

export function writeContext(context: ResolverContext, words: Words): WrittenContext {
  const written = (reason: Message | null) => reason && messageText(reason, words);
  return { ...context, networks: context.networks.map((network) => ({ ...network, reason: written(network.reason) })), reason: written(context.reason) };
}

type Network = {
  id: string;
  name: string;
  enabled: boolean;
  ipv4Configuration?: {
    hostIpAddress: string;
    dhcpConfiguration?: {
      mode: string;
      dnsServerIpAddressesOverride?: string[] | null;
    } | null;
  };
};

/** DHCP settings describe what UniFi hands to clients; missing detail is not a guess. */
export function discoveredNetwork(network: Network): ResolverNetwork {
  const dhcp = network.ipv4Configuration?.dhcpConfiguration;
  if (!network.enabled) return { id: network.id, name: network.name, servers: [], reason: say("errors.resolverNetworkOff") };
  if (!dhcp) return { id: network.id, name: network.name, servers: [], reason: say("errors.resolverNoDhcp") };
  if (dhcp.mode !== "SERVER") { // not shown: a code or name to match
    return { id: network.id, name: network.name, servers: [], reason: dhcp.mode === "RELAY" // not shown: a code or name to match
      ? say("errors.resolverDhcpRelay")
      : say("errors.resolverNoDhcpServer") };
  }
  const servers = dhcp.dnsServerIpAddressesOverride?.length
    ? dhcp.dnsServerIpAddressesOverride
    : [network.ipv4Configuration?.hostIpAddress ?? ""];
  if (!servers.length || servers.some((address) => !isIP(address))) {
    return { id: network.id, name: network.name, servers: [], reason: say("errors.resolverDhcpDnsInvalid") };
  }
  return { id: network.id, name: network.name, servers: [...new Set(servers)].sort(), reason: null };
}

const unavailable = (reason: Message): ResolverContext => ({ source: "unknown", url: null, networks: [], reason });
const doh = (url: string): ResolverContext => ({ source: "doh", url, networks: [], reason: null });

export type ResolverContexts = { household: ResolverContext; groups: Map<string, ResolverContext> };

function discoveredContext(networks: ResolverNetwork[]): ResolverContext {
  if (!networks.length) return unavailable(say("errors.resolverNoNetwork"));
  return { source: "dhcp", url: null, networks, reason: networks.find((network) => network.reason)?.reason ?? null };
}

export function contextKey(context: unknown): string {
  const normalize = (value: unknown): unknown => Array.isArray(value) ? value.map(normalize)
    : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, normalize(item)]))
      : value;
  return JSON.stringify(normalize(context));
}

/** Refresh the saved source identity and clear only scopes whose resolver changed. */
export async function refreshResolverContexts(retries = 0): Promise<ResolverContexts> {
  const household = await prisma().household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
  const groups = await prisma().group.findMany({ include: { devices: { select: { networkId: true } } } });
  const requiresDiscovery = !household.dohUrl;
  let networks: ResolverNetwork[] = [];
  let discoveryError: Message | null = null;
  if (requiresDiscovery) {
    try {
      if (!household.unifiSiteId) throw new UnifiConfigError(say("errors.unifiNotConfigured"));
      const details = await loadNetworkDetails(clientForHousehold(household), household.unifiSiteId);
      networks = details
        .filter((network) => networkInScope({
          manageAllNetworks: household.unifiManageAllNetworks,
          managedNetworkIds: household.unifiManagedNetworkIds,
        }, network.id))
        .map((network) => discoveredNetwork(network as Network))
        .sort((a, b) => a.id.localeCompare(b.id));
    } catch {
      discoveryError = say("errors.resolverNetworksUnread");
    }
  }

  const householdContext = household.dohUrl ? doh(household.dohUrl)
    : discoveryError ? unavailable(discoveryError) : discoveredContext(networks);
  const groupContexts = new Map<string, ResolverContext>();
  for (const group of groups) {
    const context = group.dohOverrideUrl ? doh(group.dohOverrideUrl)
      : household.dohUrl ? householdContext
      : discoveryError ? unavailable(discoveryError)
      : discoveredContext(networks.filter((network) =>
        group.devices.some((device) => device.networkId === network.id)));
    groupContexts.set(group.id, context);
  }

  // Saved in English, whoever asks, so the snapshot changes only when the resolver does, and so it is
  // still the same text to an earlier version. Rewording one of these reasons in English clears the
  // saved checks once.
  const savedContext = writeContext(householdContext, ENGLISH);
  const applied = await withUpstreamLock(async (tx) => {
    // UniFi reads happen outside the lock. A settings or assignment change during
    // that read must not install an older snapshot over the new configuration.
    const currentHousehold = await tx.household.findUniqueOrThrow({ where: { id: currentHouseholdId() } });
    const currentGroups = await tx.group.findMany({ include: { devices: { select: { networkId: true } } } });
    const identity = (value: typeof household, rows: typeof groups) => ({
      dohUrl: value.dohUrl,
      unifiSiteId: value.unifiSiteId,
      unifiManageAllNetworks: value.unifiManageAllNetworks,
      unifiManagedNetworkIds: value.unifiManagedNetworkIds,
      groups: rows.map((group) => ({
        id: group.id, dohOverrideUrl: group.dohOverrideUrl,
        networkIds: group.devices.map((device) => device.networkId).sort(),
      })).sort((a, b) => a.id.localeCompare(b.id)),
    });
    if (contextKey(identity(household, groups)) !== contextKey(identity(currentHousehold, currentGroups))) return false;
    const savedHousehold = await tx.household.findUniqueOrThrow({ where: { id: currentHouseholdId() }, select: { upstreamResolverSnapshot: true } });
    if (contextKey(savedHousehold.upstreamResolverSnapshot) !== contextKey(savedContext)) {
      await tx.upstreamCheck.deleteMany({ where: { groupId: null } });
      await tx.household.update({ where: { id: currentHouseholdId() }, data: { upstreamResolverSnapshot: savedContext } });
    }
    for (const group of groups) {
      const context = writeContext(groupContexts.get(group.id)!, ENGLISH);
      const savedGroup = await tx.group.findUnique({ where: { id: group.id }, select: { upstreamResolverSnapshot: true } });
      if (savedGroup && contextKey(savedGroup.upstreamResolverSnapshot) !== contextKey(context)) {
        await tx.upstreamCheck.deleteMany({ where: { groupId: group.id } });
        await tx.group.update({ where: { id: group.id }, data: { upstreamResolverSnapshot: context } });
      }
    }
    return true;
  });
  if (!applied) {
    if (retries >= 2) throw new Error("Resolver configuration changed during discovery."); // not shown: for the server's log
    return refreshResolverContexts(retries + 1);
  }
  return { household: householdContext, groups: groupContexts };
}
