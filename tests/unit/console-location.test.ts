/**
 * Where the UniFi console's map puts the house (two houses, phase 8): read best effort from the
 * console's older API beside the official one, and offered as a house area. Any failure is no offer.
 */
import { describe, expect, it } from "vitest";
import { consoleArea, consoleHouseArea } from "@/lib/house-area";
import { HttpUnifiClient, siteLocationOf } from "@/server/unifi/client";

const SITES = { data: [{ id: "s1", name: "Home", internalReference: "default" }], count: 1, totalCount: 1, offset: 0, limit: 200 };
const LEGACY = { meta: { rc: "ok" }, data: [{ name: "other", location_lat: 1, location_lng: 2 }, { name: "default", location_lat: 38.8977, location_lng: -77.0365, location_accuracy: 0 }] };

function client(legacy: () => Response, where: { baseUrl?: string; consoleId?: string } = { baseUrl: "https://192.168.0.1/proxy/network/integration" }) {
  const urls: string[] = [];
  const methods: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    methods.push(init?.method ?? "GET");
    if (url.includes("/v1/sites")) return Response.json(SITES);
    return legacy();
  }) as typeof fetch;
  return { client: new HttpUnifiClient({ apiKey: "secret-key", ...where, fetchImpl }), urls, methods };
}

describe("the console's map location", () => {
  it("reads the site's place from the older API beside the official one, by its short name", async () => {
    const { client: unifi, urls, methods } = client(() => Response.json(LEGACY));
    expect(await unifi.getSiteLocation("s1")).toEqual({ latitude: 38.8977, longitude: -77.0365, accuracyMeters: 0 });
    expect(urls.at(-1)).toBe("https://192.168.0.1/proxy/network/api/stat/sites");
    expect(methods.every((method) => method === "GET")).toBe(true);
  });

  it("goes through the cloud connector the same way", async () => {
    const { client: unifi, urls } = client(() => Response.json(LEGACY), { consoleId: "abc" });
    expect(await unifi.getSiteLocation("s1")).not.toBeNull();
    expect(urls.at(-1)).toBe("https://api.ui.com/v1/connector/consoles/abc/proxy/network/api/stat/sites");
  });

  it("is no offer when the console refuses, answers something else, or the site is unknown", async () => {
    expect(await client(() => new Response("Unauthorized", { status: 401 })).client.getSiteLocation("s1")).toBeNull();
    expect(await client(() => new Response("<html>", { status: 200 })).client.getSiteLocation("s1")).toBeNull();
    expect(
      await client(() => {
        throw new Error("network down");
      }).client.getSiteLocation("s1"),
    ).toBeNull();
    expect(await client(() => Response.json(LEGACY)).client.getSiteLocation("unknown")).toBeNull();
  });

  it("takes only a real place", () => {
    const one = (site: Record<string, unknown>) => siteLocationOf({ data: [{ name: "default", ...site }] }, "default");
    expect(one({ location_lat: 51.5, location_lng: -0.12, location_accuracy: 350 })).toEqual({ latitude: 51.5, longitude: -0.12, accuracyMeters: 350 });
    expect(one({ location_lat: "51.5", location_lng: "-0.12" })).toEqual({ latitude: 51.5, longitude: -0.12, accuracyMeters: 0 });
    expect(one({ location_lat: 0, location_lng: 0 })).toBeNull();
    expect(one({ location_lat: 91, location_lng: 0.5 })).toBeNull();
    expect(one({ location_lat: 10, location_lng: 181 })).toBeNull();
    expect(one({ location_lat: null, location_lng: 2 })).toBeNull();
    expect(one({ location_lat: "north", location_lng: 2 })).toBeNull();
    expect(one({})).toBeNull();
    expect(siteLocationOf({ data: [] }, "default")).toBeNull();
    expect(siteLocationOf(null, "default")).toBeNull();
    expect(siteLocationOf({ data: "nope" }, "default")).toBeNull();
  });

  it("offers the console's accuracy as the circle where a house may have it, else 200 m", () => {
    const at = { latitude: 1, longitude: 2 };
    expect(consoleHouseArea({ ...at, accuracyMeters: 0 }).radiusMeters).toBe(200);
    expect(consoleHouseArea({ ...at, accuracyMeters: 99 }).radiusMeters).toBe(200);
    expect(consoleHouseArea({ ...at, accuracyMeters: 100 }).radiusMeters).toBe(100);
    expect(consoleHouseArea({ ...at, accuracyMeters: 350.4 }).radiusMeters).toBe(350);
    expect(consoleHouseArea({ ...at, accuracyMeters: 5000 }).radiusMeters).toBe(5000);
    expect(consoleHouseArea({ ...at, accuracyMeters: 5001 }).radiusMeters).toBe(200);
    expect(consoleHouseArea({ ...at, accuracyMeters: 0 })).toEqual({ ...at, radiusMeters: 200 });
  });

  it("is stored as three columns, and offered only when all three are set", () => {
    expect(consoleArea({ consoleLatitude: 1, consoleLongitude: 2, consoleRadiusMeters: 200 })).toEqual({ latitude: 1, longitude: 2, radiusMeters: 200 });
    expect(consoleArea({ consoleLatitude: null, consoleLongitude: 2, consoleRadiusMeters: 200 })).toBeNull();
    expect(consoleArea({ consoleLatitude: 1, consoleLongitude: 2, consoleRadiusMeters: null })).toBeNull();
  });
});
