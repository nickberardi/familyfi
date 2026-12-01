import { changeActionLabel, changeResultColor, changeResultLabel, formatLogWhen, lastSweepAt, relativeSweep } from "./sync-copy";
import { connectionStatusLabel } from "./settings-copy";
import { CLOUDFLARE_AUTOMATIC_GUIDE, routeTrust, transportLabel } from "./connection-routes";
import type { ConnectionRoute, SyncStatus, UnifiSettings } from "./types";

/**
 * A paired phone's view of its connection: "connected" is three questions, so it answers each apart. This phone reaching FamilyFi is measured on the phone;
 * FamilyFi reaching the UniFi console is only relayed from the server; and the last change has its
 * own outcome. The phone never talks to UniFi.
 *
 * It also decides when the phone is offline: a flaky connection retries quickly before the phone says
 * so, and once it does, it keeps retrying until FamilyFi answers.
 */

/** How long after each failed refresh in a row the phone tries again: quickly at first, then steadily. */
export const OFFLINE_RETRY_MS = [2_000, 4_000, 8_000, 15_000] as const;

/** Failed refreshes in a row, each unable to reach FamilyFi at all, before the phone says it is offline. */
export const OFFLINE_AFTER_FAILURES = 3;

/** When to try again after `failures` failed refreshes in a row (1 or more). */
export function retryDelay(failures: number): number {
  return OFFLINE_RETRY_MS[Math.min(Math.max(failures, 1), OFFLINE_RETRY_MS.length) - 1]!;
}

/** Whether the phone has lost FamilyFi for long enough to say so, rather than a refresh that missed. */
export function isOffline(failures: number): boolean {
  return failures >= OFFLINE_AFTER_FAILURES;
}

export const HOP_COPY = {
  phone: "This device",
  familyfi: "FamilyFi",
  unifi: "UniFi",
  note: "Two independently authenticated hops. Your device never talks to UniFi.",
  offlineTitle: "Can't reach FamilyFi",
  offlineBody: "FamilyFi isn't answering on any of this device's routes. The app is paused until it does, and keeps trying by itself.",
  offlineQuick: "If FamilyFi restarted, after an automatic update for example, its Quick tunnel address changed. Re-pair this device from Pair Device in FamilyFi on the web, then unpair here and scan the new code. For an address that stays the same, set up Cloudflare on your own domain.",
  /** The same, for a device that also holds the home route, which brings the new address on home Wi-Fi. */
  offlineQuickHome: "If FamilyFi restarted, after an automatic update for example, its Quick tunnel address changed. Connect this device to home Wi-Fi to pick up the new one. If it still can't connect, re-pair this device from Pair Device in FamilyFi on the web. For an address that stays the same, set up Cloudflare on your own domain.",
  offlineQuickGuide: "Set up Cloudflare on your domain",
  retrying: "Trying again…",
  tryAgain: "Try again now",
} as const;

export type OfflineCopy = { body: string; guide: { label: string; url: string } | null };

/**
 * What the offline screen says. A phone whose only way in from outside is a Quick tunnel can't follow
 * a restart's new address when its lookup found nothing either: with a home-network route it picks
 * the address up on home Wi-Fi, without one it is told to pair again. Either way it is pointed at a
 * permanent Cloudflare address.
 */
export function offlineCopy(routes: readonly Pick<ConnectionRoute, "kind" | "transport">[]): OfflineCopy {
  const outside = routes.filter((route) => route.transport !== "lan");
  const quickOnly = outside.length > 0 && outside.every((route) => route.kind === "quick");
  if (!quickOnly) return { body: HOP_COPY.offlineBody, guide: null };
  const home = outside.length < routes.length;
  return { body: `${HOP_COPY.offlineBody} ${home ? HOP_COPY.offlineQuickHome : HOP_COPY.offlineQuick}`, guide: { label: HOP_COPY.offlineQuickGuide, url: CLOUDFLARE_AUTOMATIC_GUIDE } };
}

export type Hop = {
  /** A colour token for its dot and status: `var(--ff-…)`. */
  tone: string;
  section: string;
  status: string;
  detail: string;
  footnote: string | null;
};

export type PhoneHopState = "connected" | "checking" | "offline";

