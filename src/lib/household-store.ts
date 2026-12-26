import { ENGLISH } from "@/i18n/english";
import type { Words } from "@/i18n/words";
import { apiCompatibility, type ApiCompatibility, type HealthVersions } from "./api-compat";
import { ApiError, TransportError, waitForChange as pollChange, type ApiRequest, type ChangeOutcome, type ErrorLink } from "./api-client";
import {
  applyMutationResult,
  asMutationPayload,
  type HouseholdLists,
  type HouseholdPublic,
  type MutationPayload,
} from "./household-state";
import { beginMutate, canCommitMutate, type MutateGate } from "./mutate-gate";
import type { Rule } from "./rules";
import { shareUnchanged } from "./structural-sharing";
import type { Account, Device, Group, Session, SyncStatus, UnifiSettings } from "./types";

/**
 * The household every client shows, and every write to it: parallel reads, an optimistic merge,
 * the server's result applied with `applyMutationResult`, then a background `waitForChange`, an
 * outcome notice and a reload. It is plain TypeScript, so each client wraps it in its own
 * framework (the web's `AppDataProvider`, the native app's provider) and it is unit-tested here.
 */

/** A notice that can take its change back, such as the Undo after a pause. */
export type NoticeAction = { label: string; run: (request: ApiRequest) => Promise<unknown> };

export type HouseholdState = {
  /**
   * `signedOut` once the server refuses the session (401). `incompatible` when a client that checks
   * compatibility found it can't read this server, or the server no longer serves it: nothing of the
   * household is loaded, and `compatibility` says which side needs an update.
   */
  status: "loading" | "ready" | "signedOut" | "incompatible";
  /** The last compatibility check's answer when it was not `ok`; null otherwise or when the client doesn't check. */
  compatibility: Exclude<ApiCompatibility, { status: "ok" }> | null;
  /** The first load has finished, whether or not it worked. */
  loaded: boolean;
  session: Session | null;
  groups: Group[];
  devices: Device[];
  /** Every household rule. Cards read their internet windows and category schedules from it. */
  rules: Rule[];
  sync: SyncStatus | null;
  unifi: UnifiSettings | null;
  household: HouseholdPublic | null;
  accounts: Account[];
  /** The last refresh failed, so what is shown may be out of date. */
  stale: boolean;
  /** The last refresh could not reach the server at all (no route answered), rather than being refused. */
  unreachable: boolean;
  error: string;
  /** What the error is about when the store itself wrote it: the connection (as `OfflineGuard` names it) or the first load. Cleared with the error. */
  errorKind: keyof OfflineGuard | "load" | null;
  /** Where the error points next, such as the demo's "Set up your own": a link under the toast's message, never its action slot. Cleared with the error. */
  errorLink: ErrorLink | null;
  notice: string;
  noticeAction: NoticeAction | null;
  /** A write is in flight. */
  busy: boolean;
  /** Groups with a write in flight; their controls wait for it. */
  busyGroupIds: readonly string[];
};

/**
 * A client that may lose its connection (a phone) turns its controls off while the view may be
 * out of date, and never sends or queues a write then. Its messages for that are its own copy.
 */
export type OfflineGuard = {
  /** Shown when a refresh fails: what is on screen may be out of date. */
  stale: string;
  /** Shown when a write is refused because the view is stale. */
  notSent: string;
  /** Shown when a write lost its connection, so whether it landed is unknown. */
  maybeNotSent: string;
};

/** A paired phone's wording: it can lose its connection, and never queues a change for later. */
export function companionOfflineGuard({ t }: Words): OfflineGuard {
  return { stale: t("connect.offlineStale"), notSent: t("connect.offlineNotSent"), maybeNotSent: t("connect.offlineMaybeNotSent") };
}

export type MutateOptions = {
  optimistic?: (state: HouseholdLists) => HouseholdLists;
  feedback?: { notice: string; action?: NoticeAction };
  /** The group the write is for: one write per group at a time. */
  groupId?: string;
};

