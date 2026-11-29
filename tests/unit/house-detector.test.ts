import { describe, expect, it } from "vitest";
import type { CompanionSession, SecureStorage } from "@/lib/companion-session";
import {
  answersAtHome,
  createHouseDetector,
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

function memoryStorage(): SecureStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => void values.set(key, value),
    delete: async (key) => void values.delete(key),
  };
}

const AREA = { latitude: 38.8977, longitude: -77.0365, radiusMeters: 200 };
const WIFI = { kind: "wifi" as const, key: "192.168.1.0/24" };

describe("the device works out which house it is at", () => {
  it("counts a house as answering here only over its home network", () => {
    expect(answersAtHome([HOME_ROUTE], "home")).toBe(true);
    // A public name, a tunnel, or no answer yet says nothing about where the device is.
    expect(answersAtHome([DOMAIN_ROUTE], "domain")).toBe(false);
    expect(answersAtHome([TUNNEL_ROUTE], "tunnel")).toBe(false);
    expect(answersAtHome([HOME_ROUTE], null)).toBe(false);
  });

  it("picks the house whose own server answered at home, and remembers it for this network", async () => {
    const storage = memoryStorage();
    const detector = createHouseDetector({
      houses: () => [
        { id: "", session: house({ area: null, wifiNames: [] }, "tunnel") },
        {
          id: "house-1",
          session: house({ area: null, wifiNames: [] }, "home"),
        },
      ],
      network: () => WIFI,
      storage,
      fallback: () => "",
    });
    expect(await detector.check()).toEqual({
      houseId: "house-1",
      by: "server",
    });
    expect(JSON.parse(storage.values.get("houses.byNetwork")!)).toEqual({
      "wifi:192.168.1.0/24": "house-1",
    });
  });

  it("breaks a tie between two answering houses with the house this network was", async () => {
    const storage = memoryStorage();
    await storage.set(
      "houses.byNetwork",
      JSON.stringify({ "wifi:192.168.1.0/24": "house-1" }),
    );
    const detector = createHouseDetector({
      houses: () => [
        { id: "", session: house({ area: null, wifiNames: [] }, "home") },
        {
          id: "house-1",
          session: house({ area: null, wifiNames: [] }, "home"),
        },
      ],
      network: () => WIFI,
      storage,
      fallback: () => "",
    });
    expect(await detector.check()).toEqual({
      houseId: "house-1",
      by: "server",
    });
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
      storage: memoryStorage(),
      fallback: () => "house-1",
      location: async () => at,
    });
    expect(await located.check()).toEqual({ houseId: "", by: "area" });
    const onWifi = createHouseDetector({
      houses,
      network: () => WIFI,
      storage: memoryStorage(),
      fallback: () => "",
      wifiName: async () => "Lake",
    });
    expect(await onWifi.check()).toEqual({ houseId: "house-1", by: "wifi" });
  });

  it("falls back, and remembers nothing, when no house can be told apart", async () => {
    const storage = memoryStorage();
    const detector = createHouseDetector({
      houses: () => [
        { id: "", session: house("unreachable", null) },
        // An older server describes no house, and its answer at home is not trusted as one.
        { id: "house-1", session: house(null, "home") },
      ],
      network: () => WIFI,
      storage,
      fallback: () => "house-1",
      location: async () => {
        throw new Error("not allowed");
      },
    });
    expect(await detector.check()).toEqual({
      houseId: "house-1",
      by: "fallback",
    });
    expect(storage.values.has("houses.byNetwork")).toBe(false);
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
      storage: memoryStorage(),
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
