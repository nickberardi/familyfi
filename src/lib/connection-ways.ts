import { ENGLISH, type Words } from "@/i18n/words";
import { LAN_RETRY_MS, orderRoutes, type DeviceNetwork } from "./companion-request";
import { OFFLINE_RETRY_MS, type ReachState } from "./connection-hops";
import { CLOUDFLARE_AUTOMATIC_GUIDE, isPrivateOrigin, shortPin } from "./connection-routes";
import type { TagTone } from "./tag-tone";
import { changeActionLabel, changeResultLabel, formatLogWhen } from "./sync-copy";
import type { ConnectionRoute, SyncStatus, UnifiSettings } from "./types";

/**
 * A paired device's Connection screen, in a parent's words: which way in it is using now, every way in
 * it holds and what each is for, what happens while none answers, and FamilyFi's own link to the
 * gateway. The FamilyFi app and FamilyFi Me draw the same screen, so every line takes the device's own
 * name: "This device" in the app, "This iPhone" (or iPad) in FamilyFi Me.
 */

/**
 * The ways in as the Connection screen lists them, in the order a request tries them
 * (`orderRoutes`), then the ones FamilyFi turned off; the way in use; and whether the device holds a
 * home route and is on Wi-Fi. Both apps read this, each from its own reach state.
 */
export function connectionRoutesView(endpoints: readonly ConnectionRoute[], activeRouteId: string | null, network: DeviceNetwork | null) {
  const all = [...endpoints];
  const routes = [...orderRoutes(all, activeRouteId, network), ...all.filter((route) => !route.enabled)];
  const active = all.find((route) => route.id === activeRouteId) ?? null;
  return {
    routes,
    way: active ? wayIn(active) : null,
    activeId: activeRouteId,
    hasHome: routes.some((route) => route.enabled && isHomeNetworkRoute(route)),
    onWifi: network?.kind === "wifi",
  };
}

/** The ways in a phone can hold, named as Pair Device and Settings › Household name them. */
export type WayIn = "home" | "quick" | "cloudflareAutomatic" | "myDomain" | "tailscale" | "cloudflareAdvanced";

type Route = Pick<ConnectionRoute, "kind" | "transport" | "trustMode" | "url">;

/**
 * Whether a route reaches FamilyFi on the home network: the home route (In-home access, pinned to
 * FamilyFi's own certificate) or any other `lan` route on a private address. The lookup service's
 * copy leaves these out, so a phone keeps the ones it holds (`lookupRoutes`).
 */
export function isHomeNetworkRoute(route: Pick<ConnectionRoute, "transport" | "trustMode" | "url">): boolean {
  return route.transport === "lan" && (route.trustMode === "pinned" || isPrivateOrigin(route.url));
}

/** Which way in a route is. */
export function wayIn(route: Route): WayIn {
  if (route.kind === "quick") return "quick";
  if (route.kind === "domain") return "cloudflareAutomatic";
  if (route.transport === "tailscale") return "tailscale";
  if (route.transport === "cloudflare") return "cloudflareAdvanced";
  return isHomeNetworkRoute(route) ? "home" : "myDomain";
}

export const WAY_NAME: Record<WayIn, string> = {
  home: "Home Wi-Fi",
  quick: "Quick tunnel",
  cloudflareAutomatic: "Cloudflare Automatic",
  myDomain: "My domain",
  tailscale: "Tailscale",
  cloudflareAdvanced: "Cloudflare Advanced",
};

/** "This device" in a sentence's middle: "this device", "this iPhone". */
function lower(device: string): string {
  return device.charAt(0).toLowerCase() + device.slice(1);
}

/** A route's address without its scheme, as a person reads it: `192.168.1.20:7003`, `calm-river.trycloudflare.com`. */
export function wayAddress(route: Pick<ConnectionRoute, "url">): string {
  try {
    return new URL(route.url).host;
  } catch {
    return route.url;
  }
}

