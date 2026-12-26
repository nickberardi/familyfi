import type { Words } from "@/i18n/words";
import { ApiError, type ApiRequest } from "./api-client";
import type { EndpointCredential } from "./companion-trust";
import {
  claimHousehold,
  lookupRoutes,
  refreshRoutes,
  renewPaired,
  verifyHousehold,
  PAIRING_CODE_OTHER_CLIENT,
  type ConnectionProfile,
  type PairingClient,
  type PendingEnrollment,
  type StoredSession,
} from "./companion-pairing";
import { PairingCodeError } from "./pairing-code";
import { createCompanionRequest, networkKey, type DeviceNetwork, type Transport } from "./companion-request";

/**
 * A paired phone's session: what it keeps between launches, and the steps that change it. Plain
 * TypeScript, so a native client wraps it in its own provider, as the web wraps the household store.
 * Nothing is kept until it verified: the profile is written only after the household's identity and
 * signed manifest checked out. Pairing is the sign-in: a paired phone is signed in, and a phone whose
 * session ends is no longer paired, so it pairs again with a new code.
 */

/** The platform's secure storage (the Keychain or Keystore). */
export type SecureStorage = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
};

const PROFILE = "connectionProfile";
const EDGE = "edgeCredentials";
const SESSION = "bearerSession";
const ANSWERED = "routesAnswered";

export type SessionVault = ReturnType<typeof createSessionVault>;

export function createSessionVault(storage: SecureStorage) {
  const read = async <T>(key: string): Promise<T | null> => {
    const value = await storage.get(key);
    if (!value) return null;
    try {
      return JSON.parse(value) as T;
    } catch {
      // Unreadable: treat as absent, so the phone pairs again rather than half-trusting.
      await storage.delete(key);
      return null;
    }
  };
  return {
    profile: () => read<ConnectionProfile>(PROFILE),
    edgeCredentials: async () => (await read<EndpointCredential[]>(EDGE)) ?? [],
    session: () => read<StoredSession>(SESSION),
    async savePairing(profile: ConnectionProfile, edgeCredentials: EndpointCredential[], session: StoredSession) {
      // A new pairing starts with no remembered routes, even where an old one could not be forgotten.
      await storage.delete(ANSWERED);
      await storage.set(PROFILE, JSON.stringify(profile));
      await storage.set(EDGE, JSON.stringify(edgeCredentials));
      await storage.set(SESSION, JSON.stringify(session));
    },
    async saveRoutes(profile: ConnectionProfile, edgeCredentials: EndpointCredential[]) {
      await storage.set(PROFILE, JSON.stringify(profile));
      await storage.set(EDGE, JSON.stringify(edgeCredentials));
    },
    /** Only the profile, for a refresh that moved nothing but its signed sequence. */
    saveProfile: (profile: ConnectionProfile) => storage.set(PROFILE, JSON.stringify(profile)),
    saveSession: (session: StoredSession) => storage.set(SESSION, JSON.stringify(session)),
    /** The route that last answered on each network (`networkKey`), so a launch starts there. */
    routesAnswered: async () => (await read<Record<string, string>>(ANSWERED)) ?? {},
    saveRoutesAnswered: (answered: Record<string, string>) => storage.set(ANSWERED, JSON.stringify(answered)),
    /** Forgetting the household removes everything; the phone must pair again. */
    async forget() {
      await Promise.all([storage.delete(SESSION), storage.delete(EDGE), storage.delete(PROFILE), storage.delete(ANSWERED)]);
    },
  };
}

/** Where a launch lands: pairing, or the household once paired (pairing signs the phone in). */
export type SessionStatus = "loading" | "unpaired" | "signedIn";

export type CompanionSessionState = {
  status: SessionStatus;
  profile: ConnectionProfile | null;
  session: StoredSession | null;
  /** A household that verified and awaits the person's decision; it holds the unspent code, so it is never stored. */
  pending: PendingEnrollment | null;
  /** The route that last answered on the network the device is on now. */
  activeRouteId: string | null;
  /**
   * `nothing` once the lookup service was asked, because no route answered, and had no newer routes;
   * cleared when a route answers. The Connection screen says so beside Finding home.
   */
  lookedUp: "nothing" | null;
};

export type CompanionSession = ReturnType<typeof createCompanionSession>;

