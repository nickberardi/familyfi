import type { CompanionSession, SecureStorage } from "./companion-session";
import { networkKey, type DeviceNetwork } from "./companion-request";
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
 * Works out which of its houses a device paired with more than one is at, and keeps track of it:
 * it asks each house's own FamilyFi about itself (`GET /connection`: its area and Wi-Fi names), notes
 * which answered over its home network, adds what the device may read itself (its location, the
 * Wi-Fi name), and lets `detectHouse` decide. A decision a signal made is remembered for the network
 * the device is on, which breaks a later tie between servers that both answer there.
 *
 * Shared by the parent app and FamilyFi Me: each gives it its houses and whichever signals its
 * platform allows, and applies the house it decides.
 */

/** The house a server describes on `GET /connection` (API 2.2.0); servers before it leave it out. */
export type ConnectionHouseInfo = {
  area: HouseArea | null;
  wifiNames: string[];
};

/**
 * Whether a house's own server answered on the network the device is on: the route it last answered
 * on here is on the home network (a `lan` route at a private address). A route on a public name may
 * answer from anywhere, so it says nothing about where the device is.
 */
export function answersAtHome(
  routes: readonly Pick<ConnectionRoute, "id" | "url" | "transport">[],
  activeRouteId: string | null,
): boolean {
  const route = routes.find((candidate) => candidate.id === activeRouteId);
  if (!route || route.transport !== "lan") return false;
  try {
    return isPrivateOrigin(new URL(route.url).origin);
  } catch {
    return false;
  }
}

const REMEMBERED = "houses.byNetwork";

export function createHouseDetector(deps: {
  /** The houses the device is paired with. */
  houses: () => readonly { id: string; session: CompanionSession }[];
  /** The network the device is on now. */
  network: () => DeviceNetwork | null;
  /** The device's secure storage, where the house each network was is kept. */
  storage: SecureStorage;
  /** The house to show when nothing decides: the parent app's last, FamilyFi Me's main. */
  fallback: () => string | null;
  /** Where the device is, when it may look (never sent anywhere). */
  location?: () => Promise<HouseSignals["location"]>;
  /** The Wi-Fi name the device is on, when it may read it. */
  wifiName?: () => Promise<string | null>;
}) {
  let remembered: Record<string, string> | null = null;
  const readRemembered = async () => {
    if (remembered) return remembered;
    try {
      const raw = await deps.storage.get(REMEMBERED);
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      remembered =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, string>)
          : {};
    } catch {
      remembered = {};
    }
    return remembered;
  };
  const remember = async (network: DeviceNetwork | null, houseId: string) => {
    if (!network) return;
    const known = await readRemembered();
    const key = networkKey(network);
    if (known[key] === houseId) return;
    remembered = { ...known, [key]: houseId };
    await deps.storage
      .set(REMEMBERED, JSON.stringify(remembered))
      .catch(() => undefined);
  };

  /** Asks one house about itself; a house that can't be reached, or an older server, says nothing. */
  const describe = async ({
    id,
    session,
  }: {
    id: string;
    session: CompanionSession;
  }) => {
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
        info !== null && answersAtHome(profile?.endpoints ?? [], activeRouteId),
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
      const [described, location, wifiName, known] = await Promise.all([
        Promise.all(houses.map(describe)),
        deps.location?.().catch(() => null) ?? Promise.resolve(null),
        deps.wifiName?.().catch(() => null) ?? Promise.resolve(null),
        readRemembered(),
      ]);
      if (run !== latest) return null;
      const decision = detectHouse({
        houses: described.map((house) => house.candidate),
        location,
        wifiName,
        answering: described
          .filter((house) => house.home)
          .map((house) => house.candidate.id),
        rememberedForNetwork: network
          ? (known[networkKey(network)] ?? null)
          : null,
        fallback: deps.fallback(),
      });
      if (decision.by !== "fallback" && decision.houseId !== null)
        await remember(network, decision.houseId);
      return run === latest ? decision : null;
    },
  };
}

export type HouseDetector = ReturnType<typeof createHouseDetector>;
