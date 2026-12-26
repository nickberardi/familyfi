import type { PlainKey, Words } from "@/i18n/words";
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

const WAY_NAME: Record<WayIn, PlainKey> = {
  home: "connect.wayHome",
  quick: "connect.wayQuick",
  cloudflareAutomatic: "connect.wayCloudflareAutomatic",
  myDomain: "connect.wayMyDomain",
  tailscale: "connect.wayTailscale",
  cloudflareAdvanced: "connect.wayCloudflareAdvanced",
};

export function wayName(way: WayIn, { t }: Words): string {
  return t(WAY_NAME[way]);
}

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

export function connectionScreenCopy({ t }: Words) {
  return {
    title: t("connect.connection"),
    check: t("connect.checkNow"),
    checking: t("connect.checking"),
    tryAgain: t("connect.tryAgainNow"),
    seeConnection: t("connect.seeConnection"),
    familyfi: t("connect.familyfi"),
    gateway: t("connect.gateway"),
    gatewayCard: t("connect.gatewayCard"),
    lastChange: t("connect.lastChange"),
    nothingYet: t("connect.nothingYet"),
    security: t("connect.securityDetails"),
    signedInAs: t("connect.signedInAs"),
    key: t("connect.familyfiKey"),
    /** As Settings › Household names the switch (`routeLookupCopy`). */
    findingHome: t("settings.lookupTitle"),
    /** The More or About row's detail while FamilyFi isn't answering. */
    rowOffline: t("connect.rowOffline"),
    inUse: t("connect.inUse"),
    off: t("connect.off"),
    on: t("connect.on"),
    noAnswer: t("connect.noAnswer"),
    homeOnly: t("connect.homeOnly"),
    noNewAddress: t("connect.noNewAddress"),
  } as const;
}

export type { ReachState };

/**
 * Who reads the page: the device's own name ("This iPhone"), which app it is, and how often that app
 * tries FamilyFi again while it can't reach it (the FamilyFi app every `RETRY_SECONDS`; FamilyFi Me
 * at its own pace).
 */
export type ConnectionReader = { device: string; app: "app" | "me"; retrySeconds: number };

/** "every 15 seconds", "every minute", "every 2 minutes". */
export function retryEvery(seconds: number, { t }: Words): string {
  if (seconds === 60) return t("connect.everyMinute");
  if (seconds >= 60 && seconds % 60 === 0) return t("connect.everyMinutes", { count: seconds / 60 });
  return t("connect.everySeconds", { count: seconds });
}

/** The top card's title and line. `way` is the way in that last answered, if the device knows it. */
export function connectionHeadline(state: ReachState, way: WayIn | null, hasHome: boolean, reader: ConnectionReader, words: Words): { title: string; body: string } {
  const { t } = words;
  const { device } = reader;
  if (state === "checking") return { title: t("connect.checking"), body: t("connect.headlineChecking", { device: lower(device) }) };
  if (state === "trying") {
    return { title: t("connect.headlineTryingTitle"), body: t("connect.headlineTrying", { device, every: retryEvery(reader.retrySeconds, words) }) };
  }
  // Only from a way in that isn't on the home network does a read try Home Wi-Fi first now and then
  // (`tryLanFirst`); a My domain route is a `lan` route, so it stays in use at home.
  const thenHome = (body: string) => (hasHome ? `${body} ${t("connect.headlineBackHome", { count: LAN_RETRY_MINUTES })}` : body);
  switch (way) {
    case "home":
      return { title: t("connect.headlineHomeTitle"), body: t("connect.headlineHome", { device }) };
    case "quick":
      return { title: t("connect.headlineQuickTitle"), body: thenHome(t("connect.headlineQuick", { device: lower(device) })) };
    case "cloudflareAutomatic":
      return { title: t("connect.headlineAutomaticTitle"), body: thenHome(t("connect.headlineAutomatic", { device: lower(device) })) };
    case "cloudflareAdvanced":
      return { title: t("connect.headlineAdvancedTitle"), body: thenHome(t("connect.headlineAdvanced", { device: lower(device) })) };
    case "myDomain":
      return { title: t("connect.headlineMyDomainTitle"), body: t("connect.headlineMyDomain", { device }) };
    case "tailscale":
      return { title: t("connect.headlineTailscaleTitle"), body: thenHome(t("connect.headlineTailscale", { device })) };
    default:
      return { title: t("connect.connected"), body: t("connect.headlineConnected", { device }) };
  }
}