/** How often a device away from Home Wi-Fi tries it first again while on Wi-Fi, in minutes. */
const LAN_RETRY_MINUTES = LAN_RETRY_MS / 60_000;

/** How often a device that can't reach FamilyFi tries again, in seconds: the steady retry. */
export const RETRY_SECONDS = OFFLINE_RETRY_MS[OFFLINE_RETRY_MS.length - 1]! / 1000;

export const CONNECTION_SCREEN_COPY = {
  title: "Connection",
  check: "Check now",
  checking: "Checking…",
  tryAgain: "Try again now",
  seeConnection: "See connection",
  familyfi: "FamilyFi",
  gateway: "Gateway",
  gatewayCard: "FamilyFi and your gateway",
  lastChange: "Your last change",
  nothingYet: "Nothing yet",
  security: "Security details",
  signedInAs: "Signed in as",
  key: "Your FamilyFi’s key",
  /** As Settings › Household names the switch (`ROUTE_LOOKUP_COPY`), kept here so the phones read no settings words. */
  findingHome: "Finding home",
  /** The More or About row's detail while FamilyFi isn't answering. */
  rowOffline: "Can’t reach",
  inUse: "In use",
  off: "Off",
  on: "On",
  noAnswer: "No answer",
  homeOnly: "Home only",
  noNewAddress: "No new address",
} as const;

export type { ReachState };

/** Who reads the screen: the FamilyFi app's parent, or FamilyFi Me, where a parent changes things. */
/**
 * Who reads the page: the device's own name ("This iPhone"), which app it is, and how often that app
 * tries FamilyFi again while it can't reach it (the FamilyFi app every `RETRY_SECONDS`; FamilyFi Me
 * at its own pace).
 */
export type ConnectionReader = { device: string; app: "app" | "me"; retrySeconds: number };

/** "every 15 seconds", "every minute", "every 2 minutes". */
export function retryEvery(seconds: number): string {
  if (seconds === 60) return "every minute";
  if (seconds > 60 && seconds % 60 === 0) return `every ${seconds / 60} minutes`;
  return `every ${seconds} seconds`;
}

/** The top card's title and line. `way` is the way in that last answered, if the device knows it. */
export function connectionHeadline(state: ReachState, way: WayIn | null, hasHome: boolean, reader: ConnectionReader): { title: string; body: string } {
  const { device } = reader;
  if (state === "checking") return { title: CONNECTION_SCREEN_COPY.checking, body: `Trying ${lower(device)}’s addresses for FamilyFi.` };
  if (state === "trying") {
    return { title: "Trying to reach FamilyFi", body: `None of the addresses below answered yet. ${device} tries again ${retryEvery(reader.retrySeconds)}.` };
  }
  // Only from a way in that isn't on the home network does a read try Home Wi-Fi first now and then
  // (`tryLanFirst`); a My domain route is a `lan` route, so it stays in use at home.
  const backHome = hasHome ? ` On your home Wi-Fi, it switches to Home Wi-Fi within ${LAN_RETRY_MINUTES} minutes.` : "";
  switch (way) {
    case "home":
      return { title: "Connected on home Wi-Fi", body: `${device} reaches FamilyFi straight over your home network.` };
    case "quick":
      return { title: "Connected through Quick tunnel", body: `Away from home, ${lower(device)} reaches FamilyFi through Cloudflare.${backHome}` };
    case "cloudflareAutomatic":
      return { title: "Connected through Cloudflare Automatic", body: `Away from home, ${lower(device)} reaches FamilyFi through Cloudflare at your own domain.${backHome}` };
    case "cloudflareAdvanced":
      return { title: "Connected through Cloudflare Advanced", body: `Away from home, ${lower(device)} reaches FamilyFi through your own Cloudflare Tunnel.${backHome}` };
    case "myDomain":
      return { title: "Connected through My domain", body: `${device} reaches FamilyFi at the address you publish yourself.` };
    case "tailscale":
      return { title: "Connected through Tailscale", body: `${device} reaches FamilyFi through Tailscale.${backHome}` };
    default:
      return { title: "Connected", body: `${device} reaches FamilyFi.` };
  }
}

