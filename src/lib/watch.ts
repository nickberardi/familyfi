import type { ApiRequest } from "./api-client";
import { verifyManifest, type EndpointManifest } from "./companion-trust";
import type { ConnectionProfile } from "./companion-pairing";
import type { Group, PairedPhone, Session } from "./types";
import { watchNoun, watchPhoneNoun, type WatchPlatform } from "./watch-app-copy";

/**
 * A paired phone's watches (an iPhone's Apple Watches, an Android phone's Wear OS watches): which groups each shows, how the phone enrolls one, and what the phone
 * hands it. Each Watch is its own paired device, set up by the phone (its parent): it receives its
 * own bearer and refresh token, never the phone's, and talks to `/api/v1` directly with them. A phone
 * can set up several; unpairing or revoking the phone revokes them too.
 */

/** The most groups a Watch shows, in the order the phone chose. */
export const WATCH_MAX_GROUPS = 8;

/**
 * The phone's choice of groups for each of its Watches, by the Watch's lowercased id (or, for a
 * Watch whose entry the phone lost, its lowercased paired device id: `watchEntryKey`), with the paired
 * device it was enrolled as; a Watch takes the entry for the device it is signed in as: only ids and order cross to the Watches, with the household's time zone
 * its labels are written in, which a Watch also reads from its session. Each Watch takes its own entry.
 */
export type WatchSelection = { watches: Record<string, WatchEntry>; timeZone: string };
export type WatchEntry = { deviceId: string; groupIds: string[] };

/** A Watch's chosen group ids, or none yet. */
export function watchGroupIds(selection: WatchSelection | null, watchId: string): string[] {
  return selection?.watches[watchId.toLowerCase()]?.groupIds ?? [];
}

/**
 * The selection once a Watch is set up as `deviceId`: setting the same Watch up again keeps its
 * groups; a new Watch starts with none.
 */
export function withWatch(selection: WatchSelection | null, watchId: string, deviceId: string, timeZone: string): WatchSelection {
  return {
    watches: { ...selection?.watches, [watchId.toLowerCase()]: { deviceId, groupIds: watchGroupIds(selection, watchId) } },
    timeZone,
  };
}

/** The selection with only the Watches still set up from this phone (by paired device id). */
export function keepWatches(selection: WatchSelection, deviceIds: readonly string[]): WatchSelection {
  const kept = new Set(deviceIds);
  return { ...selection, watches: Object.fromEntries(Object.entries(selection.watches).filter(([, entry]) => kept.has(entry.deviceId))) };
}

/** The Watch id (as enrolled) of the entry for one of this phone's paired Watches, or null. */
export function watchIdForDevice(selection: WatchSelection | null, deviceId: string): string | null {
  return Object.entries(selection?.watches ?? {}).find(([, entry]) => entry.deviceId === deviceId)?.[0] ?? null;
}

/**
 * The key of a paired Watch's entry: its id as enrolled while the phone keeps it, else its paired
 * device id. A phone that no longer has a Watch's entry (its saved setup was cleared) chooses its
 * groups again under the device id, and the Watch takes the entry for the device it is signed in as
 * whichever key it has, so nothing is set up again and nothing new crosses to the Watch.
 */
export function watchEntryKey(selection: WatchSelection | null, deviceId: string): string {
  return watchIdForDevice(selection, deviceId) ?? deviceId.toLowerCase();
}

/** Whether the phone no longer has the entry of one of its paired Watches, and so its groups. */
export function watchForgotten(selection: WatchSelection | null, deviceId: string): boolean {
  return watchIdForDevice(selection, deviceId) === null;
}

/** The selection with one paired Watch's groups chosen, each once, at most `WATCH_MAX_GROUPS`. */
export function withWatchGroups(selection: WatchSelection | null, deviceId: string, groupIds: readonly string[], timeZone: string): WatchSelection {
  const ids = [...new Set(groupIds)].slice(0, WATCH_MAX_GROUPS);
  return { watches: { ...selection?.watches, [watchEntryKey(selection, deviceId)]: { deviceId, groupIds: ids } }, timeZone };
}

