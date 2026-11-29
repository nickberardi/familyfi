import type { HouseArea } from "./house-area";

/**
 * Which of a family's houses a device is at, when each house runs its own FamilyFi and the device
 * is paired with more than one. Each signal is tried in turn, and the first that names one house
 * decides: the house's area (location), its Wi-Fi name, then its own server answering on this
 * network. The network the device remembers only breaks a tie between servers that both answer,
 * because two houses can share an address range. Nothing decided: the fallback (the parent app's
 * house used last, FamilyFi Me's main house).
 *
 * Pure: the apps gather the signals (each where its platform allows) and call this.
 */
export type HouseCandidate = {
  id: string;
  area: HouseArea | null;
  wifiNames: readonly string[];
};

export type HouseSignals = {
  houses: readonly HouseCandidate[];
  /** Where the device is, when it may look; never sent anywhere. */
  location?: { latitude: number; longitude: number; accuracyMeters: number } | null;
  /** The Wi-Fi the device is on, when it may read its name. */
  wifiName?: string | null;
  /** Houses whose own server answered on this network as itself (its signed identity, at its home address). */
  answering?: readonly string[];
  /** The house this network was the last time a signal decided. */
  rememberedForNetwork?: string | null;
  /** The house to use when nothing decides. */
  fallback: string | null;
};

export type HouseDecision = {
  houseId: string | null;
  by: "area" | "wifi" | "server" | "fallback";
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
  const matching = houses.filter((house) => house.wifiNames.includes(wifiName));
  return matching.length === 1 ? (matching[0]?.id ?? null) : null;
}

/** The one house whose server answered; between several, the one this network was before. */
function byServer(houses: readonly HouseCandidate[], answering: readonly string[], remembered: string | null | undefined): string | null {
  const known = new Set(houses.map((house) => house.id));
  const answered = [...new Set(answering)].filter((id) => known.has(id));
  if (answered.length === 1) return answered[0] ?? null;
  if (remembered != null && answered.includes(remembered)) return remembered;
  return null;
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
  if (signals.answering?.length) {
    const id = byServer(houses, signals.answering, signals.rememberedForNetwork);
    if (id !== null) return { houseId: id, by: "server" };
  }
  const fallback = signals.fallback != null && houses.some((house) => house.id === signals.fallback) ? signals.fallback : null;
  return { houseId: fallback, by: "fallback" };
}