/** The More or About row's detail: the way in use, or that FamilyFi isn't answering. */
export function connectionRowDetail(state: ReachState, way: WayIn | null): string {
  if (state === "trying") return CONNECTION_SCREEN_COPY.rowOffline;
  if (state === "checking" || !way) return "";
  return WAY_NAME[way];
}

/**
 * What the tab notice says while FamilyFi isn't answering: what is happening, and what to expect.
 * Rules live on the gateway, so they keep working; the home line only when the device holds a home route.
 */
export function offlineNotice(hasHome: boolean, reader: ConnectionReader): { title: string; body: string; expect: { icon: "shield" | "users" | "house"; text: string }[] } {
  return {
    title: "Trying to reach FamilyFi",
    body: `${reader.device} can’t reach your FamilyFi right now. It tries again by itself ${retryEvery(reader.retrySeconds)}.`,
    expect: [
      { icon: "shield", text: "Rules already on your gateway keep working." },
      { icon: "users", text: "Your family’s cards come back here when it reconnects." },
      ...(hasHome ? [{ icon: "house" as const, text: "On your home Wi-Fi, it connects straight to FamilyFi." }] : []),
    ],
  };
}

export type ConnectionAlert = { tone: "info" | "warning"; title: string | null; body: string; guide: { label: string; url: string } | null };

/**
 * The note under "Trying to reach FamilyFi", when there is something to know. A device whose only way
 * in from outside is a Quick tunnel loses it when FamilyFi restarts: with a home route it picks the
 * new address up on home Wi-Fi, without one it pairs again. A device with no way in from outside
 * reaches FamilyFi at home only. FamilyFi Me sends a child to a parent, and never to a guide.
 */
export function connectionAlert(routes: readonly (Route & Pick<ConnectionRoute, "enabled">)[], reader: ConnectionReader): ConnectionAlert | null {
  const enabled = routes.filter((route) => route.enabled);
  const outside = enabled.filter((route) => !isHomeNetworkRoute(route));
  const hasHome = outside.length < enabled.length;
  const me = reader.app === "me";
  if (!enabled.length) return null;
  if (!outside.length) {
    return {
      tone: "info",
      title: null,
      body: me
        ? `${reader.device} reaches FamilyFi on home Wi-Fi only. A parent can turn on Remote access in FamilyFi on the web.`
        : `${reader.device} reaches FamilyFi on home Wi-Fi only. To reach it from anywhere, turn on Remote access on Pair Device in FamilyFi on the web.`,
      guide: null,
    };
  }
  if (!outside.every((route) => route.kind === "quick")) return null;
  const title = "FamilyFi may have a new address";
  if (me) {
    return {
      tone: "warning",
      title,
      body: hasHome ? "Join your home Wi-Fi to pick it up. If it still can’t connect, ask a parent to check FamilyFi." : `Ask a parent to check FamilyFi, or to pair ${lower(reader.device)} again.`,
      guide: null,
    };
  }
  return {
    tone: "warning",
    title,
    body: hasHome
      ? "If FamilyFi restarted, its Quick tunnel address changed. Join your home Wi-Fi to pick up the new one."
      : `If FamilyFi restarted, its Quick tunnel address changed. Pair ${lower(reader.device)} again from Pair Device in FamilyFi on the web.`,
    guide: { label: "Set up Cloudflare on your domain", url: CLOUDFLARE_AUTOMATIC_GUIDE },
  };
}

export type WayRow = { id: string; way: WayIn | "lookup"; name: string; tag: { label: string; tone: TagTone } | null; body: string; address: string | null };