/** A paired Watch's chosen group ids, in order, or none (none chosen, or forgotten). */
export function watchDeviceGroupIds(selection: WatchSelection | null, deviceId: string): string[] {
  const key = watchIdForDevice(selection, deviceId);
  return key === null ? [] : (selection?.watches[key]?.groupIds ?? []);
}

/** The ids with `id` moved to `to` (clamped to the list), for dragging a chosen group into place. */
export function moveWatchGroup(ids: readonly string[], id: string, to: number): string[] {
  const from = ids.indexOf(id);
  if (from < 0) return [...ids];
  const next = ids.filter((item) => item !== id);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, id);
  return next;
}

/** The line under a Watch on the phone's list: the groups it shows, the first three by name. */
export function watchGroupsLine(names: readonly string[], forgotten: boolean): string {
  if (forgotten) return "Choose its groups again";
  if (names.length === 0) return "No groups chosen yet";
  const shown = names.slice(0, 3);
  const more = names.length - shown.length;
  const items = more > 0 ? [...shown, `${more} more`] : shown;
  const list = items.length === 1 ? items[0] : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  return `Shows ${list}`;
}

/** The saved ids that still name a group, each once, at most `WATCH_MAX_GROUPS`. */
export function reconcileWatchSelection(ids: readonly string[], groups: readonly Pick<Group, "id">[]): string[] {
  const known = new Set(groups.map((group) => group.id));
  const seen = new Set<string>();
  return ids.filter((id) => known.has(id) && !seen.has(id) && Boolean(seen.add(id))).slice(0, WATCH_MAX_GROUPS);
}

/** Every Watch's groups reconciled with the household's (`reconcileWatchSelection`), in its time zone. */
export function reconcileWatches(selection: WatchSelection, groups: readonly Pick<Group, "id">[], timeZone: string): WatchSelection {
  return {
    watches: Object.fromEntries(Object.entries(selection.watches).map(([id, entry]) => [id, { ...entry, groupIds: reconcileWatchSelection(entry.groupIds, groups) }])),
    timeZone,
  };
}

/** The chosen groups, in the chosen order. */
export function orderedWatchGroups<T extends Pick<Group, "id">>(ids: readonly string[], groups: readonly T[]): T[] {
  const byId = new Map(groups.map((group) => [group.id, group]));
  return reconcileWatchSelection(ids, groups).map((id) => byId.get(id)!);
}

/** What `POST /api/v1/paired/invites?claim=true` answers for a Watch: its device, session and signed routes. */
export type WatchEnrollment = {
  device: { id: string; displayName: string };
  session: Session;
  token: string;
  refreshToken: string;
  refreshExpiresAt: string;
  connection: { manifest: EndpointManifest };
};

/**
 * Enrolls the Watch the phone can reach as its own paired device, in one call: the phone invites and
 * claims it. The Watch's id is its own; enrolling the same Watch again replaces its earlier record.
 * `displayName` is the watch's own name where the platform tells the phone one (a Wear OS watch's
 * model); without it the household names it "Apple Watch", or "Watch" for FamilyFi Me's.
 * `clientType` is the app's Watch (`app-watch`) from the FamilyFi app, and FamilyFi Me's (`me-watch`)
 * from FamilyFi Me on a person's phone.
 */
export function enrollWatch(
  request: ApiRequest,
  watchId: string,
  displayName?: string,
  clientType: "app-watch" | "me-watch" = "app-watch",
): Promise<WatchEnrollment> {
  const name = displayName?.trim();
  return request<WatchEnrollment>("/api/v1/paired/invites?claim=true", {
    method: "POST",
    body: { clientType, clientId: watchId.toLowerCase(), ...(name ? { displayName: name } : {}) },
  });
}

/**
 * What the phone sends the Watch: the Watch's own tokens, the household's key, and the Watch's own
 * signed manifest, which the Watch verifies with that key. Never the phone's bearer. The phone checks
 * the manifest first, so it never hands on one the household's key did not sign.
 */
