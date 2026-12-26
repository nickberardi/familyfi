/**
 * Parent-facing copy and small pure helpers for the Pair Device page: how a route is
 * named, which Remote access choice the published route stands for, and what a pairing
 * code looks like.
 */
import type { PlainKey, Words } from "@/i18n/words";
import { ageOf } from "./sync-copy";
import type { ConnectionRoute, ConnectionTransport, PairedPhone, RemoteAccess } from "./types";

const TRANSPORT_LABEL = new Map<string, PlainKey>([
  ["lan", "connect.wayMyDomain"],
  ["tailscale", "connect.wayTailscale"],
  ["cloudflare", "connect.transportCloudflare"],
] satisfies [ConnectionTransport, PlainKey][]);

export function transportLabel(transport: string, { t }: Words): string {
  const label = TRANSPORT_LABEL.get(transport);
  return label ? t(label) : transport;
}

/** Only a My domain route may pin a certificate; everything else uses ordinary trust. */
export function canPin(transport: ConnectionTransport): boolean {
  return transport === "lan";
}

/**
 * The home network address as an origin, or null when it is not one: http or https, with no
 * credentials, path, query or fragment. Unlike a route it may be plain http, as FamilyFi often is at home.
 */
export function homeOrigin(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const bare = url.username === "" && url.password === "" && (url.pathname === "" || url.pathname === "/") && url.search === "" && url.hash === "";
  return (url.protocol === "https:" || url.protocol === "http:") && url.hostname !== "" && bare ? url.origin : null;
}

/** `GET /api/v1/connection/home`: the saved home network address, and the address this request came in at. */
export type HomeAccess = { url: string | null; current: { url: string; private: boolean } };

/** The address agents pair at: the saved one, or the current one when it is private; null asks for one. */
export function homeAddress(home: HomeAccess): string | null {
  return home.url ?? (home.current.private ? home.current.url : null);
}

/**
 * Whether an origin can only be reached inside a home: a private, loopback, link-local or
 * carrier-grade NAT address, `localhost`, or a `.local` or `.home.arpa` name. In-home access
 * suggests the address the web app was opened at only when it is one of these; a public name
 * may sit behind a proxy's sign-in page, which an agent cannot get past.
 */
export function isPrivateOrigin(origin: string): boolean {
  let host: string;
  try {
    host = new URL(origin).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host === "home.arpa" || host.endsWith(".home.arpa")) return true;
  if (host.startsWith("[")) {
    const v6 = host.slice(1, -1);
    // An IPv4 address written the IPv6 way (`[::ffff:192.168.1.5]`, which URL keeps as `[::ffff:c0a8:105]`).
    const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v6);
    if (mapped) {
      const [high, low] = [parseInt(mapped[1]!, 16), parseInt(mapped[2]!, 16)];
      return isPrivateIPv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
    }
    return v6 === "::1" || /^f[cd][0-9a-f]{0,2}:/.test(v6) || /^fe[89ab][0-9a-f]?:/.test(v6);
  }
  return isPrivateIPv4(host);
}

function isPrivateIPv4(host: string): boolean {
  const octets = host.split(".");
  if (octets.length !== 4 || !octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255)) return false;
  const [a = 0, b = 0] = octets.map(Number);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

const WIKI = "https://github.com/nickberardi/familyfi/wiki";
/** My domain: publishing FamilyFi yourself, through a reverse proxy or a tunnel you run. */
export const MY_DOMAIN_GUIDE = `${WIKI}/Remote-access-home-network`;
/** Running Tailscale Serve as a sidecar container. */
export const TAILSCALE_GUIDE = `${WIKI}/Remote-access-Tailscale`;
/** FamilyFi's own Cloudflare Tunnel on your domain: the permanent address a Quick tunnel lacks. */
export const CLOUDFLARE_AUTOMATIC_GUIDE = `${WIKI}/Remote-access-Cloudflare-Automatic`;
/** Running your own Cloudflare Tunnel, optionally behind Cloudflare Access. */
export const CLOUDFLARE_GUIDE = `${WIKI}/Remote-access-Cloudflare-Tunnel`;
/**
 * The assistants that connect from their maker's cloud through a custom connector (Claude, ChatGPT and
 * the rest): the app calls them AI assistants, never by name, and the wiki keeps the list, so a new one needs no change here.
 */
