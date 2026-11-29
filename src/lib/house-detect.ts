import type { HouseArea } from "./house-area";

/**
 * Which of a family's houses a device is at, when each house runs its own FamilyFi and the device
 * is paired with more than one. Each signal is tried in turn, and the first that names one house
 * decides: the house's area (location), its Wi-Fi name, then its networks' address ranges holding
 * the Wi-Fi the device is on. Nothing decided: the fallback (the parent app's house shown now, FamilyFi Me's main house).
 *
 * Pure: the apps gather the signals (each where its platform allows) and call this.
 */
export type HouseCandidate = {
  id: string;
  area: HouseArea | null;
  wifiNames: readonly string[];
  /** The house's networks' address ranges ("192.168.1.0/24"). */
  subnets: readonly string[];
  /**
   * The house did not describe itself this time (unreachable, or an older server): its Wi-Fi names
   * and ranges are unknown, so the steps that compare them pass rather than name another house.
   */
  unknown?: boolean;
};

export type HouseSignals = {
  houses: readonly HouseCandidate[];
  /** Where the device is, when it may look; never sent anywhere. */
  location?: { latitude: number; longitude: number; accuracyMeters: number } | null;
  /** The Wi-Fi the device is on, when it may read its name. */
  wifiName?: string | null;
  /** The Wi-Fi the device is on, as its subnet ("192.168.1.0/24"); null off Wi-Fi. */
  wifiSubnet?: string | null;
  /** The house to use when nothing decides. */
  fallback: string | null;
};

export type HouseDecision = {
  houseId: string | null;
  by: "area" | "wifi" | "network" | "fallback";
};

const EARTH_RADIUS_METERS = 6_371_008.8;

/** Distance between two points on the Earth, in metres (haversine). */
export function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * The house whose area holds the location. A fix less precise than the circle it would place the
 * device in says nothing; where two areas overlap, the nearer centre wins.
 */
function byArea(houses: readonly HouseCandidate[], location: NonNullable<HouseSignals["location"]>): string | null {
  const inside = houses
    .filter((house): house is HouseCandidate & { area: HouseArea } => house.area !== null)
    .map((house) => ({ id: house.id, radius: house.area.radiusMeters, distance: distanceMeters(location, house.area) }))
    .filter((house) => house.distance <= house.radius && location.accuracyMeters <= house.radius)
    .sort((a, b) => a.distance - b.distance);
  return inside[0]?.id ?? null;
}

/** The one house broadcasting this Wi-Fi name; none when no house does, or more than one does. */
function byWifi(houses: readonly HouseCandidate[], wifiName: string): string | null {
  // A house that lists none can't be compared: its names may simply not be read yet.
  if (houses.some((house) => house.unknown || house.wifiNames.length === 0)) return null;
  const matching = houses.filter((house) => house.wifiNames.includes(wifiName));
  return matching.length === 1 ? (matching[0]?.id ?? null) : null;
}

const ipv4 = (text: string): number | null => {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || Number(part) > 255) return null;
    value = value * 256 + Number(part);
  }
  return value;
};

/** Whether an IPv4 address is inside a subnet written as "192.168.1.0/24". */
export function inSubnet(address: string, subnet: string): boolean {
  const [base, bits] = subnet.split("/");
  const ip = ipv4(address);
  const network = base === undefined ? null : ipv4(base);
  const prefix = Number(bits);
  if (ip === null || network === null || !Number.isInteger(prefix) || prefix < 1 || prefix > 32) return false;
  const size = 2 ** (32 - prefix);
  return Math.floor(ip / size) === Math.floor(network / size);
}

/**
 * Whether a house's range holds the whole network the device reports ("192.168.1.0/24"; an address
 * alone is one address): a device on a broader network than the range may be on another network.
 */
function holdsNetwork(range: string, device: string): boolean {
  const [address = "", bits = "32"] = device.split("/");
  const devicePrefix = Number(bits);
  const rangePrefix = Number(range.split("/")[1]);
  // A range written without its prefix holds nothing, as `inSubnet` reads it.
  if (!Number.isInteger(rangePrefix) || !Number.isInteger(devicePrefix) || devicePrefix < 1 || devicePrefix > 32) return false;
  return rangePrefix <= devicePrefix && inSubnet(address, range);
}

/**
 * The one house whose networks hold the Wi-Fi the device is on; none when no house's do, or more
 * than one house's do (two houses on the same default range, joined by nothing).
 */
function bySubnet(houses: readonly HouseCandidate[], wifiSubnet: string): string | null {
  // A house with no ranges yet can't be compared: its Checkup may not have read them.
  if (houses.some((house) => house.unknown || house.subnets.length === 0)) return null;
  const matching = houses.filter((house) => house.subnets.some((subnet) => holdsNetwork(subnet, wifiSubnet)));
  return matching.length === 1 ? (matching[0]?.id ?? null) : null;
}

export function detectHouse(signals: HouseSignals): HouseDecision {
  const { houses } = signals;
  if (signals.location) {
    const id = byArea(houses, signals.location);
    if (id !== null) return { houseId: id, by: "area" };
  }
  if (signals.wifiName) {
    const id = byWifi(houses, signals.wifiName);
    if (id !== null) return { houseId: id, by: "wifi" };
  }
  if (signals.wifiSubnet) {
    const id = bySubnet(houses, signals.wifiSubnet);
    if (id !== null) return { houseId: id, by: "network" };
  }
  const fallback = signals.fallback != null && houses.some((house) => house.id === signals.fallback) ? signals.fallback : null;
  return { houseId: fallback, by: "fallback" };
}