export type WatchProvisioning = {
  watchId: string;
  deviceId: string;
  token: string;
  expiresAt: string;
  refreshToken: string;
  refreshExpiresAt: string;
  trust: { instanceId: string; publicKeyX: string };
  manifest: EndpointManifest;
};

export function watchProvisioning(
  watchId: string,
  enrollment: WatchEnrollment,
  profile: Pick<ConnectionProfile, "instanceId" | "publicKeyX">,
): WatchProvisioning {
  verifyManifest(enrollment.connection.manifest, profile.publicKeyX, profile.instanceId);
  return {
    // Lowercased, as it was enrolled (`enrollWatch`).
    watchId: watchId.toLowerCase(),
    deviceId: enrollment.device.id,
    token: enrollment.token,
    expiresAt: enrollment.session.expiresAt,
    refreshToken: enrollment.refreshToken,
    refreshExpiresAt: enrollment.refreshExpiresAt,
    trust: { instanceId: profile.instanceId, publicKeyX: profile.publicKeyX },
    manifest: enrollment.connection.manifest,
  };
}

/**
 * A phone paired with more than one house (`companion-houses.ts`) sets its watch up at each one,
 * with the same watch id: the watch keeps a session per house, by the phone's house id (the first
 * house's, `FIRST_HOUSE`, in the keys it always used), and shows one at a time (`watchShownHouse`). What the phone hands it, per house, is one of these: its provisioning (over
 * the reliable channel, since it carries the watch's tokens) or its selection (no secrets), with the
 * house's name and which house the phone shows now. The main house's entry is the one a watch app
 * that knows only one house reads, so the phone keeps sending that as before too.
 */
export type WatchHouse = { houseId: string; name: string };
/** `main` is the phone's main house, which the watch tags "Main house" only when it is set up there. */
export type WatchHouses<T extends WatchHouse> = { v: 2; current: string; main: string | null; houses: T[] };
export type WatchHouseProvisioning = WatchHouse & { provisioning: WatchProvisioning };
export type WatchHouseSelection = WatchHouse & { selection: WatchSelection };

/**
 * The houses in the order a watch lists them, the main house first (the phone's, `companion-houses.ts`),
 * then as given, each once, with the house the phone shows as it is, even one the watch isn't set up
 * at, so the watch can say so (`watchShownHouse`); the main house until the phone shows one.
 */
export function watchHouses<T extends WatchHouse>(houses: readonly T[], current: string | null, main: string | null): WatchHouses<T> {
  if (houses.length === 0) throw new Error("A watch is set up at one house at least.");
  const ids = houses.map((house) => house.houseId);
  if (new Set(ids).size !== ids.length) throw new Error("A watch is set up once at each house.");
  const ordered = [...houses.filter((house) => house.houseId === main), ...houses.filter((house) => house.houseId !== main)];
  return { v: 2, current: current ?? main ?? ordered[0]!.houseId, main, houses: ordered };
}

/** `watchHouses` for each house's provisioning, which must all be for the same watch. */
export function watchHousesProvisioning(
  houses: readonly WatchHouseProvisioning[],
  current: string | null,
  main: string | null,
): WatchHouses<WatchHouseProvisioning> {
  if (new Set(houses.map((house) => house.provisioning.watchId)).size > 1) throw new Error("Each house's provisioning is for the same watch.");
  return watchHouses(houses, current, main);
}

/** The Watches this phone set up that still work, from the devices the phone may see. */
export async function listWatches(request: ApiRequest, phoneDeviceId: string): Promise<PairedPhone[]> {
  const { devices } = await request<{ devices: PairedPhone[] }>("/api/v1/paired/devices?clientType=app-watch&status=active");
  return devices.filter((device) => device.parentDeviceId === phoneDeviceId);
}

