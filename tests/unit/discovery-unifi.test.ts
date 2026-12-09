import { afterEach, describe, expect, it, vi } from "vitest";
import type { DiscoveryProvider } from "@/server/plugins/interface";
import { UnifiDiscovery } from "@/server/plugins/unifi/discovery";
import type { UnifiClient } from "@/server/unifi/client";
import { forgetSiteNetworks, recentSiteNetworks } from "@/server/unifi/network-cache";

// Documentation addresses only (RFC 5737, locally administered MACs).
function fakeClient(): UnifiClient {
  const network = { id: "net-kids", name: "Kids", vlanId: 20, zoneId: "zone-internal", ipv4Configuration: { hostIpAddress: "192.0.2.1", prefixLength: 24 } };
  return {
    listZones: async () => [{ id: "zone-internal", name: "Internal", networkIds: ["net-kids"] }],
    listNetworks: async () => [network],
    getNetwork: async () => network,
    getNetworkReferences: async () => ({ referenceResources: [{ resourceType: "CLIENT", references: [{ referenceId: "c1" }] }] }),
    listClients: async () => [
      { id: "c1", name: "Tablet", type: "WIRELESS", ipAddress: "192.0.2.10", macAddress: "02-00-00-00-00-01" },
      { id: "c2", name: "No MAC", type: "VPN", ipAddress: "192.0.2.11" },
    ],
  } as unknown as UnifiClient;
}

const scope = { manageAllNetworks: false, managedNetworkIds: ["net-kids"] };

describe("UniFi discovery provider", () => {
  afterEach(() => {
    forgetSiteNetworks();
    vi.restoreAllMocks();
  });

  it("lists devices with their network, skipping and logging a client without a MAC", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const provider: DiscoveryProvider = new UnifiDiscovery(fakeClient(), "default", "test-identity", scope);
    expect(await provider.devices()).toEqual([
      { id: "c1", mac: "02:00:00:00:00:01", ip: "192.0.2.10", name: "Tablet", networkId: "net-kids" },
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("without a MAC address"));
    expect((await provider.changesSince(null)).devices).toHaveLength(1);
  });

  it("lists networks and answers scope as the sync pass reads it", async () => {
    const discovery = new UnifiDiscovery(fakeClient(), "default", "test-identity", scope);
    expect(await discovery.networks()).toEqual([{ id: "net-kids", name: "Kids" }]);
    expect(discovery.inScope("net-kids")).toBe(true);
    expect(discovery.inScope("net-iot")).toBe(false);
    expect(discovery.inScope(null)).toBe(false);
  });

  it("remembers the networks for Settings", async () => {
    const discovery = new UnifiDiscovery(fakeClient(), "default", "test-identity", scope);
    discovery.remember(await discovery.networkDetails());
    expect(recentSiteNetworks("test-identity")).toEqual([{ id: "net-kids", name: "Kids", vlanId: 20, zoneId: "zone-internal" }]);
  });
});
