import type { CompanionSession } from "./companion-session";
import type { DeviceNetwork } from "./companion-request";
import {
  detectHouse,
  type HouseCandidate,
  type HouseDecision,
  type HouseSignals,
} from "./house-detect";
import type { HouseArea } from "./house-area";

/**
 * Works out which of its houses a device paired with more than one is at: it asks each house's own
 * FamilyFi about itself (`GET /connection`: its area, Wi-Fi names and networks' address ranges), adds
 * what the device reads itself (the Wi-Fi it is on, and its location and Wi-Fi name where it may),
 * and lets `detectHouse` decide. Nothing is kept between checks (a device may keep what each house said, through `onDescribed`), and nothing the device reads about
 * itself is sent anywhere.
 *
 * Shared by the parent app and FamilyFi Me: each gives it its houses and whichever signals its
 * platform allows, and applies the house it decides.
 */

/** The house a server describes on `GET /connection` (API 2.2.0); servers before it leave it out. */
export type ConnectionHouseInfo = {
  area: HouseArea | null;
  wifiNames: string[];
  subnets?: string[];
};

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
  /**
   * What each house said about itself on a check, for a device that decides again later without
   * asking (FamilyFi Me keeps the areas, so a location wake in the background needs no network).
   * Not called for a check a later one overtook. A house it couldn't reach comes as `unknown`, with
   * nothing described, so a caller keeps what that house said before. A throw is ignored.
   */
  onDescribed?: (houses: HouseCandidate[]) => void;
}) {
  /** Asks one house about itself; a house that can't be reached, or an older server, says nothing. */
  const describe = async ({
    id,
    session,
  }: {
    id: string;
    session: CompanionSession;
  }): Promise<HouseCandidate> => {
    const info = await session
      .request<{ house?: ConnectionHouseInfo }>("/api/v1/connection")
      .then((status) => status.house ?? null)
      .catch(() => null);
    return {
      id,
      area: info?.area ?? null,
      wifiNames: info?.wifiNames ?? [],
      subnets: info?.subnets ?? [],
      ...(info === null ? { unknown: true } : {}),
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
      const [described, location, wifiName] = await Promise.all([
        Promise.all(houses.map(describe)),
        deps.location?.().catch(() => null) ?? Promise.resolve(null),
        deps.wifiName?.().catch(() => null) ?? Promise.resolve(null),
      ]);
      if (run !== latest) return null;
      try {
        deps.onDescribed?.(described);
      } catch {
        // Keeping the descriptions never stops the decision.
      }
      return detectHouse({
        houses: described,
        location,
        wifiName,
        wifiSubnet: network?.kind === "wifi" ? (network.key ?? null) : null,
        fallback: deps.fallback(),
      });
    },
  };
}

export type HouseDetector = ReturnType<typeof createHouseDetector>;