/** Revokes one of this phone's Watches: the household stops accepting it. */
export function removeWatch(request: ApiRequest, watch: Pick<PairedPhone, "id">): Promise<unknown> {
  return request(`/api/v1/paired/devices/${encodeURIComponent(watch.id)}`, { method: "DELETE" });
}

/** Renames one of this phone's Watches, as the household lists it; an Apple Watch reports only "Apple Watch". */
export function renameWatch(request: ApiRequest, watch: Pick<PairedPhone, "id">, displayName: string): Promise<{ device: PairedPhone }> {
  return request(`/api/v1/paired/devices/${encodeURIComponent(watch.id)}`, { method: "PATCH", body: { displayName: displayName.trim() } });
}

/** The phone's Watch screen's words, for the platform of the watches it sets up. */
export function watchCopy(platform: WatchPlatform) {
  const watch = watchNoun(platform);
  const phone = watchPhoneNoun(platform);
  const apple = platform === "apple";
  return {
    title: "Watch",
    section: `Set up a ${watch}`,
    intro: apple
      ? "Open FamilyFi on the Apple Watch this iPhone is using, then tap Set up Watch here. Keep both apps open until setup finishes."
      : "Open FamilyFi on the Wear OS watch connected to this phone, then tap Set up watch here. Keep both apps open until setup finishes.",
    setUp: `Set up ${watch}`,
    settingUp: "Setting up…",
    ready: `This ${watch} is set up. It signs in on its own and stays signed in while it is used.`,
    unavailable: `Open FamilyFi on the ${apple ? "paired" : "connected"} ${watch} and keep the ${phone} nearby.`,
    storeFailed: `The ${watch} could not store its session. Try setup again.`,
    noWatch: apple ? "No Apple Watch is paired with this iPhone." : "No Wear OS watch is connected to this phone.",
    // An Apple Watch installs FamilyFi with the iPhone app; a Wear OS watch installs it from Google Play.
    notInstalled: apple
      ? "Install FamilyFi on the Apple Watch from the Watch app on this iPhone, then open it."
      : "FamilyFi isn't on this watch yet. Install it from Google Play on the watch, then open it.",
    install: apple ? null : "Install on watch",
    installSent: apple ? null : "Continue on the watch to install FamilyFi.",
    watches: `Your ${watch}es`,
    watchesSub: `Set up from this ${phone}. Tap one to choose the groups it shows.`,
    none: `No ${watch} is set up from this ${phone} yet.`,
    groups: `Groups on this ${watch}`,
    groupsSub: "Up to eight, in this order. Drag to reorder.",
    groupsNone: "None chosen yet. Choose up to eight.",
    // The phone no longer has this watch's groups: choosing them again sends them, with no new setup.
    forgotten: `This ${phone} no longer remembers which groups this ${watch} shows. Choose them again and FamilyFi sends them to the ${watch}.`,
    available: "More groups",
    full: `Eight is the most a ${watch} shows. Untick one to add another.`,
    moveUp: "Move up",
    moveDown: "Move down",
    gone: `This ${watch} is no longer set up from this ${phone}.`,
    rename: "Rename",
    renameTitle: `Rename this ${watch}`,
    renameBody: "The name FamilyFi lists it by, here and on the web.",
    renameConfirm: "Save",
    removeWatch: `Remove ${watch}…`,
    removeTitle: `Remove this ${watch}?`,
    removeBody: "It stops working with this household. To use FamilyFi on it again, set it up from this phone.",
    removeConfirm: `Remove ${watch}`,
    cancel: "Cancel",
    tryAgain: "Try again",
    // With more than one house: the watch is set up at each, while this phone shows that house.
    houses: `Houses on this ${watch}`,
    housesIntro: `Set up the ${watch} at each house while this ${phone} shows that house. The ${watch} shows the same house as this ${phone} unless you choose another on the ${watch}.`,
    houseSetUp: "Ready",
    houseNotSetUp: "Not set up yet",
    tablet: apple ? "Set up and manage a Watch from the iPhone it is paired with." : "Set up and manage a watch from the phone it is connected to.",
  } as const;
}