/** The ways card's title and line: what the device holds, or, while nothing answers, what it tried. */
export function waysHeading(state: ReachState, reader: ConnectionReader): { title: string; body: string } {
  const device = lower(reader.device);
  if (state === "trying") return { title: `What ${device} tried`, body: "In the order it tries them." };
  return {
    title: `How ${device} reaches FamilyFi`,
    body:
      reader.app === "me"
        ? "A parent changes these in FamilyFi on the web."
        : "Change these in FamilyFi on the web: Remote access on Pair Device, In-home access in Settings › Household.",
  };
}

/**
 * One row for each way in, in the order `routes` gives (the order the device tries them), then
 * Finding home. `active` is the route that last answered; `onWifi` says whether a home route can
 * answer at all now. `lookup` is whether the household publishes to the lookup service, and
 * `lookedUp` what the device's last look found while nothing answered.
 */
export function wayRows(
  routes: readonly (Route & Pick<ConnectionRoute, "id" | "enabled" | "edgeAuth">)[],
  options: { state: ReachState; activeId: string | null; onWifi: boolean; lookup: boolean; lookedUp: "nothing" | null },
  reader: ConnectionReader,
): WayRow[] {
  const { state, activeId, onWifi } = options;
  const device = lower(reader.device);
  const hasHome = routes.some((route) => route.enabled && isHomeNetworkRoute(route));
  const rows: WayRow[] = routes.map((route) => {
    const way = wayIn(route);
    const away = state === "trying" && way === "home" && !onWifi;
    const tag = !route.enabled
      ? { label: CONNECTION_SCREEN_COPY.off, tone: "neutral" as const }
      : state === "trying"
        ? away
          ? { label: CONNECTION_SCREEN_COPY.homeOnly, tone: "neutral" as const }
          : { label: CONNECTION_SCREEN_COPY.noAnswer, tone: "neutral" as const }
        : state === "connected" && route.id === activeId
          ? { label: CONNECTION_SCREEN_COPY.inUse, tone: "green" as const }
          : null;
    return { id: route.id, way, name: WAY_NAME[way], tag, body: route.enabled ? wayBody(way, route.edgeAuth, away, device) : "FamilyFi doesn’t use this address now.", address: wayAddress(route) };
  });
  const lookupRow: WayRow = !options.lookup
    ? {
        id: "lookup",
        way: "lookup",
        name: CONNECTION_SCREEN_COPY.findingHome,
        tag: { label: CONNECTION_SCREEN_COPY.off, tone: "neutral" },
        body: `${hasHome ? `If the address changes, ${device} picks up the new one on home Wi-Fi.` : `If the address changes, ${device} pairs again.`} ${
          reader.app === "me" ? "A parent can turn on Finding home in FamilyFi on the web." : "Turn on Finding home in Settings › Household on the web."
        }`,
        address: null,
      }
    : state === "trying" && options.lookedUp === "nothing"
      ? { id: "lookup", way: "lookup", name: CONNECTION_SCREEN_COPY.findingHome, tag: { label: CONNECTION_SCREEN_COPY.noNewAddress, tone: "neutral" }, body: `${reader.device} asked FamilyFi’s lookup service. It has nothing newer yet.`, address: null }
      : {
          id: "lookup",
          way: "lookup",
          name: CONNECTION_SCREEN_COPY.findingHome,
          tag: { label: CONNECTION_SCREEN_COPY.on, tone: "neutral" },
          body: `If no address answers, ${device} asks FamilyFi’s lookup service for the new one. It only uses an address that comes from your FamilyFi.`,
          address: null,
        };
  return [...rows, lookupRow];
}

