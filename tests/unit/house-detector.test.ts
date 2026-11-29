import { describe, expect, it } from "vitest";
import type { CompanionSession } from "@/lib/companion-session";
import {
  answersAtHome,
  createHouseDetector,
  inSubnet,
  type ConnectionHouseInfo,
} from "@/lib/house-detector";

const HOME_ROUTE = {
  id: "home",
  url: "https://192.168.1.10:7443",
  transport: "lan" as const,
};
const DOMAIN_ROUTE = {
  id: "domain",
  url: "https://familyfi.example.com",
  transport: "lan" as const,
};
const TUNNEL_ROUTE = {
  id: "tunnel",
  url: "https://abc.trycloudflare.com",
  transport: "cloudflare" as const,
};

/** A house's session: what `GET /connection` says about the house, and the route that answered. */
function house(
  info: ConnectionHouseInfo | null | "unreachable",
  answeredOn: string | null,
) {
  return {
    request: async () => {
      if (info === "unreachable") throw new Error("unreachable");
      return info === null ? {} : { house: info };
    },
    getState: () => ({
      profile: { endpoints: [HOME_ROUTE, DOMAIN_ROUTE, TUNNEL_ROUTE] },
      activeRouteId: answeredOn,
    }),
  } as unknown as CompanionSession;
}

const AREA = { latitude: 38.8977, longitude: -77.0365, radiusMeters: 200 };
const WIFI = { kind: "wifi" as const, key: "192.168.1.0/24" };

describe("the device works out which house it is at", () => {
  it("counts a house as answering here only over its home network", () => {
    const here = WIFI.key;
    expect(answersAtHome([HOME_ROUTE], "home", here)).toBe(true);
    // A public name, a tunnel, or no answer yet says nothing about where the device is.
    expect(answersAtHome([DOMAIN_ROUTE], "domain", here)).toBe(false);
    expect(answersAtHome([TUNNEL_ROUTE], "tunnel", here)).toBe(false);
    expect(answersAtHome([HOME_ROUTE], null, here)).toBe(false);
    // Another house's network, reached over a VPN between houses, or no Wi-Fi at all.
    expect(answersAtHome([HOME_ROUTE], "home", "10.1.2.0/24")).toBe(false);
    expect(answersAtHome([HOME_ROUTE], "home", null)).toBe(false);
  });

  it("reads a subnet as the device reports it", () => {
    expect(inSubnet("192.168.1.10", "192.168.1.0/24")).toBe(true);
    expect(inSubnet("192.168.2.10", "192.168.1.0/24")).toBe(false);
    expect(inSubnet("10.1.200.4", "10.1.0.0/16")).toBe(true);
    expect(inSubnet("familyfi.local", "192.168.1.0/24")).toBe(false);
    expect(inSubnet("192.168.1.10", "nonsense")).toBe(false);
  });

  it("picks the house whose own server answered at home", async () => {
    const detector = createHouseDetector({
      houses: () => [
        { id: "", session: house({ area: null, wifiNames: [] }, "tunnel") },
        {
          id: "house-1",
          session: house({ area: null, wifiNames: [] }, "home"),
        },
      ],
      network: () => WIFI,
      fallback: () => "",
    });
    expect(await detector.check()).toEqual({
      houseId: "house-1",
      by: "server",
    });
  });

  it("never counts a home address reached off Wi-Fi, or over a VPN from another house", async () => {
    const houses = () => [
      { id: "", session: house({ area: null, wifiNames: [] }, "tunnel") },
      { id: "house-1", session: house({ area: null, wifiNames: [] }, "home") },
    ];
    // On cellular a home address answers only over a VPN, from anywhere.
    const cellular = createHouseDetector({
      houses,
      network: () => ({ kind: "cellular" }),
      fallback: () => "",
    });
    expect(await cellular.check()).toEqual({ houseId: "", by: "fallback" });
    // Two houses joined by a VPN, sharing one Wi-Fi name: at the house whose server is down, the
    // other's server still answers over the VPN, from another subnet, so it never decides.
    const meshed = createHouseDetector({
      houses,
      network: () => ({ kind: "wifi", key: "10.1.2.0/24" }),
      fallback: () => "",
      wifiName: async () => "Home",
    });
    expect(await meshed.check()).toEqual({ houseId: "", by: "fallback" });
  });

  it("uses the house's area and Wi-Fi names, as each server describes itself", async () => {
    const houses = () => [
      { id: "", session: house({ area: AREA, wifiNames: ["Town"] }, "tunnel") },
      {
        id: "house-1",
        session: house({ area: null, wifiNames: ["Lake"] }, "tunnel"),
      },
    ];
    const at = {
      latitude: AREA.latitude,
      longitude: AREA.longitude,
      accuracyMeters: 20,
    };
    const located = createHouseDetector({
      houses,
      network: () => WIFI,
      fallback: () => "house-1",
      location: async () => at,
    });
    expect(await located.check()).toEqual({ houseId: "", by: "area" });
    const onWifi = createHouseDetector({
      houses,
      network: () => WIFI,
      fallback: () => "",
      wifiName: async () => "Lake",
    });
    expect(await onWifi.check()).toEqual({ houseId: "house-1", by: "wifi" });
  });

  it("falls back when no house can be told apart", async () => {
    const detector = createHouseDetector({
      houses: () => [
        { id: "", session: house("unreachable", null) },
        // An older server describes no house, and its answer at home is not trusted as one.
        { id: "house-1", session: house(null, "home") },
      ],
      network: () => WIFI,
      fallback: () => "house-1",
      location: async () => {
        throw new Error("not allowed");
      },
    });
    expect(await detector.check()).toEqual({
      houseId: "house-1",
      by: "fallback",
    });
  });

  it("lets the latest check win when two overlap", async () => {
    let release!: () => void;
    const slow = new Promise<void>((resolve) => (release = resolve));
    let calls = 0;
    const detector = createHouseDetector({
      houses: () => [
        { id: "", session: house({ area: null, wifiNames: [] }, "home") },
      ],
      network: () => WIFI,
      fallback: () => "",
      wifiName: async () => {
        if (calls++ === 0) await slow;
        return null;
      },
    });
    const first = detector.check();
    const second = await detector.check();
    release();
    expect(second).toEqual({ houseId: "", by: "server" });
    expect(await first).toBeNull();
  });
});
