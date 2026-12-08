import { mapLimited } from "@/lib/concurrency";
import type { UnifiClient } from "./client";
import { ipv4InSubnetString } from "./mapping";
import type { NetworkDetails } from "./types";

/** Requests kept in flight to one console at once: enough to overlap round trips, few enough to spare it. */
export const GATEWAY_CONCURRENCY = 4;

/** Every network with its details; a network whose details cannot be read keeps its overview. */
export async function loadNetworkDetails(client: UnifiClient, siteId: string): Promise<NetworkDetails[]> {
  const overviews = await client.listNetworks(siteId);
  return mapLimited(overviews, GATEWAY_CONCURRENCY, async (overview) => {
    try {
      return await client.getNetwork(siteId, overview.id);
    } catch {
      return { ...overview, detailsUnread: true };
    }
  });
}

/** The client ids each network references, by network id; empty for a network that cannot be read. */
export async function loadNetworkClientIds(
  client: UnifiClient,
  siteId: string,
  networks: NetworkDetails[],
): Promise<Map<string, Set<string>>> {
  const entries = await mapLimited(networks, GATEWAY_CONCURRENCY, async (network) => {
    try {
      const refs = await client.getNetworkReferences(siteId, network.id);
      const ids = new Set<string>();
      for (const resource of refs.referenceResources) {
        if (resource.resourceType !== "CLIENT") continue;
        for (const ref of resource.references ?? []) ids.add(ref.referenceId);
      }
      return [network.id, ids] as const;
    } catch {
      return [network.id, new Set<string>()] as const;
    }
  });
  return new Map(entries);
}

/**
 * Whether a network's DNS lookups cross the gateway, where its content filter sees them, read from
 * the DNS server its DHCP hands out. A server on the network itself is reached without crossing the
 * gateway, so the filter never sees those lookups (tested on a console, 2026-12-08). A redirect of
 * port 53 does not change that: same-network traffic never reaches it. `unknown` when the network's
 * details could not be read, or the gateway does not hand out its addresses.
 */
export function networkDnsReach(network: NetworkDetails): { reach: "gateway" | "same_network" | "unknown"; sameNetwork: string[] } {
  const v4 = network.ipv4Configuration;
  if (network.detailsUnread || !v4 || v4.dhcpConfiguration?.mode !== "SERVER") return { reach: "unknown", sameNetwork: [] };
  const subnets = [`${v4.hostIpAddress}/${v4.prefixLength}`, ...(v4.additionalHostIpSubnets ?? [])];
  const sameNetwork = (v4.dhcpConfiguration.dnsServerIpAddressesOverride ?? []).filter(
    (server) => server !== v4.hostIpAddress && subnets.some((subnet) => ipv4InSubnetString(server, subnet)),
  );
  return { reach: sameNetwork.length ? "same_network" : "gateway", sameNetwork };
}