export function createCompanionSession(deps: {
  transport: Transport;
  storage: SecureStorage;
  deviceName: () => string;
  /** Which client this is, so it spends only a code made for it: the app by default. */
  client?: PairingClient;
  /** The installed app's version, sent when pairing and refreshing so the household knows what each device runs. */
  appVersion?: string | null;
  /** The language on screen, asked as a request fails; English when absent, as before a language is known. */
  words?: () => Words;
}) {
  const { transport, deviceName } = deps;
  const client = deps.client ?? "app";
  const vault = createSessionVault(deps.storage);
  let state: CompanionSessionState = { status: "loading", profile: null, session: null, pending: null, activeRouteId: null, lookedUp: null };
  let credentials: EndpointCredential[] = [];
  /** The network the device is on, and the route that last answered on each network it has been on. */
  let network: DeviceNetwork | null = null;
  let answered: Record<string, string> = {};
  const listeners = new Set<() => void>();
  const set = (patch: Partial<CompanionSessionState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  const connection = {
    words: deps.words,
    routes: () => state.profile?.endpoints ?? [],
    edgeCredentials: () => credentials,
    activeRouteId: () => state.activeRouteId,
    network: () => network,
    onRoute: (route: { id: string }, askedOn: DeviceNetwork | null) => {
      // An answer that arrives after the device changed network, or for routes the phone no longer
      // holds, says nothing about where to start now.
      const now = network ? networkKey(network) : null;
      if ((askedOn ? networkKey(askedOn) : null) !== now) return;
      if (!state.profile?.endpoints.some((endpoint) => endpoint.id === route.id)) return;
      if (state.activeRouteId !== route.id || state.lookedUp) set({ activeRouteId: route.id, lookedUp: null });
      // Kept for the next launch on this network; a phone that can't store it just starts in manifest order.
      if (!network) return;
      const key = networkKey(network);
      if (answered[key] === route.id) return;
      answered = { ...answered, [key]: route.id };
      void vault.saveRoutesAnswered(answered).catch(() => undefined);
    },
  };
  /** Look-ups at most this often: a phone with no signal must not ask on every request. */
  const LOOKUP_INTERVAL_MS = 60_000;
  let lookedUpAt = -Infinity;
  let looking: Promise<boolean> | null = null;
  /**
   * Looks the household up when no route answered, and keeps a newer signed route list. One at a time,
   * and at most once a minute.
   */
  const lookUp = (): Promise<boolean> => {
    looking ??= (async () => {
      const asked = state.profile;
      if (!asked?.lookup || Date.now() - lookedUpAt < LOOKUP_INTERVAL_MS) return false;
      lookedUpAt = Date.now();
      const held = credentials;
      // Kept only while nothing changed meanwhile: a refresh that landed is newer, and a forget or
      // re-pairing means the answer is for a household the phone no longer holds.
      const unchanged = () => state.profile === asked && credentials === held;
      // `undefined` when the lookup service itself could not be reached, `null` when it answered without a
      // newer address (nothing newer, or an answer it could not use): either way there is no new address.
      const next = await lookupRoutes(transport, asked, held).catch(() => undefined);
      if (!next) {
        if (next === null && unchanged()) set({ lookedUp: "nothing" });
        return false;
      }
      if (!unchanged()) return false;
      await vault.saveRoutes(next.profile, next.edgeCredentials).catch(() => undefined);
      if (!unchanged()) {
        // Changed while it was saved: put back what the phone holds now.
        await (state.profile ? vault.saveRoutes(state.profile, credentials) : vault.forget()).catch(() => undefined);
        return false;
      }
      credentials = next.edgeCredentials;
      set({ profile: next.profile, activeRouteId: null, lookedUp: null });
      return true;
    })().finally(() => {
      looking = null;
    });
    return looking;
  };
  /** One request over the trusted routes with the bearer held at the moment it is sent. */
  const send: ApiRequest = createCompanionRequest(transport, {
    ...connection,
    lookUp,
    token: () => state.session?.token ?? null,
    // Kept answers are for this household, this paired device and whoever it is signed in as.
    cacheScope: () => {
      const { profile, session } = state;
      if (!profile || !session) return null;
      return [profile.instanceId, profile.deviceId, session.session.kind, session.session.username, session.session.personId ?? ""].join("|");
    },
  });
  /** The refresh call carries no bearer: its refresh token is the credential. */
  const sendUnsigned: ApiRequest = createCompanionRequest(transport, { ...connection, lookUp, token: () => null });

  let renewing: Promise<void> | null = null;
  /**
   * Trades the refresh token for a new bearer, one renewal at a time: requests that find the bearer
   * expiring together wait for the same one, so a refresh token is never spent twice. A refused
   * token (spent, reused, revoked or expired) means the household ended this phone's pairing, so the
   * phone forgets it and pairs again; a route that cannot be reached, or a server that fails to
   * answer (5xx, 429), leaves the session as it is, to try again.
   */
  function renew(): Promise<void> {
    renewing ??= (async () => {
      const asked = state.profile;
      const held = state.session;
      if (!asked || !held?.refreshToken) throw new ApiError("Signed out.", 401, "unauthorized"); // not shown: the pairing screen replaces it
      try {
        const next = await renewPaired(sendUnsigned, held.refreshToken, deps.appVersion);
        // Forgotten or paired again while it was asked: the answer is for a session the phone no longer holds.
        if (!holds(asked) || state.session !== held) return;
        // The server has already replaced the old refresh token: hold the new one even if storing it
        // fails, so this launch keeps working. The next launch then holds the replaced token, which
        // the server refuses after its grace, and pairs again.
        set({ session: next });
        await vault.saveSession(next).catch(() => undefined);
      } catch (error) {
        if (refused(error) && holds(asked) && state.session === held) {
          // Forgotten here first: a store that fails to forget must not leave the phone looking
          // paired with a refused token.
          await lose();
          throw new ApiError(error.message, 401, error.code);
        }
        throw error;
      }
    })().finally(() => {
      renewing = null;
    });
    return renewing;
  }

  /** The server refused the refresh token itself (400 malformed, 401, 403 spent, reused, revoked or expired). */
  const refused = (error: unknown): error is ApiError =>
    error instanceof ApiError && (error.status === 400 || error.status === 401 || error.status === 403);

  /** The bearer runs out within this, so it is renewed first rather than refused mid-request. */
  const RENEW_AHEAD_MS = 60_000;
  const expiring = () => {
    const expires = state.session ? Date.parse(state.session.session.expiresAt) : NaN;
    return Boolean(state.session?.refreshToken) && Number.isFinite(expires) && expires - Date.now() < RENEW_AHEAD_MS;
  };

  /**
   * Requests for the signed-in household, over its trusted routes. A bearer about to expire is
   * renewed first, and a request the server refuses as unauthenticated is renewed and sent once more
   * (it was refused before it could change anything). A renewal that cannot reach the server, or
   * that the server fails to answer, is left to the request. A request refused because another
   * renewal replaced its bearer meanwhile is sent again with the new one, without renewing again.
   */
  const request: ApiRequest = async <T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> => {
    if (expiring()) await renew().catch((error: unknown) => {
      if (refused(error)) throw error;
    });
    const sentWith = state.session?.token ?? null;
    try {
      return await send<T>(path, init);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401 || !state.session?.refreshToken) throw error;
      if (state.session.token === sentWith) await renew();
      return send<T>(path, init);
    }
  };

  /** Still paired with the household `asked` was for: not forgotten, nor replaced by another pairing. */
  const holds = (asked: ConnectionProfile) =>
    state.profile?.instanceId === asked.instanceId && state.profile.deviceId === asked.deviceId;
  /**
   * Revokes this phone on the server with the routes and session it held, renewing the bearer first if
   * it has run out. It starts at the route that last answered on the network the phone was on, and
   * moves to the next route when one can't be reached: revoking itself twice ends the same as once,
   * and a phone unpaired away from home otherwise stops at its home route and stays paired there.
   */
  const revokeOnServer = async (
    profile: ConnectionProfile,
    edge: EndpointCredential[],
    held: StoredSession,
    from: { activeRouteId: string | null; network: DeviceNetwork | null } = { activeRouteId: null, network },
  ) => {
    const over = (token: string | null) =>
      createCompanionRequest(transport, {
        words: deps.words,
        routes: () => profile.endpoints,
        edgeCredentials: () => edge,
        token: () => token,
        activeRouteId: () => from.activeRouteId,
        network: () => from.network,
        failover: true,
      });
    let token = held.token;
    if (held.refreshToken && Date.parse(held.session.expiresAt) - Date.now() < RENEW_AHEAD_MS) {
      token = (await renewPaired(over(null), held.refreshToken, deps.appVersion).catch(() => null))?.token ?? token;
    }
    await over(token)(`/api/v1/paired/devices/${encodeURIComponent(profile.deviceId)}`, { method: "DELETE" }).catch(() => undefined);
  };

  /**
   * The phone is no longer paired (unpaired, or the household ended its session): it forgets the
   * household at once and lands on setup. Storage that fails to forget does not keep it paired.
   */
  const lose = async () => {
    credentials = [];
    answered = {};
    set({ profile: null, session: null, pending: null, activeRouteId: null, lookedUp: null, status: "unpaired" });
    await vault.forget().catch(() => undefined);
  };

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    request,
    /** Reads what the phone kept, and lands the launch. Storage that cannot be read (a lost key) lands on setup, where pairing again replaces it. */
    async load() {
      let stored;
      try {
        stored = await Promise.all([vault.profile(), vault.session(), vault.edgeCredentials()]);
      } catch {
        credentials = [];
        set({ profile: null, session: null, status: "unpaired" });
        return;
      }
      const [profile, session, edge] = stored;
      answered = profile && session ? await vault.routesAnswered().catch(() => ({})) : {};
      // A pairing without its session (one kept from before pairing signed in) is no pairing at all.
      if (!profile || !session) {
        await lose();
        return;
      }
      credentials = edge;
      set({ profile, session, status: "signedIn", activeRouteId: network ? (answered[networkKey(network)] ?? null) : null });
    },
    /**
     * The device moved to another network (or reports the one it is on at launch): requests start at
     * the route that last answered on it, else in that network's order (`orderRoutes`), rather than at
     * a route that answered on the network it just left.
     */
    setNetwork(next: DeviceNetwork | null) {
      const changed = (network ? networkKey(network) : null) !== (next ? networkKey(next) : null);
      network = next;
      if (changed) set({ activeRouteId: next ? (answered[networkKey(next)] ?? null) : null });
    },
    /** Reads a pairing code and verifies the household it names. Throws; `pairingErrorMessage` words it. */
    async verify(code: string) {
      set({ pending: await verifyHousehold(transport, code, client, deps.words) });
    },
    /**
     * The explicit trust action: spends the code, which signs the phone in, and keeps the household
     * only if its manifest verifies.
     */
    async trust() {
      if (!state.pending) return;
      const claimed = await claimHousehold(transport, state.pending, deviceName(), deps.appVersion, deps.words);
      // The code's client type is unsigned text, so what the claim signed the device in as decides:
      // FamilyFi Me keeps only a sign-in for its group (a child's, or on a TV a Things group's), and the
      // app never keeps one. Any other is revoked at once and never stored.
      const forGroup = claimed.session.session.kind === "person" && Boolean(claimed.session.session.personId);
      if (forGroup !== (client === "me" || client === "me-tv")) {
        set({ pending: null });
        void revokeOnServer(claimed.profile, claimed.edgeCredentials, claimed.session);
        throw new PairingCodeError(PAIRING_CODE_OTHER_CLIENT[client]);
      }
      await vault.savePairing(claimed.profile, claimed.edgeCredentials, claimed.session);
      credentials = claimed.edgeCredentials;
      // A new pairing remembers no routes, even one made without unpairing first.
      answered = {};
      set({ pending: null, profile: claimed.profile, session: claimed.session, status: "signedIn", activeRouteId: null, lookedUp: null });
    },
    /** "Not my household — start over": drops the unspent code. */
    reject: () => set({ pending: null }),
    /**
     * "Unpair this phone": forgets the household at once, so the phone pairs again with a new code,
     * and revokes it on the server in the background, which also revokes the Watches it set up. It
     * revokes with the session it held, renewed first when its bearer has run out; unreachable, the
     * household keeps the record until an administrator revokes it.
     */
    async unpair() {
      const { profile, session, activeRouteId } = state;
      const edge = credentials;
      const from = { activeRouteId, network };
      await lose();
      if (profile && session) void revokeOnServer(profile, edge, session, from);
    },
    /** The household ended this phone's session (it answers 401): the phone is no longer paired. */
    lost: () => lose(),
    /** Re-reads the routes, keeping them only from a manifest the trusted key signed. */
    async refresh() {
      const asked = state.profile;
      if (!asked) return;
      const next = await refreshRoutes(request, asked, credentials);
      // Forgotten or re-paired while it was asked: the answer is for a household the phone no longer holds.
      if (!holds(asked)) return;
      // Run on every household refresh: unchanged routes are not announced. Every manifest carries a
      // newer sequence, though, which is kept quietly: a looked-up copy must be newer than it.
      const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
      const routes = (profile: ConnectionProfile | null) => (profile ? { ...profile, sequence: null } : null);
      if (same(routes(next.profile), routes(state.profile)) && same(next.edgeCredentials, credentials)) {
        if (next.profile.sequence === state.profile?.sequence) return;
        await vault.saveProfile(next.profile);
        if (!holds(asked)) {
          await (state.profile ? vault.saveProfile(state.profile) : vault.forget());
          return;
        }
        state = { ...state, profile: next.profile };
        return;
      }
      await vault.saveRoutes(next.profile, next.edgeCredentials);
      if (!holds(asked)) {
        // Forgotten or re-paired while it was saved: put back what the phone holds now.
        await (state.profile ? vault.saveRoutes(state.profile, credentials) : vault.forget());
        return;
      }
      credentials = next.edgeCredentials;
      set({ profile: next.profile });
    },
  };
}