/** The More or About row's detail: the way in use, or that FamilyFi isn't answering. */
export function connectionRowDetail(state: ReachState, way: WayIn | null, words: Words): string {
  if (state === "trying") return words.t("connect.rowOffline");
  if (state === "checking" || !way) return "";
  return wayName(way, words);
}

/**
 * What the tab notice says while FamilyFi isn't answering: what is happening, and what to expect.
 * Rules live on the gateway, so they keep working; the home line only when the device holds a home route.
 */
export function offlineNotice(hasHome: boolean, reader: ConnectionReader, words: Words): { title: string; body: string; expect: { icon: "shield" | "users" | "house"; text: string }[] } {
  const { t } = words;
  return {
    title: t("connect.headlineTryingTitle"),
    body: t("connect.offlineBody", { device: reader.device, every: retryEvery(reader.retrySeconds, words) }),
    expect: [
      { icon: "shield", text: t("connect.offlineRules") },
      { icon: "users", text: t("connect.offlineCards") },
      ...(hasHome ? [{ icon: "house" as const, text: t("connect.offlineHome") }] : []),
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
export function connectionAlert(routes: readonly (Route & Pick<ConnectionRoute, "enabled">)[], reader: ConnectionReader, { t }: Words): ConnectionAlert | null {
  const enabled = routes.filter((route) => route.enabled);
  const outside = enabled.filter((route) => !isHomeNetworkRoute(route));
  const hasHome = outside.length < enabled.length;
  const me = reader.app === "me";
  if (!enabled.length) return null;
  if (!outside.length) {
    return {
      tone: "info",
      title: null,
      body: t(me ? "connect.alertHomeOnlyMe" : "connect.alertHomeOnly", { device: reader.device }),
      guide: null,
    };
  }
  if (!outside.every((route) => route.kind === "quick")) return null;
  const title = t("connect.alertNewAddress");
  if (me) {
    return {
      tone: "warning",
      title,
      body: hasHome ? t("connect.alertNewAddressHomeMe") : t("connect.alertNewAddressPairMe", { device: lower(reader.device) }),
      guide: null,
    };
  }
  return {
    tone: "warning",
    title,
    body: hasHome ? t("connect.alertNewAddressHome") : t("connect.alertNewAddressPair", { device: lower(reader.device) }),
    guide: { label: t("connect.alertCloudflareGuide"), url: CLOUDFLARE_AUTOMATIC_GUIDE },
  };
}

export type WayRow = { id: string; way: WayIn | "lookup"; name: string; tag: { label: string; tone: TagTone } | null; body: string; address: string | null };

/** The ways card's title and line: what the device holds, or, while nothing answers, what it tried. */
export function waysHeading(state: ReachState, reader: ConnectionReader, { t }: Words): { title: string; body: string } {
  const device = lower(reader.device);
  if (state === "trying") return { title: t("connect.waysTriedTitle", { device }), body: t("connect.waysTried") };
  return { title: t("connect.waysTitle", { device }), body: t(reader.app === "me" ? "connect.waysChangeMe" : "connect.waysChange") };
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
  words: Words,
): WayRow[] {
  const { t } = words;
  const copy = connectionScreenCopy(words);
  const { state, activeId, onWifi } = options;
  const device = lower(reader.device);
  const hasHome = routes.some((route) => route.enabled && isHomeNetworkRoute(route));
  const rows: WayRow[] = routes.map((route) => {
    const way = wayIn(route);
    const away = state === "trying" && way === "home" && !onWifi;
    const tag = !route.enabled
      ? { label: copy.off, tone: "neutral" as const }
      : state === "trying"
        ? away
          ? { label: copy.homeOnly, tone: "neutral" as const }
          : { label: copy.noAnswer, tone: "neutral" as const }
        : state === "connected" && route.id === activeId
          ? { label: copy.inUse, tone: "green" as const }
          : null;
    return { id: route.id, way, name: wayName(way, words), tag, body: route.enabled ? wayBody(way, route.edgeAuth, away, device, words) : t("connect.wayUnused"), address: wayAddress(route) };
  });
  const lookup = { id: "lookup", way: "lookup", name: copy.findingHome, address: null } as const;
  const lookupRow: WayRow = !options.lookup
    ? {
        ...lookup,
        tag: { label: copy.off, tone: "neutral" },
        body: `${t(hasHome ? "connect.lookupOffHome" : "connect.lookupOffPair", { device })} ${t(reader.app === "me" ? "connect.lookupTurnOnMe" : "connect.lookupTurnOn")}`,
      }
    : state === "trying" && options.lookedUp === "nothing"
      ? { ...lookup, tag: { label: copy.noNewAddress, tone: "neutral" }, body: t("connect.lookupNothing", { device: reader.device }) }
      : { ...lookup, tag: { label: copy.on, tone: "neutral" }, body: t("connect.lookupOn", { device }) };
  return [...rows, lookupRow];
}

function wayBody(way: WayIn, edgeAuth: ConnectionRoute["edgeAuth"], away: boolean, device: string, { t }: Words): string {
  switch (way) {
    case "home":
      return away ? t("connect.wayHomeAway") : t("connect.wayHomeBody", { device: capital(device) });
    case "quick":
      return t("connect.wayQuickBody");
    case "cloudflareAutomatic":
      return t("connect.wayAutomaticBody");
    case "myDomain":
      return t("connect.wayMyDomainBody");
    case "tailscale":
      return t("connect.wayTailscaleBody", { device });
    case "cloudflareAdvanced":
      return edgeAuth === "serviceToken" ? t("connect.wayAdvancedAccessBody", { device }) : t("connect.wayAdvancedBody");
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
  words: Words,
): StatusLine {
  const { t } = words;
  const status = unifi?.connectionStatus ?? null;
  const label =
    status === "connected" ? t("connect.connected") : status === "error" ? t("connect.gatewayUnreachable") : status === "unconfigured" ? t("connect.gatewayNotSetUp") : null;
  if (state === "trying") {
    const reported = (last: string) =>
      reachedAt ? t("connect.gatewayLastReportedAt", { when: formatLogWhen(reachedAt, timezone, words), status: last }) : t("connect.gatewayLastReported", { status: last });
    return { label: t("connect.gatewayUnknown"), detail: label ? reported(label) : null, tone: "muted" };
  }
  if (!label) return { label: t("connect.gatewayUnknown"), detail: null, tone: "muted" };
  return { label, detail: status === "error" ? unifi?.connectionError || null : null, tone: status === "connected" ? "on" : status === "error" ? "danger" : "muted" };
}

/** The household's latest change and how it landed: "Applied", with "Pause all internet · Sep 14, 7:58 PM". */
export function lastChangeLine(sync: SyncStatus | null, timezone: string, words: Words): StatusLine {
  const change = sync?.changes?.[0];
  if (!change) return { label: words.t("connect.nothingYet"), detail: words.t("connect.nothingYetDetail"), tone: "muted" };
  const tone = change.status === "applied" ? "on" : change.status === "failed" ? "danger" : "muted";
  return { label: changeResultLabel(change.status, words), detail: change.error || `${changeActionLabel(change.scope, words)} · ${formatLogWhen(change.updatedAt, timezone, words)}`, tone };
}

/** The top card's note when FamilyFi answers but can't reach the gateway. */
export function gatewayDown({ t }: Words) {
  return { title: t("connect.gatewayDownTitle"), body: t("connect.gatewayDown") } as const;
}

export type SecurityRow = { id: string; label: string; detail: string | null; value: string | null };

/** Security details: who the device acts as, the household's signing key, and how each way in is trusted. */
export function securityRows(
  options: { signedInAs: string | null; keyFingerprint: string; routes: readonly (Route & Pick<ConnectionRoute, "id" | "spkiSha256" | "enabled">)[] },
  reader: ConnectionReader,
  words: Words,
): SecurityRow[] {
  const { t } = words;
  const device = lower(reader.device);
  return [
    ...(options.signedInAs ? [{ id: "signed-in", label: t("connect.signedInAs"), detail: null, value: options.signedInAs }] : []),
    { id: "key", label: t("connect.familyfiKey"), detail: t("connect.keyChecks", { device: capital(device) }), value: shortPin(options.keyFingerprint) },
    ...options.routes
      .filter((route) => route.enabled)
      .map((route) => {
        const label = t("connect.wayCertificate", { way: wayName(wayIn(route), words) });
        return route.trustMode === "pinned" && route.spkiSha256
          ? { id: route.id, label, detail: t("connect.certificatePinned", { device }), value: shortPin(route.spkiSha256) }
          : { id: route.id, label, detail: t("connect.certificateSystem"), value: null };
      }),
  ];
}
