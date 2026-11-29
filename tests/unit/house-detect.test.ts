import { describe, expect, it } from "vitest";
import { detectHouse, distanceMeters, type HouseCandidate } from "@/lib/house-detect";

const TOWN: HouseCandidate = { id: "town", area: { latitude: 38.8977, longitude: -77.0365, radiusMeters: 200 }, wifiNames: ["Home", "Shared Things"] };
const LAKE: HouseCandidate = { id: "lake", area: { latitude: 38.9784, longitude: -76.491, radiusMeters: 200 }, wifiNames: ["Lake", "Shared Things"] };
const houses = [TOWN, LAKE];
const at = (area: { latitude: number; longitude: number }, accuracyMeters = 20) => ({ latitude: area.latitude, longitude: area.longitude, accuracyMeters });

describe("which house a device is at", () => {
  it("measures distance on the Earth", () => {
    expect(distanceMeters(TOWN.area!, TOWN.area!)).toBe(0);
    // About 0.001 degrees of latitude is 111 metres anywhere.
    expect(distanceMeters({ latitude: 0, longitude: 0 }, { latitude: 0.001, longitude: 0 })).toBeCloseTo(111.2, 0);
    // The two houses here are roughly 48 km apart.
    expect(distanceMeters(TOWN.area!, LAKE.area!) / 1000).toBeCloseTo(48, -1);
  });

  it("decides by the area the device is inside, before anything else", () => {
    expect(detectHouse({ houses, location: at(LAKE.area!), wifiName: "Home", answering: ["town"], fallback: "town" })).toEqual({ houseId: "lake", by: "area" });
  });

  it("ignores a location outside every area, or too rough for the circle", () => {
    const outside = { latitude: TOWN.area!.latitude + 0.01, longitude: TOWN.area!.longitude };
    expect(detectHouse({ houses, location: at(outside), wifiName: "Lake", fallback: "town" })).toEqual({ houseId: "lake", by: "wifi" });
    expect(detectHouse({ houses, location: at(TOWN.area!, 1500), fallback: "lake" })).toEqual({ houseId: "lake", by: "fallback" });
  });

  it("picks the nearer centre where two areas overlap", () => {
    const near = { id: "near", area: { latitude: 0, longitude: 0, radiusMeters: 500 }, wifiNames: [] };
    const far = { id: "far", area: { latitude: 0.003, longitude: 0, radiusMeters: 500 }, wifiNames: [] };
    expect(detectHouse({ houses: [far, near], location: { latitude: 0.001, longitude: 0, accuracyMeters: 10 }, fallback: null })).toEqual({ houseId: "near", by: "area" });
  });

  it("decides by a Wi-Fi name only one house broadcasts", () => {
    expect(detectHouse({ houses, wifiName: "Home", fallback: "lake" })).toEqual({ houseId: "town", by: "wifi" });
    // Both houses broadcast it: the next signal decides.
    expect(detectHouse({ houses, wifiName: "Shared Things", answering: ["lake"], fallback: "town" })).toEqual({ houseId: "lake", by: "server" });
    expect(detectHouse({ houses, wifiName: "Cafe", fallback: "town" })).toEqual({ houseId: "town", by: "fallback" });
  });

  it("decides by the one house whose server answers, and by the remembered network only between several", () => {
    expect(detectHouse({ houses, answering: ["town"], fallback: "lake" })).toEqual({ houseId: "town", by: "server" });
    expect(detectHouse({ houses, answering: ["town", "lake"], rememberedForNetwork: "lake", fallback: "town" })).toEqual({ houseId: "lake", by: "server" });
    expect(detectHouse({ houses, answering: ["town", "lake"], fallback: "town" })).toEqual({ houseId: "town", by: "fallback" });
    // The remembered network alone never decides: two houses can share an address range.
    expect(detectHouse({ houses, answering: [], rememberedForNetwork: "lake", fallback: "town" })).toEqual({ houseId: "town", by: "fallback" });
    // A server the device isn't paired with is no answer.
    expect(detectHouse({ houses, answering: ["elsewhere"], fallback: "town" })).toEqual({ houseId: "town", by: "fallback" });
  });

  it("falls back to a house it holds, or none", () => {
    expect(detectHouse({ houses, fallback: "lake" })).toEqual({ houseId: "lake", by: "fallback" });
    expect(detectHouse({ houses, fallback: "gone" })).toEqual({ houseId: null, by: "fallback" });
    expect(detectHouse({ houses: [], location: at(TOWN.area!), fallback: null })).toEqual({ houseId: null, by: "fallback" });
  });

  it("skips a house without an area when using location", () => {
    const noArea = { ...TOWN, area: null };
    expect(detectHouse({ houses: [noArea, LAKE], location: at(TOWN.area!), wifiName: "Home", fallback: "lake" })).toEqual({ houseId: "town", by: "wifi" });
  });

  it("treats the first house's empty id as a house, at every step", () => {
    const first = { ...TOWN, id: "" };
    const both = [first, LAKE];
    expect(detectHouse({ houses: both, location: at(TOWN.area!), fallback: "lake" })).toEqual({ houseId: "", by: "area" });
    expect(detectHouse({ houses: both, wifiName: "Home", fallback: "lake" })).toEqual({ houseId: "", by: "wifi" });
    expect(detectHouse({ houses: both, answering: [""], fallback: "lake" })).toEqual({ houseId: "", by: "server" });
    expect(detectHouse({ houses: both, answering: ["", "lake"], rememberedForNetwork: "", fallback: "lake" })).toEqual({ houseId: "", by: "server" });
    expect(detectHouse({ houses: both, fallback: "" })).toEqual({ houseId: "", by: "fallback" });
  });
});