/** This phone → FamilyFi: measured here, on the route that last answered. */
export function phoneHop(state: PhoneHopState, route: Pick<ConnectionRoute, "url" | "transport" | "trustMode" | "spkiSha256" | "edgeAuth"> | null): Hop {
  const where = route ? `${transportLabel(route.transport)} · ${route.url}` : null;
  if (state === "offline") {
    return {
      tone: "var(--ff-danger)",
      section: "This device → FamilyFi",
      status: "Not connected",
      detail: "No route answered. Check this device is on the home network or that remote access is on.",
      footnote: where,
    };
  }
  if (state === "checking") {
    return { tone: "var(--ff-paused)", section: "This device → FamilyFi", status: "Checking…", detail: "Measured from this device.", footnote: where };
  }
  return {
    tone: "var(--ff-on)",
    section: "This device → FamilyFi",
    status: "Connected",
    detail: route ? `${routeTrust(route)}. Measured from this device, not reported by the server.` : "Measured from this device.",
    footnote: where,
  };
}

/**
 * FamilyFi → UniFi console: reported by the server, from the last household it sent. While this phone
 * is offline it cannot ask, so the hop is unknown and says what the server last reported.
 */
export function gatewayHop(
  unifi: Pick<UnifiSettings, "connectionStatus" | "connectionError"> | null,
  sync: SyncStatus | null,
  phone: PhoneHopState,
  now = new Date(),
): Hop {
  const status = unifi?.connectionStatus ?? null;
  const sweep = lastSweepAt(sync);
  const footnote = sweep ? `Last sweep ${relativeSweep(sweep, now)}` : null;
  if (phone === "offline") {
    return {
      tone: "var(--ff-muted)",
      section: "FamilyFi → UniFi console",
      status: "Unknown",
      detail: status
        ? `This device can't reach FamilyFi to ask. Last reported: ${connectionStatusLabel(status)}.`
        : "This device can't reach FamilyFi to ask.",
      footnote,
    };
  }
  return {
    tone: status === "connected" ? "var(--ff-on)" : status === "error" ? "var(--ff-danger)" : "var(--ff-muted)",
    section: "FamilyFi → UniFi console",
    status: status ? connectionStatusLabel(status) : "Unknown",
    detail: unifi?.connectionError || "Local Network Integration API, key held by FamilyFi. Reported by the server, not measured from this device.",
    footnote,
  };
}

/** The household's latest change and how it landed. */
export function changeHop(sync: SyncStatus | null, timezone: string): Hop {
  const change = sync?.changes?.[0];
  if (!change) {
    return { tone: "var(--ff-muted)", section: "Your last change", status: "Nothing yet", detail: "Pause or resume something and its outcome shows up here.", footnote: null };
  }
  return {
    tone: changeResultColor(change.status),
    section: "Your last change",
    status: changeResultLabel(change.status),
    detail: change.error || `${changeActionLabel(change.scope)}: the gateway has the requested state.`,
    footnote: formatLogWhen(change.updatedAt, timezone),
  };
}

/**
 * What a diagram link draws: a check when it works, a cross when it fails, dots while this phone checks,
 * a dash when it is not set up, and a question mark when this phone cannot know.
 */
export type HopMark = "ok" | "failed" | "checking" | "off" | "unknown";

export type HopLink = { tone: string; mark: HopMark; label: string };

/** The diagram's two links: this phone to FamilyFi, and FamilyFi to UniFi, each with its mark, tone and spoken label. */
export function hopLinks(phone: PhoneHopState, unifi: Pick<UnifiSettings, "connectionStatus"> | null): { phone: HopLink; unifi: HopLink } {
  const phoneLink: HopLink =
    phone === "connected"
      ? { tone: "var(--ff-on)", mark: "ok", label: "Connected" }
      : phone === "checking"
        ? { tone: "var(--ff-paused)", mark: "checking", label: "Checking" }
        : { tone: "var(--ff-danger)", mark: "failed", label: "Not connected" };
  const status = unifi?.connectionStatus ?? null;
  const unifiLink: HopLink =
    phone === "offline" || !status
      ? { tone: "var(--ff-muted)", mark: "unknown", label: "Unknown" }
      : status === "connected"
        ? { tone: "var(--ff-on)", mark: "ok", label: connectionStatusLabel(status) }
        : status === "error"
          ? { tone: "var(--ff-danger)", mark: "failed", label: connectionStatusLabel(status) }
          : { tone: "var(--ff-muted)", mark: "off", label: connectionStatusLabel(status) };
  return { phone: phoneLink, unifi: unifiLink };
}
