/**
 * familyfi's house list and companion sessions, reduced to what the app's house shell uses, for the
 * tests of which session the screens see.
 */
import type { HouseListState } from "@/lib/companion-houses";
import type {
  CompanionSession,
  CompanionSessionState,
} from "@/lib/companion-session";
import { vi } from "vitest";

/** A session that is told its state, as familyfi's would reach it. */
export function fakeSession(
  name: string,
  status: CompanionSessionState["status"] = "loading",
) {
  let state = {
    status,
    profile: null,
    session: null,
    pending: null,
    activeRouteId: null,
  } as unknown as CompanionSessionState;
  const listeners = new Set<() => void>();
  const session = {
    name,
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load: vi.fn(async () => {
      if (state.status === "loading") session.become("unpaired");
    }),
    setNetwork: vi.fn(),
    become(next: CompanionSessionState["status"], instanceId?: string) {
      state = {
        ...state,
        status: next,
        profile:
          next === "signedIn"
            ? ({ instanceId: instanceId ?? name, householdName: name } as never)
            : null,
      };
      for (const listener of [...listeners]) listener();
    },
  };
  return session;
}
export type FakeSession = ReturnType<typeof fakeSession>;

/** familyfi's house list, reduced to what the shell uses. */
export function fakeList(paired: FakeSession[]) {
  let houses = paired.map((session, index) => ({
    id: index === 0 ? "" : `house-${index}`,
    session,
  }));
  let main: string | null = houses[0]?.id ?? null;
  let current: string | null = null;
  let adding: { id: string; session: FakeSession } | null = null;
  let next = houses.length;
  const made: FakeSession[] = [];
  const listeners = new Set<() => void>();
  const announce = () => listeners.forEach((listener) => listener());
  const state = (): HouseListState => ({
    houses: houses.map((house) => ({
      ...house,
      session: house.session as unknown as CompanionSession,
    })),
    main,
    current,
  });
  const list = {
    made,
    getState: state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load: vi.fn(async () => announce()),
    startAdding: vi.fn(() => {
      if (adding) return adding.session as unknown as CompanionSession;
      const id = houses.length === 0 ? "" : `house-${next++}`;
      const session = fakeSession(`new-${made.length}`);
      made.push(session);
      adding = { id, session };
      return session as unknown as CompanionSession;
    }),
    added: vi.fn(async () => {
      const pending = adding;
      if (!pending || pending.session.getState().status !== "signedIn")
        return "not_signed_in" as const;
      adding = null;
      const instanceId = pending.session.getState().profile?.instanceId;
      if (
        houses.some(
          (house) =>
            house.session.getState().profile?.instanceId === instanceId,
        )
      ) {
        pending.session.become("unpaired");
        return "already_paired" as const;
      }
      houses = [...houses, pending];
      main ??= pending.id;
      announce();
      return "added" as const;
    }),
    cancelAdding: vi.fn(async () => {
      adding = null;
    }),
    setCurrent: vi.fn(async (id: string | null) => {
      current = id;
      announce();
    }),
    /** A house's pairing ended, and the list let it go. */
    leave(id: string) {
      houses = houses.filter((house) => house.id !== id);
      if (main === id) main = houses[0]?.id ?? null;
      if (current === id) current = null;
      announce();
    },
  };
  return list;
}