export const AI_ASSISTANTS_GUIDE = `${WIKI}/AI-assistants`;
/** Letting AI assistants through Cloudflare Access, at an assistant address with Managed OAuth. */
export const CLOUDFLARE_ASSISTANT_GUIDE = `${WIKI}/Assistants-through-Cloudflare-Access`;

/** How long a device counts as in use: Cloudflare's longest grace period for a rotated secret. */
export const ACTIVE_DEVICE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * How far a route's current Cloudflare Access token has reached the household's devices.
 * Devices pick it up the next time they reach FamilyFi; until all active ones have it,
 * Cloudflare must keep accepting what they hold — no Access application yet for a first token,
 * the old token for a replacement — or it turns them away. Revoked devices, and ones not seen within
 * Cloudflare's longest grace period, are not waited for.
 */
export function accessRollout(
  route: Pick<ConnectionRoute, "id" | "edgeTokenVersion">,
  devices: readonly Pick<PairedPhone, "displayName" | "revokedAt" | "lastSeenAt" | "edgeTokens">[],
  now = Date.now(),
  { t }: Words,
): { done: boolean; text: string } {
  const version = route.edgeTokenVersion ?? 0;
  const active = devices.filter((device) => !device.revokedAt && device.lastSeenAt && now - new Date(device.lastSeenAt).getTime() <= ACTIVE_DEVICE_WINDOW_MS);
  const behind = active.filter((device) => !device.edgeTokens.some((token) => token.endpointId === route.id && token.version >= version));
  const replaced = version > 1;
  if (!active.length) return { done: true, text: t("connect.rolloutNone") };
  if (!behind.length) return { done: true, text: replaced ? t("connect.rolloutDoneReplaced") : t("connect.rolloutDone") };
  // Each part counts its own phones: those that have the token, then those waited for.
  const have = { count: active.length - behind.length, total: active.length };
  const waiting = { count: behind.length, names: behind.map((device) => device.displayName).join(", ") };
  const text = replaced
    ? `${t("connect.rolloutHaveReplaced", have)} ${t("connect.rolloutWaitingReplaced", waiting)}`
    : `${t("connect.rolloutHave", have)} ${t("connect.rolloutWaiting", waiting)}`;
  return { done: false, text };
}

/**
 * Everything Remote access can publish. `myDomain`, `tailscale` and `cloudflareAdvanced` are
 * routes the household runs; `quick` and `cloudflareAutomatic` are FamilyFi's own tunnel.
 * `myDomain` is the do-it-yourself one: any HTTPS address the household publishes itself.
 */
export type RemoteChoice = "off" | "quick" | "myDomain" | "tailscale" | "cloudflareAutomatic" | "cloudflareAdvanced";

/** The transport a household-run choice saves its route with. */
export const OWN_TRANSPORT: Partial<Record<RemoteChoice, ConnectionTransport>> = { myDomain: "lan", tailscale: "tailscale", cloudflareAdvanced: "cloudflare" };

/** Which choice the published route stands for. */
export function remoteChoice(tunnel: Pick<RemoteAccess, "mode" | "endpointId">, routes: readonly ConnectionRoute[]): RemoteChoice {
  const route = routes.find((item) => item.id === tunnel.endpointId);
  if (!route) {
    // Nothing is published yet while a first quick tunnel comes up or a domain is being set up.
    if (tunnel.mode === "quick") return "quick";
    return tunnel.mode === "named" ? "cloudflareAutomatic" : "off";
  }
  return routeChoice(route);
}

/** The choice that publishes a saved route. */
export function routeChoice(route: Pick<ConnectionRoute, "kind" | "transport">): Exclude<RemoteChoice, "off"> {
  if (route.kind === "quick") return "quick";
  if (route.kind === "domain") return "cloudflareAutomatic";
  if (route.transport === "tailscale") return "tailscale";
  return route.transport === "cloudflare" ? "cloudflareAdvanced" : "myDomain";
}

