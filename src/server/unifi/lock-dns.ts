import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { unifiMockEnabled } from "../env";
import type { LockDnsOpen } from "@/lib/rules";
import type { NetworkDetails } from "./types";

export { lockDnsTargets, NO_EXEMPTIONS, type LockDnsExemptions, type LockDnsTargets } from "../entries/dns-exemptions";
import type { LockDnsExemptions } from "../entries/dns-exemptions";

type Resolve = (host: string) => Promise<string[]>;

const RESOLVE_TIMEOUT_MS = 2_000;
const RESOLVE_TTL_MS = 60 * 60_000;
const resolved = new Map<string, { at: number; addresses: string[] }>();

const systemResolve: Resolve = async (host) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timed out")), RESOLVE_TIMEOUT_MS);
  });
  try {
    const answers = await Promise.race([lookup(host, { all: true }), timeout]);
    return answers.map((answer) => answer.address);
  } finally {
    clearTimeout(timer);
  }
};

let testResolve: Resolve | undefined;

/** Tests answer host lookups themselves; undefined restores the default. */
export function setLockDnsResolverForTests(resolve: Resolve | undefined) {
  testResolve = resolve;
  resolved.clear();
}

/** The UniFi mock enforces nothing, so its household never looks a resolver up. */
const resolveHost: Resolve = (host) => (testResolve ?? (unifiMockEnabled() ? async () => [] : systemResolve))(host);

/** A resolver's addresses, remembered for an hour; none when it cannot be looked up. */
async function addressesOf(host: string): Promise<string[]> {
  const cached = resolved.get(host);
  if (cached && Date.now() - cached.at < RESOLVE_TTL_MS) return cached.addresses;
  try {
    const addresses = [...new Set(await resolveHost(host))].filter((address) => isIP(address)).sort();
    resolved.set(host, { at: Date.now(), addresses });
    return addresses;
  } catch {
    // The last answer stands; with none, its name stays open and the next pass looks again.
    return cached?.addresses ?? [];
  }
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase() || null;
  } catch {
    return null;
  }
}

/** A resolver set in FamilyFi: the household's, or a group's override. */
export type LockDnsResolver = { source: "household" | "group"; name: string | null; url: string | null };

/**
 * The household's own DNS, from the managed networks' DHCP settings and the resolvers set in
 * FamilyFi; null while a gateway network's details could not be read this pass, since planning
 * without its servers would block them.
 */
export async function lockDnsExemptions(input: {
  networks: Pick<NetworkDetails, "enabled" | "detailsUnread" | "ipv4Configuration">[];
  resolverUrls: (string | null)[];
}): Promise<LockDnsExemptions | null> {
  const open = await lockDnsOpenDns({
    networks: input.networks.map((network) => ({ ...network, name: "" })),
    resolvers: input.resolverUrls.map((url) => ({ source: "household", name: null, url })),
  });
  return open && lockDnsExemptionsOf(open);
}

/** What the open DNS leaves out of Lock DNS: every address, and every resolver's name. */
export function lockDnsExemptionsOf(open: LockDnsOpen[]): LockDnsExemptions {
  return {
    addresses: [...new Set(open.flatMap((entry) => entry.addresses))].sort(),
    hosts: [...new Set(open.flatMap((entry) => (entry.host ? [entry.host] : [])))].sort(),
  };
}

/**
 * The DNS Lock DNS leaves open, each named by where it comes from: a resolver set in FamilyFi
 * with the addresses its name looks up to, and each server a managed network hands out by DHCP,
 * unless on the household's own networks; null while a network's details could not be read.
 */
export async function lockDnsOpenDns(input: {
  networks: Pick<NetworkDetails, "name" | "enabled" | "detailsUnread" | "ipv4Configuration">[];
  resolvers: LockDnsResolver[];
}): Promise<LockDnsOpen[] | null> {
  if (input.networks.some((network) => network.enabled && network.detailsUnread)) return null;
  // A server on one of the household's own networks, like a Pi-hole, is never on the internet to block.
  const local = new BlockList();
  for (const network of input.networks) {
    const ipv4 = network.ipv4Configuration;
    if (ipv4 && isIP(ipv4.hostIpAddress) === 4) local.addSubnet(ipv4.hostIpAddress, ipv4.prefixLength, "ipv4");
  }
  const open: LockDnsOpen[] = [];
  // Only a network's own DHCP server hands these out, as upstream discovery reads them.
  for (const network of input.networks) {
    if (!network.enabled || network.ipv4Configuration?.dhcpConfiguration?.mode !== "SERVER") continue;
    const addresses = (network.ipv4Configuration.dhcpConfiguration.dnsServerIpAddressesOverride ?? []).filter(
      (address) => isIP(address) && !local.check(address, isIP(address) === 4 ? "ipv4" : "ipv6"),
    );
    if (addresses.length) open.push({ source: "network", name: network.name, host: null, addresses: [...new Set(addresses)].sort() });
  }
  const resolvers = input.resolvers.flatMap((resolver) => {
    const host = resolver.url ? hostOf(resolver.url) : null;
    return host ? [{ ...resolver, host }] : [];
  });
  // Looked up together, so the pass waits at most one lookup's timeout however many there are.
  // Each name once, though the household and a group share it.
  const lookups = new Map(resolvers.map((resolver) => [resolver.host, isIP(resolver.host) ? Promise.resolve([resolver.host]) : addressesOf(resolver.host)]));
  for (const resolver of resolvers) {
    const found = await lookups.get(resolver.host)!;
    open.push({
      source: resolver.source,
      name: resolver.name,
      host: isIP(resolver.host) ? null : resolver.host,
      addresses: [...new Set(found.filter((address) => isIP(address)))].sort(),
    });
  }
  return open;
}
