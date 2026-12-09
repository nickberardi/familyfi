import { normalizeMac } from "@/server/mac";
import type { UnifiClient } from "@/server/unifi/client";
import { mapClientsToZones } from "@/server/unifi/mapping";
import { rememberSiteNetworks } from "@/server/unifi/network-cache";
import { loadNetworkClientIds, loadNetworkDetails } from "@/server/unifi/networks";
import { networkInScope, publicUnifiNetwork, type NetworkScope } from "@/server/unifi/scope";
import type { NetworkDetails } from "@/server/unifi/types";
import type { DiscoveredDevice, DiscoveredNetwork, DiscoveryProvider } from "../interface";

/**
 * Device and network discovery through a UniFi site (issue 618). The sync pass reads the site once
 * and asks this provider for the networks, the clients each references and which networks
 * FamilyFi manages; `devices()` and `networks()` answer the interface on their own reads.
 */
export class UnifiDiscovery implements DiscoveryProvider {
  constructor(
    private readonly client: UnifiClient,
    private readonly siteId: string,
    private readonly identity: string,
    readonly scope: NetworkScope,
  ) {}

  /** Every network with its details; a network whose details cannot be read keeps its overview. */
  networkDetails(): Promise<NetworkDetails[]> {
    return loadNetworkDetails(this.client, this.siteId);
  }

  /** The client ids each network references, by network id. */
  networkClientIds(networks: NetworkDetails[]): Promise<Map<string, Set<string>>> {
    return loadNetworkClientIds(this.client, this.siteId, networks);
  }

  /** Keeps the networks for Settings, so it need not ask the console on every page refresh. */
  remember(networks: NetworkDetails[]): void {
    rememberSiteNetworks(this.identity, networks.map(publicUnifiNetwork));
  }

  /** Whether FamilyFi manages the network; an unknown network never is. */
  inScope(networkId: string | null | undefined): boolean {
    return networkInScope(this.scope, networkId);
  }

  async networks(): Promise<DiscoveredNetwork[]> {
    return (await this.networkDetails()).map((network) => ({ id: network.id, name: network.name }));
  }

  /** The site's clients. One without a MAC address is skipped and logged: `Device.mac` is required. */
  async devices(): Promise<DiscoveredDevice[]> {
    const [zones, networks, clients] = await Promise.all([
      this.client.listZones(this.siteId),
      this.networkDetails(),
      this.client.listClients(this.siteId),
    ]);
    const networkClientIds = await this.networkClientIds(networks);
    const networkByClient = new Map(
      mapClientsToZones({ clients, networks, zones, networkClientIds }).map((mapping) => [mapping.clientId, mapping.networkId]),
    );
    const devices: DiscoveredDevice[] = [];
    let skipped = 0;
    for (const client of clients) {
      const mac = macOf(client.macAddress);
      if (!mac) {
        skipped += 1;
        continue;
      }
      devices.push({
        id: client.id,
        mac,
        ...(client.ipAddress ? { ip: client.ipAddress } : {}),
        ...(client.name ? { name: client.name } : {}),
        ...(networkByClient.get(client.id) ? { networkId: networkByClient.get(client.id) as string } : {}),
      });
    }
    if (skipped) console.warn(`UniFi discovery skipped ${skipped} client(s) without a MAC address.`);
    return devices;
  }

  /** UniFi has no change feed, so every call answers with every device. */
  async changesSince(): Promise<{ devices: DiscoveredDevice[]; cursor: string }> {
    return { devices: await this.devices(), cursor: new Date().toISOString() };
  }
}

function macOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return normalizeMac(value);
  } catch {
    return null;
  }
}
