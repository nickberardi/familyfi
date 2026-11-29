import type { HouseList, HouseListState } from "./companion-houses";
import type { CompanionSession, SecureStorage } from "./companion-session";

/**
 * Which session the screens use, over the house list (`./companion-houses`): the house the device
 * shows now; the house being added while Add a house runs setup over it; the first house's while the
 * device is paired with none; and, until the houses are read, one that is still loading. Shared by the
 * FamilyFi app and FamilyFi Me, which hand it the house `createHouseDetector` decides.
 *
 * What belongs to the device rather than to a house (the parent app's Watch, Siri, alerts and
 * countdowns; FamilyFi Me's app blocking, heads-up and watch) stays with the main house until each
 * learns about houses: it follows only while the main house shows (`deviceHouseShown`), or reads the
 * main house itself, so showing another house never hands it that house's groups; and it is cleared
 * when the main house leaves the list.
 */
export type AddHouseResult = "added" | "already_paired";

type Pending = { session: CompanionSession; adding: boolean };

type Chosen = { key: string | null; id: string | null };
const CHOSEN = "houses.chosen";

const readChosen = async (storage: SecureStorage): Promise<Chosen | null> => {
  try {
    const raw = await storage.get(CHOSEN);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object") return null;
    const { key, id } = parsed as Record<string, unknown>;
    const text = (value: unknown) => (typeof value === "string" ? value : null);
    return { key: text(key), id: text(id) };
  } catch {
    return null;
  }
};

export type HouseShellState = {
  loaded: boolean;
  /** The house list as it last announced itself. */
  list: HouseListState;
  /** The house being paired: Add a house, or the first while the phone is paired with none. */
  pending: Pending | null;
  /**
   * The house being added has read its keys. Until then the house shown before stays shown: a session
   * still loading draws no screens, and the app's root would drop its navigator under setup.
   */
  pendingReady: boolean;
  /** What the last Add a house did, until it is read. */
  added: AddHouseResult | null;
};

const sessionOf = (state: HouseShellState, id: string | null) =>
  state.list.houses.find((house) => house.id === id)?.session ?? null;

/**
 * The session the screens use in a state of the shell. A pure function of that state, so a hook that
 * reads it (with React Compiler memoizing) recomputes whenever the state does.
 */
export function shownSession(
  state: HouseShellState,
  idle: CompanionSession,
): CompanionSession {
  if (!state.loaded) return idle;
  if (state.pending && (state.pendingReady || !state.pending.adding))
    return state.pending.session;
  return sessionOf(state, state.list.current ?? state.list.main) ?? idle;
}

/** The main house shows in this state, so what belongs to the phone follows it (see above). */
export function deviceHouseShownIn(state: HouseShellState): boolean {
  if (!state.loaded || state.pending?.adding) return false;
  if (state.list.houses.length === 0) return true;
  return (state.list.current ?? state.list.main) === state.list.main;
}