function wayBody(way: WayIn, edgeAuth: ConnectionRoute["edgeAuth"], away: boolean, device: string): string {
  switch (way) {
    case "home":
      return away ? "Used on your home Wi-Fi. It doesn’t answer away from home." : `Used on your home Wi-Fi. ${capital(device)} talks to FamilyFi without leaving home.`;
    case "quick":
      return "Used away from home, through Cloudflare. The address changes each time FamilyFi restarts.";
    case "cloudflareAutomatic":
      return "Used away from home, through Cloudflare, at your own domain. The address stays the same.";
    case "myDomain":
      return "Used away from home, at the address you publish yourself.";
    case "tailscale":
      return `Used when Tailscale is on, on ${device}.`;
    case "cloudflareAdvanced":
      return edgeAuth === "serviceToken"
        ? `Used away from home, through your own Cloudflare Tunnel. Cloudflare Access checks ${device}’s token before letting it in.`
        : "Used away from home, through your own Cloudflare Tunnel.";
  }
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export type StatusLine = { label: string; detail: string | null; tone: "on" | "danger" | "muted" };

/**
 * FamilyFi's link to the gateway, as the server last reported it. While the device can't reach
 * FamilyFi it can't ask, so it says what was last reported, and when.
 */
export function gatewayLine(
  unifi: Pick<UnifiSettings, "connectionStatus" | "connectionError"> | null,
  /** When FamilyFi last reached the gateway, from `GET /api/v1/connection` (`unifi.lastReachedAt`). */
  reachedAt: string | null,
  state: ReachState,
  timezone: string,
  words: Words = ENGLISH,
): StatusLine {
  const status = unifi?.connectionStatus ?? null;
  const label = status === "connected" ? "Connected" : status === "error" ? "Can’t reach your gateway" : status === "unconfigured" ? "Not set up" : null;
  if (state === "trying") {
    return { label: "Unknown", detail: label ? `Last reported${reachedAt ? ` at ${formatLogWhen(reachedAt, timezone, words)}` : ""}: ${label}` : null, tone: "muted" };
  }
  if (!label) return { label: "Unknown", detail: null, tone: "muted" };
  return { label, detail: status === "error" ? unifi?.connectionError || null : null, tone: status === "connected" ? "on" : status === "error" ? "danger" : "muted" };
}

/** The household's latest change and how it landed: "Applied", with "Pause all internet · Sep 14, 7:58 PM". */
export function lastChangeLine(sync: SyncStatus | null, timezone: string, words: Words = ENGLISH): StatusLine {
  const change = sync?.changes?.[0];
  if (!change) return { label: CONNECTION_SCREEN_COPY.nothingYet, detail: "Pause or resume something and it shows here.", tone: "muted" };
  const tone = change.status === "applied" ? "on" : change.status === "failed" ? "danger" : "muted";
  return { label: changeResultLabel(change.status, words), detail: change.error || `${changeActionLabel(change.scope, words)} · ${formatLogWhen(change.updatedAt, timezone, words)}`, tone };
}

/** The top card's note when FamilyFi answers but can't reach the gateway. */
export const GATEWAY_DOWN = { title: "FamilyFi can’t reach your gateway", body: "Changes wait until it can. Settings › Gateway on the web shows why." } as const;

export type SecurityRow = { id: string; label: string; detail: string | null; value: string | null };

/** Security details: who the device acts as, the household's signing key, and how each way in is trusted. */
export function securityRows(
  options: { signedInAs: string | null; keyFingerprint: string; routes: readonly (Route & Pick<ConnectionRoute, "id" | "spkiSha256" | "enabled">)[] },
  reader: ConnectionReader,
): SecurityRow[] {
  const device = lower(reader.device);
  return [
    ...(options.signedInAs ? [{ id: "signed-in", label: CONNECTION_SCREEN_COPY.signedInAs, detail: null, value: options.signedInAs }] : []),
    { id: "key", label: CONNECTION_SCREEN_COPY.key, detail: `${capital(device)} checks that each address list comes from your FamilyFi.`, value: shortPin(options.keyFingerprint) },
    ...options.routes
      .filter((route) => route.enabled)
      .map((route) =>
        route.trustMode === "pinned" && route.spkiSha256
          ? { id: route.id, label: `${WAY_NAME[wayIn(route)]} certificate`, detail: `Pinned when ${device} paired.`, value: shortPin(route.spkiSha256) }
          : { id: route.id, label: `${WAY_NAME[wayIn(route)]} certificate`, detail: "Checked by the system.", value: null },
      ),
  ];
}
