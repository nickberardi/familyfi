import { describe, expect, it, vi } from "vitest";
import { ENGLISH } from "@/i18n/english";
import {
  groupResolverCopy,
  groupResolverNetworkLine,
  groupResolverSummary,
  loadGroupResolver,
} from "@/lib/group-resolver";

describe("group resolver", () => {
  it("says where a group without an override is measured", () => {
    expect(groupResolverSummary(null, ENGLISH)).toBe("Resolver information is unavailable.");
    expect(groupResolverSummary({ source: "dhcp", networks: [], reason: null }, ENGLISH)).toContain("UniFi DHCP");
    expect(groupResolverSummary({ source: "unknown", networks: [], reason: "No devices assigned." }, ENGLISH)).toBe("No devices assigned.");
    // An empty reason says nothing, so the default sentence stands in for it.
    expect(groupResolverSummary({ source: "unknown", networks: [], reason: "" }, ENGLISH)).toBe("Resolver information is unavailable.");
    expect(groupResolverCopy(ENGLISH).overrideNote("A child")).toMatch(/^DNS-over-HTTPS override for A child\. /);
    expect(groupResolverNetworkLine({ id: "n", name: "Kids", servers: ["192.0.2.1", "192.0.2.2"], reason: null })).toBe("Kids: 192.0.2.1, 192.0.2.2");
  });

  it("loads where a group is measured, and reads a failed load as unknown", async () => {
    const request = vi.fn(async () => ({ resolver: { source: "doh", networks: [], reason: null } }));
    await expect(loadGroupResolver(request as never, "g1")).resolves.toMatchObject({ source: "doh" });
    expect(request).toHaveBeenLastCalledWith("/api/v1/groups/g1/resolver");
    await expect(loadGroupResolver((async () => Promise.reject(new Error("x"))) as never, "g1")).resolves.toBeNull();
  });
});