/** How long a notice stays: long enough to use its Undo when it has one. Errors stay. */
export const NOTICE_MS = 6000;
export const NOTICE_WITH_ACTION_MS = 12_000;
/**
 * How often a client refreshes what changes most on its own while it is showing the household:
 * groups and rules (windows open and close, pauses end), devices and sync.
 */
export const REFRESH_MS = 15_000;
/**
 * How often it also rereads the rest: the session, settings and accounts, which change by a write
 * or, for the gateway's status and quarantine observation, at reconcile's pace.
 */
export const FULL_REFRESH_MS = 5 * 60_000;

/**
 * Whether the household is on screen. A client that is hidden (a background tab, a
 * backgrounded app) stops refreshing, and catches up the moment it is shown again.
 */
export type Visibility = {
  hidden(): boolean;
  /** Calls `onChange` whenever `hidden()` may have changed; returns the unsubscribe. */
  subscribe(onChange: () => void): () => void;
};

export type HouseholdStore = ReturnType<typeof createHouseholdStore>;

/** A `/health` answer, with the `checkServer()` it answers. */
type Checked = { compatibility: ApiCompatibility; asked: number };

export function createHouseholdStore(deps: {
  request: ApiRequest;
  waitForChange?: (request: ApiRequest, changeId: string) => Promise<ChangeOutcome>;
  offlineGuard?: OfflineGuard;
  visibility?: Visibility;
  /**
   * Check `GET /api/v1/health` against this build's contract (src/lib/api-compat.ts) beside the first
   * read, beside the first read after `checkServer()` (the app calls it when it comes back to the
   * foreground and on its Connection page), and beside every read while the server can't be read.
   * A client that can meet a server of another version (a paired phone) turns this on; the web is
   * always served by its own server, so it leaves it off.
   */
  checkCompatibility?: boolean;
  /**
   * The words for what the store says itself, asked each time it says something, so a client can
   * make its store before it knows its language. English without it.
   */
  words?: () => Words;
}) {
  const { offlineGuard, visibility, checkCompatibility = false, words = () => ENGLISH } = deps;
  /**
   * Every request the store makes, its reads, writes and one-off reads alike: one that can't reach the
   * server marks a `/health` check due, since a server that restarted may be on a new release.
   */
  const request = (<T,>(path: string, init?: Parameters<ApiRequest>[1]) =>
    deps.request<T>(path, init).catch((error: unknown) => {
      if (error instanceof TransportError) {
        checkDue = true;
        checkAsked += 1;
      }
      throw error;
    })) as ApiRequest;
  const follow = deps.waitForChange ?? ((send: ApiRequest, id: string) => pollChange(send, id, { words: words() }));
  let state: HouseholdState = {
    status: "loading",
    compatibility: null,
    loaded: false,
    session: null,
    groups: [],
    devices: [],
    rules: [],
    sync: null,
    unifi: null,
    household: null,
    accounts: [],
    stale: false,
    unreachable: false,
    error: "",
    errorKind: null,
    errorLink: null,
    notice: "",
    noticeAction: null,
    busy: false,
    busyGroupIds: [],
  };
  const listeners = new Set<() => void>();
  const gate: MutateGate = { latest: 0 };
  let loadGen = 0;
  /** Bumped by every write, even one refused or failed: only the latest may show success feedback. */
  let followGen = 0;
  /** When the last full reload started, so the timer knows when the next is due. */
  let fullLoadAt = Number.NEGATIVE_INFINITY;
  let busyCount = 0;
  /** A write's result or a load was set aside while writes were in flight: read the truth once they end. */
  let reloadAfterWrites = false;
  let loadsInFlight = 0;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;

  const set = (input: Partial<HouseholdState>) => {
    // A new error, or none, takes its own kind and link or none: neither outlives the error it came with.
    const patch = "error" in input ? { errorKind: null, errorLink: null, ...input } : input;
    // Nothing new: keep the state object, so no subscriber renders again.
    if ((Object.keys(patch) as (keyof HouseholdState)[]).every((key) => Object.is(state[key], patch[key]))) return;
    const before = state;
    state = { ...state, ...patch };
    if (state.notice !== before.notice || state.noticeAction !== before.noticeAction || state.error !== before.error) {
      scheduleNoticeDismissal();
    }
    for (const listener of listeners) listener();
  };

  function scheduleNoticeDismissal() {
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = null;
    if (!state.notice || state.error) return;
    noticeTimer = setTimeout(
      () => {
        noticeTimer = null;
        set({ notice: "", noticeAction: null });
      },
      state.noticeAction ? NOTICE_WITH_ACTION_MS : NOTICE_MS,
    );
  }

  const lists = (): HouseholdLists => ({ groups: state.groups, devices: state.devices });

  /** Whether a control may send a write now. */
  const canControl = () => state.status !== "incompatible" && (!offlineGuard || (state.status === "ready" && !state.stale));

  /** Content the server sent again unchanged keeps the references already shown. */
  const shared = <K extends keyof HouseholdState>(key: K, next: HouseholdState[K]) => shareUnchanged(state[key], next);

  function failed(error: unknown) {
    if (error instanceof ApiError && error.status === 401) {
      set({ status: "signedOut", loaded: true, stale: true, unreachable: false });
      return;
    }
    if (offlineGuard) {
      // Keep what is shown, but say it may be out of date. A write's own failure message,
      // already shown, says more than this one, so it stays.
      set({ loaded: true, stale: true, unreachable: error instanceof TransportError, ...(state.error ? {} : { error: offlineGuard.stale, errorKind: "stale" as const }) });
    } else {
      // The first load says why it failed; a later refresh keeps the page as it is.
      const failure = { error: error instanceof Error ? error.message : words().t("shell.storeFailed"), errorKind: "load" as const };
      set({ loaded: true, stale: true, unreachable: error instanceof TransportError, ...(state.loaded ? {} : failure) });
    }
  }

  // Reaching the server again answers any message about not reaching it, and why the first load failed.
  const reached = () => {
    return { stale: false, unreachable: false, ...(state.errorKind ? { error: "" } : {}) };
  };

  /**
   * Whether the next read asks `/health`: at first, after `checkServer()`, after any request that
   * couldn't reach the server, and until a check is answered.
   */
  let checkDue = true;
  /** Bumped by each `checkServer()`, so a check already under way doesn't answer for a newer one. */
  let checkAsked = 0;
  /**
   * Asked beside a read when a check is due, or while the server can't be read, not before it:
   * nothing reads a body until the check says it can. A check that can't be made stays due, and
   * so does one whose read was set aside before acting on it (`settled`).
   */
  const askCompatibility = (): Promise<Checked | null> => {
    if (!checkCompatibility || (!checkDue && state.status !== "incompatible")) return Promise.resolve(null);
    const asked = checkAsked;
    return request<HealthVersions | null>("/api/v1/health?clientType=app").then(
      (health) => ({ compatibility: apiCompatibility(health ?? {}), asked }),
      () => null,
    );
  };

  /** A read acts on its check's answer: the check is no longer due, unless a newer one was asked meanwhile. */
  function settled(checked: Checked | null): ApiCompatibility | null {
    if (checked && checked.asked === checkAsked) checkDue = false;
    return checked?.compatibility ?? null;
  }

  /**
   * Whether this read must not be shown: the server can't be read, which empties the store, or the
   * check could not be made while a mismatch is already known, which keeps it. A check that fails
   * otherwise decides nothing, and the read reports whatever went wrong.
   */
  function withheld(compatibility: ApiCompatibility | null): boolean {
    if (compatibility === null) return checkCompatibility && state.status === "incompatible";
    if (compatibility.status === "ok") return false;
    // Nothing read from this server before, such as the household before it updated, stays either.
    set({
      status: "incompatible",
      compatibility,
      loaded: true,
      session: null,
      groups: [],
      devices: [],
      rules: [],
      sync: null,
      unifi: null,
      household: null,
      accounts: [],
      ...reached(),
    });
    return true;
  }

  async function reload(): Promise<void> {
    const gen = ++loadGen;
    fullLoadAt = Date.now();
    loadsInFlight += 1;
    const compatible = askCompatibility();
    try {
      // All at once: a signed-out session answers 401 on every one of them anyway.
      const loading = Promise.all([
        request<{ session: Session }>("/api/v1/auth/session").then((body) => body.session),
        request<{ groups: Group[] }>("/api/v1/groups"),
        request<{ devices: Device[] }>("/api/v1/devices"),
        request<{ rules: Rule[] }>("/api/v1/rules"),
        request<SyncStatus>("/api/v1/sync"),
        request<{ unifi: UnifiSettings }>("/api/v1/settings/unifi"),
        request<{ household: HouseholdPublic }>("/api/v1/settings/household"),
        request<{ accounts: Account[] }>("/api/v1/accounts"),
      ]);
      // Its failure is read below, unless the check makes the household unreadable anyway.
      loading.catch(() => {});
      const checked = await compatible;
      if (gen !== loadGen) return;
      if (withheld(settled(checked))) return;
      const [session, groups, devices, rules, sync, unifi, household, accounts] = await loading;
      if (gen !== loadGen) return;
      // A write in flight shows its optimistic change; what this read says waits until it ends.
      if (busyCount > 0) {
        reloadAfterWrites = true;
        return;
      }
      set({
        status: "ready",
        compatibility: null,
        loaded: true,
        session: shared("session", session),
        groups: shared("groups", groups.groups),
        devices: shared("devices", devices.devices),
        rules: shared("rules", rules.rules),
        sync: shared("sync", sync),
        unifi: shared("unifi", unifi.unifi),
        household: shared("household", household.household),
        accounts: shared("accounts", accounts.accounts),
        ...reached(),
      });
    } catch (error) {
      if (gen !== loadGen) return;
      failed(error);
    } finally {
      loadsInFlight -= 1;
    }
  }

  /** Rereads only what changes without a write. A full reload or a write started meanwhile wins. */
  async function refreshLive(): Promise<void> {
    // A server this client couldn't read is checked again by a full reload, which reads everything.
    if (state.status === "incompatible") return reload();
    const gen = loadGen;
    loadsInFlight += 1;
    const compatible = askCompatibility();
    try {
      const loading = Promise.all([
        request<{ groups: Group[] }>("/api/v1/groups"),
        request<{ devices: Device[] }>("/api/v1/devices"),
        request<{ rules: Rule[] }>("/api/v1/rules"),
        request<SyncStatus>("/api/v1/sync"),
      ]);
      loading.catch(() => {});
      const checked = await compatible;
      if (gen !== loadGen) return;
      if (withheld(settled(checked))) return;
      const [groups, devices, rules, sync] = await loading;
      if (gen !== loadGen) return;
      if (busyCount > 0) {
        reloadAfterWrites = true;
        return;
      }
      set({
        groups: shared("groups", groups.groups),
        devices: shared("devices", devices.devices),
        rules: shared("rules", rules.rules),
        sync: shared("sync", sync),
        ...reached(),
      });
    } catch (error) {
      if (gen !== loadGen) return;
      failed(error);
    } finally {
      loadsInFlight -= 1;
    }
  }

  /**
   * Follows a write's change to the gateway. A refusal is always reported; any other outcome, and
   * the success that clears an error, only while no newer write has started (`followToken`).
   */
  function followChange(changeId: string, followToken: number, feedback: MutateOptions["feedback"]) {
    void follow(deps.request, changeId)
      .then(async (change) => {
        // A change the gateway refused is reported even after a newer write, so it is never lost.
        if (change.status === "failed") set({ error: change.error ?? words().t("shell.storeNotApplied") });
        else if (followToken !== followGen) return;
        else if (change.status === "partial") set({ notice: change.error ?? words().t("shell.storePartial") });
        else if (change.status === "pending") set({ notice: change.error ?? words().t("shell.storePending") });
        // Keep the change's own notice, and its Undo, once the gateway has it.
        else if (feedback) set({ error: "" });
        else set({ error: "", notice: words().t("shell.storeApplied") });
        await reload();
      })
      .catch(async (error: unknown) => {
        if (followToken !== followGen) return;
        // Desired state is already saved; the gateway follow-up is only a soft warning.
        set({ error: "", notice: words().t("shell.storeFollowUp", { error: error instanceof Error ? error.message : String(error) }) });
        await reload();
      });
  }

  async function mutate(run: (request: ApiRequest) => Promise<unknown>, options: MutateOptions = {}): Promise<MutationPayload | undefined> {
    const { optimistic, feedback, groupId } = options;
    // Never write to a server this client can't read.
    if (state.status === "incompatible") return undefined;
    // Never send, or queue, a write from a view that may be out of date.
    if (offlineGuard && !canControl()) {
      followGen += 1;
      set({ error: offlineGuard.notSent, errorKind: "notSent", notice: "", noticeAction: null });
      return undefined;
    }
    if (groupId && state.busyGroupIds.includes(groupId)) return undefined;
    const followToken = ++followGen;
    const previous = lists();
    const token = beginMutate(gate);
    // A load already on its way read the household before this write: set it aside, and read
    // again once the writes end.
    loadGen += 1;
    if (loadsInFlight > 0) reloadAfterWrites = true;
    busyCount += 1;
    set({
      error: "",
      notice: "",
      noticeAction: null,
      busy: true,
      busyGroupIds: groupId ? [...state.busyGroupIds, groupId] : state.busyGroupIds,
    });
    try {
      if (optimistic) {
        const next = optimistic(previous);
        set({ groups: next.groups, devices: next.devices });
      }
      const result = asMutationPayload(await run(request));
      // A newer write owns what is shown; this one's result arrives with the reload once both end.
      // Its change is still followed, so a gateway refusal of it is reported.
      if (!canCommitMutate(gate, token)) {
        if (result.change?.changeId) followChange(result.change.changeId, followToken, feedback);
        reloadAfterWrites = true;
        return result;
      }
      loadGen += 1;
      const next = applyMutationResult(lists(), result);
      let rules = state.rules;
      if (result.rule) rules = upsertBy(rules, result.rule, (rule) => rule.id);
      for (const rule of result.rules ?? []) rules = upsertBy(rules, rule, (item) => item.id);
      if (result.removedRuleId) rules = rules.filter((rule) => rule.id !== result.removedRuleId);
      // The built-in quarantine rule's switch is the household's quarantine setting: keep both in step.
      let household = result.household ?? state.household;
      if (result.rule?.builtIn === "quarantine" && household) household = { ...household, quarantineEnforced: result.rule.enabled };
      if (result.household) {
        const enforced = result.household.quarantineEnforced;
        rules = rules.map((rule) =>
          rule.builtIn !== "quarantine" ? rule : { ...rule, enabled: enforced, pause: enforced ? rule.pause : { active: false, until: null, kind: "pause", by: null } },
        );
      }
      set({
        groups: next.groups,
        devices: next.devices,
        rules,
        household,
        ...(result.unifi ? { unifi: result.unifi } : {}),
        ...(result.account ? { accounts: upsertBy(state.accounts, result.account, (account) => account.id) } : {}),
        notice: feedback?.notice ?? words().t("shell.storeSaved"),
        noticeAction: feedback?.action ?? null,
      });
      if (result.change?.changeId) followChange(result.change.changeId, followToken, feedback);
      return result;
    } catch (error) {
      const lostConnection = offlineGuard && error instanceof TransportError;
      const message = lostConnection ? offlineGuard.maybeNotSent : error instanceof Error ? error.message : words().t("shell.storeFailed");
      const errorKind = lostConnection ? ("maybeNotSent" as const) : null;
      const errorLink = !lostConnection && error instanceof ApiError ? (error.link ?? null) : null;
      if (canCommitMutate(gate, token)) {
        set({ groups: previous.groups, devices: previous.devices, error: message, errorKind, errorLink });
        // Whether a write that lost its connection landed is unknown: read the truth, never retry it.
        if (lostConnection) void reload();
      } else {
        // A newer write's optimistic change is on top of this one: say it failed, and let the
        // reload once both end undo it.
        set({ error: message, errorKind, errorLink });
        reloadAfterWrites = true;
      }
      return undefined;
    } finally {
      busyCount = Math.max(0, busyCount - 1);
      set({
        busy: busyCount > 0,
        ...(groupId ? { busyGroupIds: state.busyGroupIds.filter((id) => id !== groupId) } : {}),
      });
      if (busyCount === 0 && reloadAfterWrites) {
        reloadAfterWrites = false;
        void reload();
      }
    }
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Whether a control may send a write now: always, unless an offline guard says the view is stale. */
    canControl,
    reload,
    /**
     * Asks `/health` beside the next read, for a client that checks compatibility: a server can
     * update while the app is in the background, or when the person checks the connection.
     */
    checkServer: () => {
      checkDue = true;
      checkAsked += 1;
    },
    /**
     * One device as `GET /api/v1/devices/{mac}` serves it, with the check and last-seen times the
     * list leaves out, for its page. Not kept in the store.
     */
    readDevice: (mac: string) => request<{ device: Device }>(`/api/v1/devices/${encodeURIComponent(mac)}`).then((body) => body.device),
    /**
     * When FamilyFi last reached the gateway (`GET /api/v1/connection`), for the Connection page, which
     * reads it when it opens and when asked to check. Null from a server before it. Not kept in the store.
     */
    readGatewayReachedAt: () => request<{ unifi: { lastReachedAt?: string | null } }>("/api/v1/connection").then((body) => body.unifi.lastReachedAt ?? null),
    /**
     * One scheduled refresh, for a client that runs its own schedule: a full reload when nothing has
     * loaded, the view is stale, or the last full reload is `fullInterval` old; otherwise only what
     * changes on its own. Resolves to whether it was a full reload.
     */
    async refresh(fullInterval = FULL_REFRESH_MS): Promise<boolean> {
      // An incompatible server is read in full each time (refreshLive hands it to reload).
      const full = !state.loaded || state.stale || state.status === "incompatible" || Date.now() - fullLoadAt >= fullInterval;
      await (full ? reload() : refreshLive());
      return full;
    },
    mutate,
    dismissFeedback: () => set({ error: "", notice: "", noticeAction: null }),
    /** Runs a notice's action (such as Undo) as a write of its own. */
    runNoticeAction: (action: NoticeAction) => mutate(action.run),
    /**
     * Loads now, then every `interval` refreshes what changes on its own, with a full reload
     * every `fullInterval` (or whenever the view is stale), until the returned function stops
     * it. While hidden it sends nothing; shown again, it refreshes as a tick would, unless a
     * refresh finished within `interval`.
     */
    startRefreshing(interval = REFRESH_MS, fullInterval = FULL_REFRESH_MS): () => void {
      // One refresh at a time: a slow server gets no second request stacked behind the first.
      let inFlight = false;
      let doneAt = Number.NEGATIVE_INFINITY;
      const run = async (load: () => Promise<void>) => {
        if (inFlight) return;
        inFlight = true;
        try {
          await load();
        } finally {
          inFlight = false;
          doneAt = Date.now();
        }
      };
      const tick = () => {
        if (visibility?.hidden()) return;
        const full = !state.loaded || state.stale || Date.now() - fullLoadAt >= fullInterval;
        void run(full ? reload : refreshLive);
      };
      void run(reload);
      const timer = setInterval(tick, interval);
      // Shown again: a tick now, refreshing what is stale through the same guard; nothing when a
      // refresh finished within the interval, so flipping between tabs costs nothing.
      const unsubscribe = visibility?.subscribe(() => {
        if (visibility.hidden()) return;
        if (!state.stale && Date.now() - doneAt < interval) return;
        tick();
      });
      return () => {
        clearInterval(timer);
        unsubscribe?.();
      };
    },
  };
}

function upsertBy<T>(items: T[], item: T, key: (item: T) => string): T[] {
  const index = items.findIndex((other) => key(other) === key(item));
  if (index === -1) return [...items, item];
  const next = items.slice();
  next[index] = item;
  return next;
}
