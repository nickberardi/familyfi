import type { CompanionSession } from "./companion-session";
import type { DeviceNetwork } from "./companion-request";
import { isPrivateOrigin } from "./connection-routes";
import {
  detectHouse,
  type HouseCandidate,
  type HouseDecision,
  type HouseSignals,
} from "./house-detect";
import type { HouseArea } from "./house-area";
import type { ConnectionRoute } from "./types";

/**
 * Works out which of its houses a device paired with more than one is at: it asks each house's own
 * FamilyFi about itself (`GET /connection`: its area and Wi-Fi names), notes which answered over its
 * home network, adds what the device may read itself (its location, the Wi-Fi name), and lets
 * `detectHouse` decide. Nothing is kept between checks.
 *
 * Shared by the parent app and FamilyFi Me: each gives it its houses and whichever signals its
 * platform allows, and applies the house it decides.
 */

/** The house a server describes on `GET /connection` (API 2.2.0); servers before it leave it out. */
export type ConnectionHouseInfo = {
  area: HouseArea | null;
  wifiNames: string[];
};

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

/** Whether an IPv4 address is inside a subnet written as the device reports it ("192.168.1.0/24"). */
export function inSubnet(address: string, subnet: string): boolean {
  const [base, bits] = subnet.split("/");
  const ip = ipv4(address);
  const network = base === undefined ? null : ipv4(base);
  const prefix = Number(bits);
  if (
    ip === null ||
    network === null ||
    !Number.isInteger(prefix) ||
    prefix < 1 ||
    prefix > 32
  )
    return false;
  const size = 2 ** (32 - prefix);
  return Math.floor(ip / size) === Math.floor(network / size);
}

/**
 * Whether a house's own server answered on the Wi-Fi network the device is on: the route it last
 * answered on is a `lan` route at a private address inside the device's own Wi-Fi subnet. A public
 * name may answer from anywhere, and a house reached over a VPN between houses sits on another
 * subnet, so neither says where the device is.
 */
export function answersAtHome(
  routes: readonly Pick<ConnectionRoute, "id" | "url" | "transport">[],
  activeRouteId: string | null,
  wifiSubnet: string | null,
): boolean {
  const route = routes.find((candidate) => candidate.id === activeRouteId);
  if (!route || route.transport !== "lan" || !wifiSubnet) return false;
  try {
    const url = new URL(route.url);
    return isPrivateOrigin(url.origin) && inSubnet(url.hostname, wifiSubnet);
  } catch {
    return false;
  }
}

export function createHouseDetector(deps: {
  /** The houses the device is paired with. */
  houses: () => readonly { id: string; session: CompanionSession }[];
  /** The network the device is on now. */
  network: () => DeviceNetwork | null;
  /** The house to show when nothing decides: the parent app's shown now, FamilyFi Me's main. */
  fallback: () => string | null;
  /** Where the device is, when it may look (never sent anywhere). */
  location?: () => Promise<HouseSignals["location"]>;
  /** The Wi-Fi name the device is on, when it may read it. */
  wifiName?: () => Promise<string | null>;
}) {
  /**
   * Asks one house about itself; a house that can't be reached, or an older server, says nothing.
   * Only on Wi-Fi, inside its subnet, does an answer at home count.
   */
  const describe = async (
    { id, session }: { id: string; session: CompanionSession },
    wifiSubnet: string | null,
  ) => {
    const info = await session
      .request<{ house?: ConnectionHouseInfo }>("/api/v1/connection")
      .then((status) => status.house ?? null)
      .catch(() => null);
    const { profile, activeRouteId } = session.getState();
    const candidate: HouseCandidate = {
      id,
      area: info?.area ?? null,
      wifiNames: info?.wifiNames ?? [],
    };
    return {
      candidate,
      home:
        info !== null &&
        answersAtHome(profile?.endpoints ?? [], activeRouteId, wifiSubnet),
    };
  };

  let latest = 0;
  return {
    /**
     * Decides which house the device is at now. Resolves to null when a later check started
     * meanwhile, whose answer wins.
     */
    async check(): Promise<HouseDecision | null> {
      const run = ++latest;
      const houses = deps.houses();
      const network = deps.network();
      const wifiSubnet =
        network?.kind === "wifi" ? (network.key ?? null) : null;
      const [described, location, wifiName] = await Promise.all([
        Promise.all(houses.map((house) => describe(house, wifiSubnet))),
        deps.location?.().catch(() => null) ?? Promise.resolve(null),
        deps.wifiName?.().catch(() => null) ?? Promise.resolve(null),
      ]);
      if (run !== latest) return null;
      return detectHouse({
        houses: described.map((house) => house.candidate),
        location,
        wifiName,
        answering: described
          .filter((house) => house.home)
          .map((house) => house.candidate.id),
        fallback: deps.fallback(),
      });
    },
  };
}

export type HouseDetector = ReturnType<typeof createHouseDetector>;