export function createHouseShell(deps: {
  list: HouseList;
  /** A session that never loads, shown until the houses are read. */
  idle: CompanionSession;
  /** Hands a session the network the phone is on. */
  joinNetwork: (session: CompanionSession) => void;
  /** The main house left the list: what the phone kept for it is forgotten. */
  mainLeft: () => void;
  /** The network the phone is on now, by its key, so a house chosen by hand holds until it changes. */
  networkKey: () => string | null;
  /** The phone's secure storage, where the house chosen by hand is kept across launches. */
  storage: SecureStorage;
}) {
  const { list, idle, joinNetwork, mainLeft, networkKey, storage } = deps;
  /**
   * The house chosen by hand (or just added), and the network the phone was on then: the one thing
   * that overrides detection, until the phone changes networks. Kept on the phone across launches.
   */
  let chosenOn: Chosen | null = null;
  // Writes go one after another, so what is stored always ends as `chosenOn` does.
  let writing: Promise<unknown> = Promise.resolve();
  const choose = (next: Chosen | null) => {
    chosenOn = next;
    writing = writing
      .then(() =>
        next
          ? storage.set(CHOSEN, JSON.stringify(next))
          : storage.delete(CHOSEN),
      )
      .catch(() => undefined);
  };
  /** Add a house is finishing (its pairing signed in, the list still taking it): nothing moves meanwhile. */
  let settlingAdd = false;
  let state: HouseShellState = {
    loaded: false,
    list: list.getState(),
    pending: null,
    pendingReady: false,
    added: null,
  };
  const listeners = new Set<() => void>();
  const set = (next: Partial<HouseShellState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };

  let stopPending: (() => void) | null = null;
  const watchPending = (pending: Pending) => {
    stopPending?.();
    const check = () => {
      if (
        state.pending !== pending ||
        pending.session.getState().status !== "signedIn"
      )
        return;
      // Adding over a house: back to it at once, so a household already on the list (which `added`
      // unpairs) never shows. The first house stays shown until it joins the list.
      if (pending.adding) {
        settlingAdd = true;
        set({ pending: null, pendingReady: false });
      }
      const settled = () => {
        if (pending.adding) settlingAdd = false;
      };
      void list
        .added()
        .then(async (result) => {
          if (result === "not_signed_in") {
            settled();
            return;
          }
          if (result === "added") {
            // The house just added shows as if chosen by hand, until the phone changes networks.
            const newest = list.getState().houses.at(-1)?.id ?? null;
            if (pending.adding) choose({ key: networkKey(), id: newest });
            await list.setCurrent(newest);
          }
          settled();
          set({
            pending: null,
            pendingReady: false,
            added: pending.adding ? result : null,
          });
          if (list.getState().houses.length === 0) startPairing(false);
        })
        .catch(() => undefined)
        .finally(settled);
    };
    stopPending = pending.session.subscribe(check);
    check();
  };

  const startPairing = (adding: boolean) => {
    if (state.pending) return;
    const session = list.startAdding();
    joinNetwork(session);
    const pending = { session, adding };
    set({ pending, pendingReady: false });
    watchPending(pending);
    // A new pairing session reads its (empty) keys, which leaves it unpaired, ready for setup.
    const ready = () => {
      if (state.pending === pending) set({ pendingReady: true });
    };
    void session.load().then(ready, ready);
  };

  let main: string | null = null;
  list.subscribe(() => {
    const next = list.getState();
    if (
      state.loaded &&
      main !== null &&
      !next.houses.some((house) => house.id === main)
    )
      mainLeft();
    main = next.main;
    // A house chosen by hand that has left the list holds nothing any more.
    if (chosenOn && !next.houses.some((house) => house.id === chosenOn?.id))
      choose(null);
    set({ list: next });
    if (state.loaded && next.houses.length === 0) startPairing(false);
  });

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async load() {
      const [, chosen] = await Promise.all([list.load(), readChosen(storage)]);
      chosenOn = chosen;
      const next = list.getState();
      if (chosenOn && !next.houses.some((house) => house.id === chosenOn?.id))
        choose(null);
      for (const { session } of next.houses) joinNetwork(session);
      main = next.main;
      set({ loaded: true, list: next });
      if (next.houses.length === 0) startPairing(false);
    },
    /** The session shown before the houses are read. */
    idle,
    /** The session the screens use now. */
    shown: (): CompanionSession => shownSession(state, idle),
    /** The main house shows, so what belongs to the phone follows it (see above). */
    deviceHouseShown: (): boolean => deviceHouseShownIn(state),
    addHouse: () => startPairing(true),
    async cancelAddHouse() {
      if (!state.pending?.adding) return;
      stopPending?.();
      set({ pending: null, pendingReady: false });
      await list.cancelAdding();
      if (list.getState().houses.length === 0) startPairing(false);
    },
    clearAdded: () => set({ added: null }),
    /** Shows a house chosen by hand; the house detected wins again once the phone changes networks. */
    switchTo(id: string) {
      choose({ key: networkKey(), id });
      return list.setCurrent(id);
    },
    /**
     * Shows the house the phone worked out it is at, unless one was chosen by hand on this network.
     * With no network known yet (as at launch, before the system says) or only a VPN's, nothing
     * moves and the choice stays.
     */
    async showDetected(id: string | null) {
      if (state.pending?.adding || settlingAdd || id === null) return;
      if (networkKey() === null || networkKey() === "other") return;
      if (chosenOn && chosenOn.key === networkKey()) return;
      if (chosenOn) choose(null);
      await list.setCurrent(id);
    },
  };
}

export type HouseShell = ReturnType<typeof createHouseShell>;