/**
 * Why an AI assistant (one in its maker's cloud, AI_ASSISTANTS_GUIDE) can't reach a published route, or null
 * when it can: a Tailscale route is on the household's own network, and Cloudflare Access turns away
 * anything without the phones' service token, which no agent ever holds. Remote access for AI
 * assistants on Pair Agent gives them an address of their own instead.
 */
export function assistantBlocker(route: Pick<ConnectionRoute, "transport" | "edgeAuth"> | null): "tailscale" | "access" | null {
  if (!route) return null;
  if (route.transport === "tailscale") return "tailscale";
  return route.edgeAuth === "serviceToken" ? "access" : null;
}

/** A team domain as FamilyFi stores it (`<team>.cloudflareaccess.com`), however it was typed. */
export function teamDomainOf(raw: string): string {
  const value = raw.trim().toLowerCase().replace(/\/+$/, "").replace(/^https:\/\//, "");
  return value.endsWith(".cloudflareaccess.com") ? value : `${value}.cloudflareaccess.com`;
}

/**
 * Whether saving Remote access for AI assistants over what is saved revokes the agents assistants
 * connected through Cloudflare Access: leaving it, or another team, leaves them unreachable, so FamilyFi
 * revokes them.
 */
export function endsAssistants(saved: { teamDomain: string } | null | undefined, next: { teamDomain: string } | null): boolean {
  if (!saved) return false;
  return !next || teamDomainOf(next.teamDomain) !== saved.teamDomain;
}

/** What to say before a change that disconnects the assistants connected through Cloudflare Access. */
export const ENDS_ASSISTANTS: PlainKey = "connect.endsAssistants";

/** What Connect an agent says when an assistant in its own cloud can't get through the published route. */
export function assistantBlockerNotice(blocker: "tailscale" | "access", { t }: Words): { title: string; body: string } {
  return blocker === "tailscale"
    ? { title: t("connect.assistantBlockedTailscaleTitle"), body: t("connect.assistantBlockedTailscale") }
    : { title: t("connect.assistantBlockedAccessTitle"), body: t("connect.assistantBlockedAccess") };
}

/** Each choice as Remote access names it, Cloudflare's two setups included. */
export const CHOICE_LABEL: Record<Exclude<RemoteChoice, "off">, PlainKey> = {
  quick: "connect.wayQuick",
  myDomain: "connect.wayMyDomain",
  tailscale: "connect.wayTailscale",
  cloudflareAutomatic: "connect.wayCloudflareAutomatic",
  cloudflareAdvanced: "connect.wayCloudflareAdvanced",
};

/**
 * What saving an address under a choice that runs `transport` may do with a route already saved
 * at that address: reuse one of the same transport, or refuse one any other choice publishes,
 * since taking it over would move it out of that choice and change its transport for paired phones.
 */
export function routeForAddress(
  routes: readonly ConnectionRoute[],
  url: string,
  transport: ConnectionTransport,
): { reuse: ConnectionRoute } | { conflict: ConnectionRoute } | null {
  let origin: string;
  try {
    origin = new URL(url.trim()).origin;
  } catch {
    return null;
  }
  const existing = routes.find((route) => route.url === origin);
  if (!existing) return null;
  return existing.kind === "own" && existing.transport === transport ? { reuse: existing } : { conflict: existing };
}

/** Why an address can't be saved under another choice than the one its route already belongs to. */
export function addressConflict(route: Pick<ConnectionRoute, "kind" | "transport">, { t }: Words): string {
  return t("connect.addressConflict", { choice: t(CHOICE_LABEL[routeChoice(route)]) });
}

/** The saved route a choice would publish again, if it has one. */
export function savedRoute(choice: RemoteChoice, routes: readonly ConnectionRoute[]): ConnectionRoute | undefined {
  if (choice === "cloudflareAutomatic") return routes.find((route) => route.kind === "domain");
  return savedRoutes(choice, routes)[0];
}

/** Every route the household saved for a choice it runs itself, in the order phones try them. */
export function savedRoutes(choice: RemoteChoice, routes: readonly ConnectionRoute[]): ConnectionRoute[] {
  const transport = OWN_TRANSPORT[choice];
  return transport ? sortRoutes(routes.filter((route) => route.kind === "own" && route.transport === transport)) : [];
}

/** What removing a saved route asks first: the published one turns remote access off. */
export function removeRouteConfirm(route: Pick<ConnectionRoute, "url">, { published, pairedCount }: { published: boolean; pairedCount: number }, { t }: Words) {
  const now = published ? t("connect.removeRoutePublished") : t("connect.removeRouteUnused");
  const paired = published ? t("connect.removeRoutePublishedPaired", { count: pairedCount }) : t("connect.removeRouteUnusedPaired", { count: pairedCount });
  return { title: t("connect.removeRouteTitle", { address: route.url }), message: pairedCount ? `${now} ${paired}` : now, confirmLabel: t("connect.remove") };
}

/** Routes in the order phones try them — the same tie-break the server's manifest uses. */
export function sortRoutes<T extends Pick<ConnectionRoute, "priority">>(routes: readonly T[]): T[] {
  return routes.map((route, index) => ({ route, index })).sort((a, b) => a.route.priority - b.route.priority || a.index - b.index).map((item) => item.route);
}

export function countdown(msRemaining: number): string {
  const seconds = Math.max(0, Math.ceil(msRemaining / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A pin is long; show enough of each end to compare by eye. */
export function shortPin(pin: string): string {
  return pin.length > 12 ? `${pin.slice(0, 6)}…${pin.slice(-6)}` : pin;
}

/** How a paired phone trusts a route: its pinned certificate or the system's check, and Access in front. */
export function routeTrust(route: Pick<ConnectionRoute, "trustMode" | "spkiSha256" | "edgeAuth">, { t }: Words): string {
  const trust =
    route.trustMode === "pinned" && route.spkiSha256 ? t("connect.trustPinned", { pin: shortPin(route.spkiSha256) }) : t("connect.trustSystem");
  return route.edgeAuth === "serviceToken" ? `${trust} · ${t("connect.trustAccess")}` : trust;
}

/** What remote access is doing, as Pair Device names it. */
const REMOTE_STATUS: Record<RemoteAccess["status"], { label: PlainKey; ink: string }> = {
  off: { label: "connect.off", ink: "var(--ff-muted)" },
  "signing-in": { label: "connect.remoteSigningIn", ink: "var(--ff-muted)" },
  starting: { label: "connect.remoteStarting", ink: "var(--ff-muted)" },
  running: { label: "connect.on", ink: "var(--ff-on-ink)" },
  error: { label: "connect.remoteError", ink: "var(--ff-danger)" },
  unavailable: { label: "connect.remoteUnavailable", ink: "var(--ff-danger)" },
};

/** "Reached 5m ago", chosen from the time itself. */
function reachedLabel(at: string, now: Date, { t }: Words): string {
  const { unit, count } = ageOf(at, now);
  if (unit === "now") return t("connect.reachedNow");
  if (unit === "minutes") return t("connect.reachedMinutes", { count });
  return unit === "hours" ? t("connect.reachedHours", { count }) : t("connect.reachedDays", { count });
}

/**
 * How Pair Device names a published route the household runs, from the evidence it has: never
 * "On" on its say-so alone. A request through the route is the best evidence there is, and
 * FamilyFi's own check from home is next. A failed check is only "Not reached" while nothing has
 * come in since; a check from inside the home can fail while the route works from outside.
 */
export function ownRouteStatus(reachability: RemoteAccess["reachability"], now = new Date(), words: Words): { label: string; ink: string; detail: string | null } {
  const { reachedAt = null, checkedAt = null, result = null, message = null } = reachability ?? {};
  const failed = result === "failed" && checkedAt !== null;
  const reached = [reachedAt, result === "reached" ? checkedAt : null].filter((at): at is string => at !== null).sort().at(-1) ?? null;
  const { t } = words;
  if (failed && (!reachedAt || reachedAt < checkedAt)) {
    const withWhy = (text: string) => (message ? `${text} ${message}` : text);
    return reachedAt
      ? { label: reachedLabel(reachedAt, now, words), ink: "var(--ff-on-ink)", detail: withWhy(t("connect.reachedCheckFailed")) }
      : { label: t("connect.notReached"), ink: "var(--ff-danger)", detail: withWhy(t("connect.notReachedDetail")) };
  }
  if (reached) return { label: reachedLabel(reached, now, words), ink: "var(--ff-on-ink)", detail: null };
  return { label: t("connect.published"), ink: "var(--ff-muted)", detail: t("connect.publishedDetail") };
}

/** What Pair Device says remote access is doing: the tunnel's status, or the evidence for a route the household runs. */
export function remoteStatus(tunnel: Pick<RemoteAccess, "status" | "reachability"> | null, now = new Date(), words: Words): { label: string; ink: string; detail: string | null } {
  if (tunnel?.reachability) return ownRouteStatus(tunnel.reachability, now, words);
  const { label, ink } = REMOTE_STATUS[tunnel?.status ?? "off"];
  return { label: words.t(label), ink, detail: null };
}

/**
 * How AI assistants reach FamilyFi from the internet, set on Pair Agent apart from the devices'
 * Remote access: not at all, at the devices' published route, at an address the household
 * publishes itself, or at one behind Cloudflare Access with Managed OAuth. A Quick tunnel's address
 * changes whenever FamilyFi restarts, and assistants connect from their maker's cloud, never a
 * tailnet, so neither is a choice of its own.
 */
export type AssistantMode = "off" | "devices" | "myDomain" | "cloudflare";

/** `GET /api/v1/connection/assistant`: the choice, its address and Access settings, and the last call an assistant made through it. */
export type AssistantAccess = { mode: AssistantMode; url: string | null; teamDomain: string | null; aud: string | null; reachedAt: string | null };

/** Pair Agent's choices, as its card names them. */
export function assistantChoices({ t }: Words): readonly { value: AssistantMode; label: string }[] {
  return [
    { value: "off", label: t("connect.off") },
    { value: "devices", label: t("connect.assistantSameAsDevices") },
    { value: "myDomain", label: t("connect.wayMyDomain") },
    { value: "cloudflare", label: t("connect.cloudflareAccess") },
  ];
}

/** Pair Agent's Remote access for AI assistants. */
export function assistantCopy({ t }: Words) {
  return {
    title: t("connect.assistantTitle"),
    sub: t("connect.assistantSub"),
    off: t("connect.assistantOff"),
    devices: t("connect.assistantDevices"),
    devicesOff: t("connect.assistantDevicesOff"),
    /** The port is marked, and shown in mono. */
    myDomain: t("connect.assistantMyDomain"),
    cloudflare: t("connect.assistantCloudflare"),
    address: t("connect.assistantAddress"),
    mcp: t("connect.mcpAddress"),
    mcpHint: t("connect.mcpHint"),
    notReached: t("connect.assistantNotReached"),
    blockedTailscale: t("connect.assistantUseOtherTailscale"),
    blockedAccess: t("connect.assistantUseOtherAccess"),
    quickTitle: t("connect.assistantQuickTitle"),
    quick: t("connect.assistantQuick"),
    sheetOff: t("connect.assistantSheetOff"),
    sheetNoRemote: t("connect.assistantSheetNoRemote"),
  } as const;
}

/** The MCP address assistants add for a choice, or null when there is none to give. */
export function assistantMcpUrl(access: Pick<AssistantAccess, "mode" | "url">, devicesUrl: string | null): string | null {
  const base = access.mode === "devices" ? devicesUrl : access.mode === "off" ? null : access.url;
  return base ? `${base.replace(/\/+$/, "")}/api/v1/mcp` : null;
}

/** What the card says assistants are doing: never on its own say-so, only from a call that came in. */
export function assistantStatus(access: Pick<AssistantAccess, "mode" | "reachedAt">, now = new Date(), words: Words): { label: string; ink: string } {
  if (access.mode === "off") return { label: words.t("connect.off"), ink: "var(--ff-muted)" };
  if (!access.reachedAt) return { label: words.t("connect.assistantNotReached"), ink: "var(--ff-muted)" };
  return { label: reachedLabel(access.reachedAt, now, words), ink: "var(--ff-on-ink)" };
}
