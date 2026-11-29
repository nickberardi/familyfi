import {
  createCompanionSession,
  type CompanionSession,
  type SecureStorage,
} from "./companion-session";

/**
 * The houses a device is paired with, when a family with more than one home runs a FamilyFi in each.
 * Each house is its own pairing, kept by its own `CompanionSession` under its own storage keys, so
 * nothing about one house can reach the other's server. The first house keeps the keys a
 * single-house device always used, so a device paired before this needs no migration; each house
 * added after it keeps its keys under its own prefix.
 *
 * The list knows which house is the main one (FamilyFi Me's rules everywhere else; the parent app's
 * default) and which the device is at now. Which house that is comes from `detectHouse`, which the
 * app calls with whatever signals its platform allows.
 */

/** The first house's id: its keys carry no prefix, as before there was more than one. */
export const FIRST_HOUSE = "";

const INDEX = "houses";

type HouseIndex = {
  /** Paired houses, in the order they were added. */
  houses: string[];
  /** The main house: the first paired, until it is removed. */
  main: string | null;
  /** The house the device chose last, kept for the next launch. */
  current: string | null;
  /** The next prefix to hand out, so a removed house's prefix is never reused. */
  next: number;
};

/** One house's keys inside the device's secure storage. */
export function houseStorage(
  storage: SecureStorage,
  id: string,
): SecureStorage {
  if (id === FIRST_HOUSE) return storage;
  const key = (name: string) => `${id}.${name}`;
  return {
    get: (name) => storage.get(key(name)),
    set: (name, value) => storage.set(key(name), value),
    delete: (name) => storage.delete(key(name)),
  };
}

export type HouseListState = {
  /** Paired houses, in the order they were added. */
  houses: { id: string; session: CompanionSession }[];
  main: string | null;
  current: string | null;
};

export type HouseList = ReturnType<typeof createHouseList>;

export function createHouseList(
  deps: Omit<Parameters<typeof createCompanionSession>[0], "storage"> & {
    storage: SecureStorage;
  },
) {
  const sessions = new Map<string, CompanionSession>();
  let index: HouseIndex = { houses: [], main: null, current: null, next: 1 };
  /** A house being paired: its session exists, but it joins the list only once it is signed in. */
  let adding: { id: string; session: CompanionSession } | null = null;
  const listeners = new Set<() => void>();
  const announce = () => {
    for (const listener of listeners) listener();
  };

  const sessionFor = (id: string) => {
    let session = sessions.get(id);
    if (!session) {
      session = createCompanionSession({
        ...deps,
        storage: houseStorage(deps.storage, id),
      });
      sessions.set(id, session);
    }
    return session;
  };

  const save = () =>
    deps.storage.set(INDEX, JSON.stringify(index)).catch(() => undefined);

  const readIndex = async (): Promise<HouseIndex | null> => {
    const raw = await deps.storage.get(INDEX).catch(() => null);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<HouseIndex>;
      if (!Array.isArray(parsed.houses)) return null;
      const houses = [
        ...new Set(
          parsed.houses.filter((id): id is string => typeof id === "string"),
        ),
      ];
      const known = (id: unknown) =>
        typeof id === "string" && houses.includes(id) ? id : null;
      return {
        houses,
        main: known(parsed.main) ?? houses[0] ?? null,
        current: known(parsed.current),
        next:
          Number.isInteger(parsed.next) && parsed.next! > 0
            ? parsed.next!
            : houses.length + 1,
      };
    } catch {
      return null;
    }
  };

  /** Drops a house from the list; the main house moves to the first that is left. */
  const drop = (id: string) => {
    const houses = index.houses.filter((house) => house !== id);
    index = {
      ...index,
      houses,
      main: index.main === id ? (houses[0] ?? null) : index.main,
      current: index.current === id ? null : index.current,
    };
    sessions.delete(id);
  };

  /** Houses whose pairing ended (unpaired, or the household ended the session) leave the list. */
  const prune = async () => {
    const gone = index.houses.filter(
      (id) => sessionFor(id).getState().status === "unpaired",
    );
    if (gone.length === 0) return;
    for (const id of gone) drop(id);
    await save();
    announce();
  };

  const watch = (session: CompanionSession) =>
    session.subscribe(() => void prune());

  return {
    getState(): HouseListState {
      return {
        houses: index.houses.map((id) => ({ id, session: sessionFor(id) })),
        main: index.main,
        current: index.current,
      };
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /**
     * Reads every house the device kept. A device paired before houses has no list: its one pairing,
     * under the keys it always used, is the first house.
     */
    async load() {
      index = (await readIndex()) ?? {
        houses: [FIRST_HOUSE],
        main: FIRST_HOUSE,
        current: null,
        next: 1,
      };
      for (const id of index.houses) {
        const session = sessionFor(id);
        await session.load();
        watch(session);
      }
      const before = index.houses.length;
      await prune();
      if (index.houses.length === before) await save();
      announce();
    },
    /** A session for pairing another house; it joins the list once `trust()` signs it in (`added`). */
    startAdding(): CompanionSession {
      if (adding) return adding.session;
      const id =
        index.houses.length === 0 ? FIRST_HOUSE : `house-${index.next}`;
      adding = { id, session: sessionFor(id) };
      return adding.session;
    },
    /**
     * The house being added signed in: it joins the list, and is the main house when it is the only
     * one. A household already on the list is refused: pairing it twice would leave two sign-ins.
     */
    async added(): Promise<"added" | "already_paired" | "not_signed_in"> {
      const pending = adding;
      if (!pending) return "not_signed_in";
      const state = pending.session.getState();
      if (state.status !== "signedIn" || !state.profile) return "not_signed_in";
      adding = null;
      const instanceId = state.profile.instanceId;
      const twin = index.houses.find(
        (id) => sessionFor(id).getState().profile?.instanceId === instanceId,
      );
      if (twin !== undefined) {
        await pending.session.unpair();
        sessions.delete(pending.id);
        return "already_paired";
      }
      index = {
        houses: [...index.houses, pending.id],
        main: index.main ?? pending.id,
        current: index.current,
        next: pending.id === FIRST_HOUSE ? index.next : index.next + 1,
      };
      watch(pending.session);
      await save();
      announce();
      return "added";
    },
    /** Gives up on adding a house before it signed in. */
    cancelAdding() {
      if (!adding) return;
      adding.session.reject();
      if (!index.houses.includes(adding.id)) sessions.delete(adding.id);
      adding = null;
    },
    /** Unpairs one house: its server forgets the device, and the main house moves to the first left. */
    async remove(id: string) {
      if (!index.houses.includes(id)) return;
      const session = sessionFor(id);
      drop(id);
      await save();
      announce();
      await session.unpair();
    },
    /** The house the device is at, as `detectHouse` decided, or a switch by hand. */
    async setCurrent(id: string | null) {
      const next = id !== null && index.houses.includes(id) ? id : null;
      if (next === index.current) return;
      index = { ...index, current: next };
      await save();
      announce();
    },
    /** The session for the house the device is at, else the main house's. */
    active(): CompanionSession | null {
      const id = index.current ?? index.main;
      return id === null ? null : sessionFor(id);
    },
  };
}
