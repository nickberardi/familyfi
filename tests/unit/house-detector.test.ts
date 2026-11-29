import { describe, expect, it } from "vitest";
import type { CompanionSession } from "@/lib/companion-session";
import {
  createHouseDetector,
  type ConnectionHouseInfo,
} from "@/lib/house-detector";

/** A house's session: what `GET /connection` says about the house. */
function house(info: ConnectionHouseInfo | null | "unreachable") {
  return {
    request: async () => {
      if (info === "unreachable") throw new Error("unreachable");
      return info === null ? {} : { house: info };
    },
  } as unknown as CompanionSession;
}

const AREA = { latitude: 38.8977, longitude: -77.0365, radiusMeters: 200 };
const TOWN = {
  area: AREA,
  wifiNames: ["Home"],
  subnets: ["10.1.2.0/24", "10.1.20.0/24"],
};
const LAKE = {
  area: null,
  wifiNames: ["Home"],
  subnets: ["10.2.2.0/24", "10.2.20.0/24"],
};

describe("the device works out which house it is at", () => {
  it("picks the house whose networks hold the Wi-Fi the device is on", async () => {
    const detector = createHouseDetector({
      houses: () => [
        { id: "", session: house(TOWN) },
        { id: "house-1", session: house(LAKE) },
      ],
      network: () => ({ kind: "wifi", key: "10.2.20.0/24" }),
      fallback: () => "",
      // Both houses share a Wi-Fi name, so it says nothing.
      wifiName: async () => "Home",
    });
    expect(await detector.check()).toEqual({
      houseId: "house-1",
      by: "network",
    });
  });

  it("decides nothing by network off Wi-Fi", async () => {
    const detector = createHouseDetector({
      houses: () => [
        { id: "", session: house(TOWN) },
        { id: "house-1", session: house(LAKE) },
      ],
      network: () => ({ kind: "cellular" }),
      fallback: () => "",
    });
    expect(await detector.check()).toEqual({ houseId: "", by: "fallback" });
  });

  it("uses the house's area first, as each server describes itself", async () => {
    const detector = createHouseDetector({
      houses: () => [
        { id: "", session: house(TOWN) },
        { id: "house-1", session: house(LAKE) },
      ],
      network: () => ({ kind: "wifi", key: "10.2.20.0/24" }),
      fallback: () => "house-1",
      location: async () => ({
        latitude: AREA.latitude,
        longitude: AREA.longitude,
        accuracyMeters: 20,
      }),
    });
    expect(await detector.check()).toEqual({ houseId: "", by: "area" });
  });

  it("hands over what each house said about itself", async () => {
    const described: unknown[] = [];
    const detector = createHouseDetector({
      houses: () => [
        { id: "", session: house(TOWN) },
        { id: "house-1", session: house("unreachable") },
      ],
      network: () => null,
      fallback: () => "",
      onDescribed: (houses) => described.push(houses),
    });
    await detector.check();
    expect(described).toEqual([
      [
        { id: "", ...TOWN },
        { id: "house-1", area: null, wifiNames: [], subnets: [], unknown: true },
      ],
    ]);
  });

  it("still decides when keeping the descriptions fails", async () => {
    const detector = createHouseDetector({
      houses: () => [{ id: "", session: house(TOWN) }],
      network: () => ({ kind: "wifi", key: "10.1.20.0/24" }),
      fallback: () => "",
      onDescribed: () => {
        throw new Error("storage full");
      },
    });
    expect(await detector.check()).toEqual({ houseId: "", by: "network" });
  });

  it("falls back when no house can be told apart", async () => {
    const detector = createHouseDetector({
      houses: () => [
        { id: "", session: house("unreachable") },
        // An older server describes no house.
        { id: "house-1", session: house(null) },
      ],
      network: () => ({ kind: "wifi", key: "10.2.20.0/24" }),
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

  it("names no house by Wi-Fi or network while another house can't say what it has", async () => {
    const detector = createHouseDetector({
      houses: () => [
        // At this house, its FamilyFi restarting; the other answers over remote access.
        { id: "", session: house("unreachable") },
        {
          id: "house-1",
          session: house({ ...LAKE, subnets: ["192.168.1.0/24"] }),
        },
      ],
      network: () => ({ kind: "wifi", key: "192.168.1.0/24" }),
      fallback: () => "",
      wifiName: async () => "Home",
    });
    expect(await detector.check()).toEqual({ houseId: "", by: "fallback" });
  });

  it("lets the latest check win when two overlap", async () => {
    let release!: () => void;
    const slow = new Promise<void>((resolve) => (release = resolve));
    let calls = 0;
    let described = 0;
    const detector = createHouseDetector({
      houses: () => [{ id: "", session: house(TOWN) }],
      network: () => ({ kind: "wifi", key: "10.1.20.0/24" }),
      fallback: () => "",
      wifiName: async () => {
        if (calls++ === 0) await slow;
        return null;
      },
      onDescribed: () => void described++,
    });
    const first = detector.check();
    const second = await detector.check();
    release();
    expect(second).toEqual({ houseId: "", by: "network" });
    expect(await first).toBeNull();
    // Only the check that won says what the houses described.
    expect(described).toBe(1);
  });
});
