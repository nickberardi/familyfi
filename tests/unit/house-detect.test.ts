import { describe, expect, it } from "vitest";
import { detectHouse, distanceMeters, inSubnet, type HouseCandidate } from "@/lib/house-detect";

const TOWN: HouseCandidate = { id: "town", area: { latitude: 38.8977, longitude: -77.0365, radiusMeters: 200 }, wifiNames: ["Home", "Shared Things"], subnets: ["10.1.2.0/24", "10.1.20.0/24"] };
const LAKE: HouseCandidate = { id: "lake", area: { latitude: 38.9784, longitude: -76.491, radiusMeters: 200 }, wifiNames: ["Lake", "Shared Things"], subnets: ["10.2.2.0/24", "10.2.20.0/24"] };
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
    expect(detectHouse({ houses, location: at(LAKE.area!), wifiName: "Home", wifiSubnet: "10.1.20.0/24", fallback: "town" })).toEqual({ houseId: "lake", by: "area" });
  });

  it("ignores a location outside every area, or too rough for the circle", () => {
    const outside = { latitude: TOWN.area!.latitude + 0.01, longitude: TOWN.area!.longitude };
    expect(detectHouse({ houses, location: at(outside), wifiName: "Lake", fallback: "town" })).toEqual({ houseId: "lake", by: "wifi" });
    expect(detectHouse({ houses, location: at(TOWN.area!, 1500), fallback: "lake" })).toEqual({ houseId: "lake", by: "fallback" });
  });

  it("picks the nearer centre where two areas overlap", () => {
    const near = { id: "near", area: { latitude: 0, longitude: 0, radiusMeters: 500 }, wifiNames: [], subnets: [] };
    const far = { id: "far", area: { latitude: 0.003, longitude: 0, radiusMeters: 500 }, wifiNames: [], subnets: [] };
    expect(detectHouse({ houses: [far, near], location: { latitude: 0.001, longitude: 0, accuracyMeters: 10 }, fallback: null })).toEqual({ houseId: "near", by: "area" });
  });

  it("decides by a Wi-Fi name only one house broadcasts", () => {
    expect(detectHouse({ houses, wifiName: "Home", fallback: "lake" })).toEqual({ houseId: "town", by: "wifi" });
    // Both houses broadcast it: the next signal decides.
    expect(detectHouse({ houses, wifiName: "Shared Things", wifiSubnet: "10.2.20.0/24", fallback: "town" })).toEqual({ houseId: "lake", by: "network" });
    expect(detectHouse({ houses, wifiName: "Cafe", fallback: "town" })).toEqual({ houseId: "town", by: "fallback" });
  });

  it("decides by the one house whose networks hold the Wi-Fi the device is on, and passes when several do", () => {
    // The phone on the house's home VLAN, while its FamilyFi sits on a server VLAN.
    expect(detectHouse({ houses, wifiSubnet: "10.1.20.0/24", fallback: "lake" })).toEqual({ houseId: "town", by: "network" });
    // Two houses on the same default range say nothing.
    const same = houses.map((house) => ({ ...house, subnets: ["192.168.1.0/24"] }));
    expect(detectHouse({ houses: same, wifiSubnet: "192.168.1.0/24", fallback: "town" })).toEqual({ houseId: "town", by: "fallback" });
    expect(detectHouse({ houses, wifiSubnet: "172.16.0.0/16", fallback: "town" })).toEqual({ houseId: "town", by: "fallback" });
    expect(detectHouse({ houses, wifiSubnet: null, fallback: "town" })).toEqual({ houseId: "town", by: "fallback" });
    // A broader network than any house's range may be another network that shares its start.
    const defaults = [{ ...TOWN, subnets: ["192.168.0.0/24"] }, { ...LAKE, subnets: ["10.2.0.0/24"] }];
    expect(detectHouse({ houses: defaults, wifiSubnet: "192.168.0.0/16", fallback: "lake" })).toEqual({ houseId: "lake", by: "fallback" });
    // A narrower one inside a range is that house's, and so is one address.
    expect(detectHouse({ houses, wifiSubnet: "10.2.20.128/25", fallback: "town" })).toEqual({ houseId: "lake", by: "network" });
    expect(detectHouse({ houses, wifiSubnet: "10.2.20.7", fallback: "town" })).toEqual({ houseId: "lake", by: "network" });
    // A device network with an impossible prefix holds nothing.
    expect(detectHouse({ houses, wifiSubnet: "10.2.20.0/33", fallback: "town" })).toEqual({ houseId: "town", by: "fallback" });
    // A range written without its prefix holds nothing.
    const bare = [{ ...TOWN, subnets: ["10.1.2.0"] }, LAKE];
    expect(detectHouse({ houses: bare, wifiSubnet: "10.1.2.0/24", fallback: "lake" })).toEqual({ houseId: "lake", by: "fallback" });
  });

  it("passes the Wi-Fi name and network steps while any house is unknown or has nothing to compare", () => {
    expect(detectHouse({ houses: [TOWN, { ...LAKE, unknown: true }], wifiName: "Home", wifiSubnet: "10.1.20.0/24", fallback: "lake" })).toEqual({ houseId: "lake", by: "fallback" });
    expect(detectHouse({ houses: [TOWN, { ...LAKE, subnets: [] }], wifiSubnet: "10.1.20.0/24", fallback: "lake" })).toEqual({ houseId: "lake", by: "fallback" });
    expect(detectHouse({ houses: [TOWN, { ...LAKE, wifiNames: [] }], wifiName: "Home", fallback: "lake" })).toEqual({ houseId: "lake", by: "fallback" });
    // The area still decides: where the device is doesn't depend on what another house says.
    expect(detectHouse({ houses: [TOWN, { ...LAKE, unknown: true }], location: at(TOWN.area!), fallback: "lake" })).toEqual({ houseId: "town", by: "area" });
  });

  it("reads a subnet as the device reports it", () => {
    expect(inSubnet("192.168.1.10", "192.168.1.0/24")).toBe(true);
    expect(inSubnet("192.168.2.10", "192.168.1.0/24")).toBe(false);
    expect(inSubnet("10.1.200.4", "10.1.0.0/16")).toBe(true);
    expect(inSubnet("familyfi.local", "192.168.1.0/24")).toBe(false);
    expect(inSubnet("192.168.1.10", "nonsense")).toBe(false);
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
    expect(detectHouse({ houses: both, wifiSubnet: "10.1.2.0/24", fallback: "lake" })).toEqual({ houseId: "", by: "network" });
    expect(detectHouse({ houses: both, fallback: "" })).toEqual({ houseId: "", by: "fallback" });
  });
});
