import { describe, expect, it } from "vitest";
import { detectHouse, distanceMeters, type HouseCandidate } from "@/lib/house-detect";

const VIENNA: HouseCandidate = { id: "vienna", area: { latitude: 38.9012, longitude: -77.2653, radiusMeters: 200 }, wifiNames: ["Berry", "Berry Things"] };
const BEACH: HouseCandidate = { id: "beach", area: { latitude: 38.2518, longitude: -76.9603, radiusMeters: 200 }, wifiNames: ["Beach", "Berry Things"] };
const houses = [VIENNA, BEACH];
const at = (area: { latitude: number; longitude: number }, accuracyMeters = 20) => ({ latitude: area.latitude, longitude: area.longitude, accuracyMeters });

describe("which house a device is at", () => {
  it("measures distance on the Earth", () => {
    expect(distanceMeters(VIENNA.area!, VIENNA.area!)).toBe(0);
    // About 0.001 degrees of latitude is 111 metres anywhere.
    expect(distanceMeters({ latitude: 0, longitude: 0 }, { latitude: 0.001, longitude: 0 })).toBeCloseTo(111.2, 0);
    // Vienna to Colonial Beach is roughly 77 km.
    expect(distanceMeters(VIENNA.area!, BEACH.area!) / 1000).toBeCloseTo(77, -1);
  });

  it("decides by the area the device is inside, before anything else", () => {
    expect(detectHouse({ houses, location: at(BEACH.area!), wifiName: "Berry", answering: ["vienna"], fallback: "vienna" })).toEqual({ houseId: "beach", by: "area" });
  });

  it("ignores a location outside every area, or too rough for the circle", () => {
    const outside = { latitude: VIENNA.area!.latitude + 0.01, longitude: VIENNA.area!.longitude };
    expect(detectHouse({ houses, location: at(outside), wifiName: "Beach", fallback: "vienna" })).toEqual({ houseId: "beach", by: "wifi" });
    expect(detectHouse({ houses, location: at(VIENNA.area!, 1500), fallback: "beach" })).toEqual({ houseId: "beach", by: "fallback" });
  });

  it("picks the nearer centre where two areas overlap", () => {
    const near = { id: "near", area: { latitude: 0, longitude: 0, radiusMeters: 500 }, wifiNames: [] };
    const far = { id: "far", area: { latitude: 0.003, longitude: 0, radiusMeters: 500 }, wifiNames: [] };
    expect(detectHouse({ houses: [far, near], location: { latitude: 0.001, longitude: 0, accuracyMeters: 10 }, fallback: null })).toEqual({ houseId: "near", by: "area" });
  });

  it("decides by a Wi-Fi name only one house broadcasts", () => {
    expect(detectHouse({ houses, wifiName: "Berry", fallback: "beach" })).toEqual({ houseId: "vienna", by: "wifi" });
    // Both houses broadcast it: the next signal decides.
    expect(detectHouse({ houses, wifiName: "Berry Things", answering: ["beach"], fallback: "vienna" })).toEqual({ houseId: "beach", by: "server" });
    expect(detectHouse({ houses, wifiName: "Cafe", fallback: "vienna" })).toEqual({ houseId: "vienna", by: "fallback" });
  });

  it("decides by the one house whose server answers, and by the remembered network only between several", () => {
    expect(detectHouse({ houses, answering: ["vienna"], fallback: "beach" })).toEqual({ houseId: "vienna", by: "server" });
    expect(detectHouse({ houses, answering: ["vienna", "beach"], rememberedForNetwork: "beach", fallback: "vienna" })).toEqual({ houseId: "beach", by: "server" });
    expect(detectHouse({ houses, answering: ["vienna", "beach"], fallback: "vienna" })).toEqual({ houseId: "vienna", by: "fallback" });
    // The remembered network alone never decides: two houses can share an address range.
    expect(detectHouse({ houses, answering: [], rememberedForNetwork: "beach", fallback: "vienna" })).toEqual({ houseId: "vienna", by: "fallback" });
    // A server the device isn't paired with is no answer.
    expect(detectHouse({ houses, answering: ["elsewhere"], fallback: "vienna" })).toEqual({ houseId: "vienna", by: "fallback" });
  });

  it("falls back to a house it holds, or none", () => {
    expect(detectHouse({ houses, fallback: "beach" })).toEqual({ houseId: "beach", by: "fallback" });
    expect(detectHouse({ houses, fallback: "gone" })).toEqual({ houseId: null, by: "fallback" });
    expect(detectHouse({ houses: [], location: at(VIENNA.area!), fallback: null })).toEqual({ houseId: null, by: "fallback" });
  });

  it("skips a house without an area when using location", () => {
    const noArea = { ...VIENNA, area: null };
    expect(detectHouse({ houses: [noArea, BEACH], location: at(VIENNA.area!), wifiName: "Berry", fallback: "beach" })).toEqual({ houseId: "vienna", by: "wifi" });
  });
});
