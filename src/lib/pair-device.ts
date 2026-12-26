import { compareNames, dayText } from "@/i18n/format";
import { ENGLISH, type Words } from "@/i18n/words";
import { actsLikeAgent, CLIENT_SCOPE_VALUES, signsInForGroup } from "./client-type";
import { ME_QUIET_AFTER_MS } from "./me-protection";
import { ALERTS_CARD_COPY } from "./alert-copy";
import { scopeLabel } from "./agent-prompt";
import type { ApiRequest } from "./api-client";
import { relativeSweep } from "./sync-copy";
import { transportLabel } from "./connection-routes";
import type { Account, ConnectionRoute, Group, PairedPhone, PairingState, RemoteAccess } from "./types";

/**
 * Pair Device, as every client shows it: which paired devices (phones, Watches and agents) are
 * listed, the published route a phone pairs through, each device's lines, and what the pairing
 * sheet says at each step. Only administrators have paired phones.
 */

/** Most recently seen first (the API's order); a test harness can leave hundreds behind. */
export const PHONES_SHOWN = 8;

export const PAIR_COPY = {
  title: "Pair Device",
  sub: "Pair the FamilyFi app on a phone, tablet or Mac and choose how it reaches home",
  pairPhone: "Pair a device",
  /** FamilyFi Me, the app on a person's phone that shows them their rules. */
  pairMe: "Pair FamilyFi Me",
  connectAgent: "Connect an agent",
  connectHomeAssistant: "Connect Home Assistant",
  moreWays: "More ways to connect",
  adminOnly: "Only a household admin can pair devices or change remote access.",
  loadFailed: "Could not load remote access.",
  actionFailed: "That didn't work.",
  paired: "Paired devices",
  pairedSub: "Apps, Watches, agents, Home Assistant and what they set up; revoke any one of them",
  /** The web's Pair Device, where agents are on Pair Agent. */
  pairedSubNoAgents: "Apps, Watches, Home Assistant and what they set up; revoke any one of them",
  noPhones: "No paired devices yet. Pair a device or connect an agent to add one.",
  noPhonesNoAgents: "No paired devices yet. Pair a device to add one. Agents are on Pair Agent.",
  /** Nothing here but FamilyFi Me phones, which Pair FamilyFi Me lists. */
  noPhonesMeElsewhere: "No devices paired here yet. FamilyFi Me phones are on Pair FamilyFi Me.",
  remoteFirst: "Save an In-home access address in Settings › Household, or turn on remote access, then pair a device. Agents connect over the home network.",
  remoteFirstPhones: "Save an In-home access address in Settings › Household, or turn on remote access, then pair a device.",
  /** The app's: it changes neither, so it sends the household to the web, as `remoteOnWeb` does. */
  remoteFirstOnWeb:
    "In FamilyFi on the web, save an In-home access address in Settings › Household, or turn on remote access under Pair Device. Then pair a device. Agents connect over the home network.",
  remoteFirstPhonesOnWeb: "In FamilyFi on the web, save an In-home access address in Settings › Household, or turn on remote access under Pair Device. Then pair a device.",
  /** Remote access is Off, so phones pair, and reach home, over home Wi-Fi only. */
  pairAtHome: "Remote access is Off, so devices pair and connect on home Wi-Fi only.",
  expired: "Expired. Re-pair it to sign it in again.",
  /** Watches and agents are not re-paired from the list. */
  expiredPairAgain: "Expired. Revoke it and pair again.",
  /** An app's Siri and shortcuts: the app sets them up again by itself. */
  expiredControls: "Expired. Open FamilyFi on that device to set it up again.",
  showRecent: "Show recent only",
  removeAllRevoked: "Remove all revoked",
  revoke: "Revoke",
  repair: "Re-pair",
  remove: "Remove",
  remote: "Remote access",
  remoteSub: "Choose how the FamilyFi app reaches home. Every device uses this one address.",
  /** Remote access on the web, where it is chosen: which choice most households start with. */
  remoteChoose: "Choose how the FamilyFi app reaches home when you’re out. Start with Quick tunnel, or Cloudflare if you have a domain there.",
  remoteOff: "No route is published, so devices can’t reach home or pair.",
  /** Where a client that cannot change remote access sends the household instead. */
  remoteOnWeb: "Change remote access under Pair Device in FamilyFi on the web.",
  getApp: "Get the FamilyFi app",
  getAppSub: "Install it on each device before you pair it.",
  getHomeAssistant: "Get FamilyFi for Home Assistant",
  getHomeAssistantSub: "Add the FamilyFi integration to Home Assistant before you connect it.",
  cancel: "Cancel",
  /** Where a FamilyFi Me pairing goes to turn remote access on first. */
  openPairDevice: "Open Pair Device",
} as const;

/** FamilyFi's App Store listing, and its TestFlight beta, where pre-releases go first. */
export const APP_STORE_URL = "https://apps.apple.com/app/id6819889209";
export const TESTFLIGHT_URL = "https://testflight.apple.com/join/5nuDQjJq";

/**
 * Which app links a page shows: a pre-release's (TestFlight) or a full release's (the App Store listing).
 * Only the pairing pages of a server someone installed from a pre-release show `pre-release`.
 */
export type StoreRelease = "pre-release" | "full";

/**
 * Whether a FamilyFi version is a pre-release. Since 2.0 an odd minor (2.1, 2.3) always is, and an even
 * minor (2.2, 2.4) never is (`scripts/ci/release-line.mjs`, docs/operations.md#releases). Lines before
 * 2.0 kept no such rule, and a version that can't be read counts as a full release. An app's marketing
 * version is its tag's X.Y (`2.4`; X.Y.Z in a few builds), and the server's is X.Y.Z.
 */
export function isPreReleaseVersion(version: string | null | undefined): boolean {
  const match = /^v?(\d+)\.(\d+)(?:\.|$)/.exec(version ?? "");
  if (!match) return false;
  return Number(match[1]) >= 2 && Number(match[2]) % 2 === 1;
}

/** The links for a version: a pre-release's, or a full release's. */
export function storeReleaseFor(version: string | null | undefined): StoreRelease {
  return isPreReleaseVersion(version) ? "pre-release" : "full";
}

/**
 * Where to get the FamilyFi app, shown as each store's own badge. A pre-release opens TestFlight from its
 * App Store badge, where the app's pre-releases are; a full release opens the App Store listing. Google
 * Play's badge opens brief steps for joining its closed beta (`PLAY_BETA`); a store with no link yet shows
 * its badge unlinked, marked as coming soon.
 */
export function appStoresFor(release: StoreRelease) {
  return [
    { id: "apple", label: "Download on the App Store", badge: "/stores/app-store.svg", badgeWidth: 120, url: release === "pre-release" ? TESTFLIGHT_URL : APP_STORE_URL },
    { id: "google", label: "Get it on Google Play", badge: "/stores/google-play.svg", badgeWidth: 135, url: "https://getfamilyfi.com/android/", steps: true },
  ] as const satisfies readonly AppStore[];
}

/**
 * `badgeWidth` is the badge drawn 40 points tall, the height both are shown at. A store with
 * `steps` opens `PLAY_BETA`'s steps instead of its link, which is their full version.
 */
export type AppStore = { id: string; label: string; badge: string; badgeWidth: number; url: string | null; steps?: boolean };

/** Google Play's closed beta: a tester signs in to their phone's Google account, joins the group, opts in, then installs. */
export const PLAY_BETA = {
  title: "Join the Android beta",
  sub: "FamilyFi is in a closed beta on Google Play.",
  steps: [
    { text: "Sign in to the Google account you use on your Android phone", url: "https://accounts.google.com" },
    { text: "Join the beta group", url: "https://groups.google.com/g/familyfi-beta" },
    { text: "Become a tester", url: "https://play.google.com/apps/testing/com.getfamilyfi" },
    { text: "Install FamilyFi from Google Play", url: "https://play.google.com/store/apps/details?id=com.getfamilyfi" },
  ],
  more: "Full instructions",
  done: "Done",
} as const;

export const APP_STORE_SOON = "Coming soon";

/** FamilyFi Me's App Store listing. */
export const ME_APP_STORE_URL = "https://apps.apple.com/app/id6836159703";

/**
 * FamilyFi Me's TestFlight public link, where its pre-releases go, once it has one. Until then a
 * pre-release's badge opens the App Store listing too.
 */
export const ME_TESTFLIGHT_URL: string | null = null;

/** Where to get FamilyFi Me on an iPhone or iPad: TestFlight for a pre-release, when it has a link, else the App Store. */
export function meAppStoreUrl(release: StoreRelease): string {
  return release === "pre-release" ? (ME_TESTFLIGHT_URL ?? ME_APP_STORE_URL) : ME_APP_STORE_URL;
}

/** Where to get FamilyFi Me, as each store's badge: the App Store, and Google Play once it has a release. */
export function meAppStoresFor(release: StoreRelease) {
  return [
    { id: "apple", label: "Download FamilyFi Me on the App Store", badge: "/stores/app-store.svg", badgeWidth: 120, url: meAppStoreUrl(release) },
    { id: "google", label: "Get FamilyFi Me on Google Play", badge: "/stores/google-play.svg", badgeWidth: 135, url: null },
  ] as const satisfies readonly AppStore[];
}

export function showAllLabel(count: number): string {
  return `Show all ${count} devices`;
}

export function revokedToggleLabel(open: boolean, count: number): string {
  return `${open ? "Hide" : "Show"} revoked (${count})`;
}

/** Devices still able to sign in, and those revoked, each in the API's order. */
export function splitPhones(phones: readonly PairedPhone[]) {
  return { active: phones.filter((phone) => !phone.revokedAt), revoked: phones.filter((phone) => phone.revokedAt) };
}

/**
 * Whether a device's row offers Re-pair: any phone, active or revoked, while a route is published,
 * except the phone showing the list, which would sign itself out mid-flow.
 */
export function canRepair(phone: Pick<PairedPhone, "id" | "clientType">, { canPair, selfId }: { canPair: boolean; selfId?: string | null }): boolean {
  return canPair && isApp(phone) && phone.id !== selfId;
}

/** Whether a paired device is the app itself, on a phone, tablet or Mac. */
export function isApp(device: Pick<PairedPhone, "clientType">): boolean {
  return device.clientType === "app";
}

/** Whether a paired device is an app's Siri, Shortcuts and system controls. */
export function isAppControls(device: Pick<PairedPhone, "clientType">): boolean {
  return device.clientType === "app-controls";
}

/** The one route remote access publishes, once it is live: the address phones pair over. */
export function publishedRoute(tunnel: Pick<RemoteAccess, "endpointId"> | null, routes: readonly ConnectionRoute[] | null): ConnectionRoute | null {
  return routes?.find((route) => route.id === tunnel?.endpointId && route.enabled) ?? null;
}

/** Revoking a phone also revokes the Watches, phones and agents it paired. */
/** "Emma's" when the device knows whose it is, else "their". */
function whose(phone: Partial<Pick<PairedPhone, "person">>): string {
  return phone.person ? `${phone.person.name}'s` : "their";
}

export function revokeConfirm(phone: Pick<PairedPhone, "displayName"> & Partial<Pick<PairedPhone, "clientType" | "person">>) {
  const kind = phone.clientType ? { clientType: phone.clientType } : null;
  // Nothing pairs an app's Siri and shortcuts again: the app sets them up itself when it next opens.
  if (kind && isAppControls(kind)) {
    return { title: `Revoke ${phone.displayName}?`, message: "They stop working now, until you next open FamilyFi on that device. The app itself stays paired.", confirmLabel: PAIR_COPY.revoke };
  }
  if (phone.clientType === "me-tv") {
    return {
      title: `Revoke ${phone.displayName}?`,
      message: `FamilyFi Me on the TV signs out now and can't ask to unblock ${phone.person?.name ?? "it"} until it is paired again.`,
      confirmLabel: PAIR_COPY.revoke,
    };
  }
  if (phone.clientType === "me") {
    return {
      title: `Revoke ${phone.displayName}?`,
      message: `FamilyFi Me on it signs out now and can't show ${whose(phone)} rules or ask for more time until it is paired again. Its Watch, if it has one, signs out too.`,
      confirmLabel: PAIR_COPY.revoke,
    };
  }
  // FamilyFi Me sets its Watch up again itself, from the phone.
  if (phone.clientType === "me-watch") {
    return { title: `Revoke ${phone.displayName}?`, message: `FamilyFi Me on it signs out now and can't show ${whose(phone)} rules or ask for more time until FamilyFi Me is next opened on ${whose(phone)} phone. The phone stays paired.`, confirmLabel: PAIR_COPY.revoke };
  }
  const paired = kind && isApp(kind) ? " Its shortcuts and system controls, and any Watch, phone or agent it paired, stop working too." : "";
  return { title: `Revoke ${phone.displayName}?`, message: `It is signed out now and must be paired again.${paired}`, confirmLabel: PAIR_COPY.revoke };
}

export function removeConfirm(phone: Pick<PairedPhone, "displayName"> & Partial<Pick<PairedPhone, "clientType">>) {
  // An app sets its own Siri and shortcuts up again, so there is no setup to warn about.
  const controls = phone.clientType !== undefined && isAppControls({ clientType: phone.clientType });
  return { title: `Remove ${phone.displayName} from the list?`, message: controls ? "This can't be undone." : "This can't be undone; setup would be needed again.", confirmLabel: PAIR_COPY.remove };
}

export function removeAllConfirm(count: number) {
  return { title: `Remove all ${count} revoked devices from the list?`, message: "This can't be undone.", confirmLabel: PAIR_COPY.removeAllRevoked };
}

/** The flows Pair Device opens from a link: pair a device, connect an agent, or connect Home Assistant. */
export const PAIR_CONNECT_FLOWS = ["device", "agent", "home-assistant"] as const;
export type PairConnectFlow = (typeof PAIR_CONNECT_FLOWS)[number];

/** The flow a `?connect=` value names, or null for none or one this page does not know. */
export function pairConnect(value: string | string[] | undefined | null): PairConnectFlow | null {
  const one = Array.isArray(value) ? value[0] : value;
  return (PAIR_CONNECT_FLOWS as readonly string[]).includes(one ?? "") ? (one as PairConnectFlow) : null;
}

/** Pair Agent's address. */
export const PAIR_AGENT_PATH = "/pair-agent";

/**
 * A link straight into one of the pairing flows, for docs, the API page and Home Assistant to hand
 * out: Connect an agent opens on Pair Agent, the others on Pair Device, which sends an older
 * `/pair?connect=agent` link on to Pair Agent.
 */
export function pairConnectLink(flow: PairConnectFlow): string {
  return flow === "agent" ? `${PAIR_AGENT_PATH}?connect=agent` : `/pair?connect=${flow}`;
}

/** Where a device came from when it paired through no listed route: the phone that set it up, the home network, or a removed route. */
function origin(device: Pick<PairedPhone, "clientType">, parentName: string | null): string {
  if (device.clientType === "app-watch") return `Paired automatically from ${parentName ?? "an iPhone"}`;
  if (device.clientType === "me-watch") return `Paired automatically from ${parentName ?? "a FamilyFi Me phone"}`;
  if (isAppControls(device)) return `Set up automatically by ${parentName ?? "the FamilyFi app"}`;
  if (actsLikeAgent(device.clientType)) return "On the home network";
  return "via a route that was removed";
}

import type { TagTone } from "./tag-tone";

export type { TagTone };

/** Each access in its colour, as the operator chose: full green, rules only blue, read only red. */
const SCOPE_TONES: Record<string, TagTone> = { "app:full": "green", "agent:full": "green", "app:rulesOnly": "blue", "agent:rulesOnly": "blue", "agent:readOnly": "red", "me:askOnly": "neutral", "home-assistant:full": "green" };

/** What a child's phone's tags say: its Screen Time permission, and that it has gone quiet. */
export const CHILD_PHONE_TAGS = {
  on: "Screen Time on",
  off: "Screen Time off",
  quiet: "Not checking in",
} as const;

/**
 * A child's phone (FamilyFi Me): whether Screen Time is on, once an iPhone or iPad has said (Android
 * never does), and that it hasn't been heard from for `ME_QUIET_AFTER_MS`, as parents are alerted.
 */
function childPhoneTags(phone: PairedPhone, now: Date): { label: string; name: string; tone: TagTone }[] {
  const tags: { label: string; name: string; tone: TagTone }[] = [];
  if (phone.protection === "on") tags.push({ label: CHILD_PHONE_TAGS.on, name: CHILD_PHONE_TAGS.on, tone: "green" });
  else if (phone.protection === "notAllowed" || phone.protection === "removed") tags.push({ label: CHILD_PHONE_TAGS.off, name: CHILD_PHONE_TAGS.off, tone: "red" });
  if (phone.lastSeenAt && now.getTime() - Date.parse(phone.lastSeenAt) > ME_QUIET_AFTER_MS) {
    tags.push({ label: CHILD_PHONE_TAGS.quiet, name: CHILD_PHONE_TAGS.quiet, tone: "yellow" });
  }
  return tags;
}

/**
 * A paired device's tags and lines, the same for phones, Watches and agents. Tags beside its name say
 * what it may do, whose account it acts as and, for an app, whether it takes alerts; the lines say
 * when it was last seen, how it reaches home, and when it paired and its sign-in ends.
 */
export function phoneLines(phone: PairedPhone, now = new Date(), parentName: string | null = null, words: Words = ENGLISH) {
  const seen = phone.lastSeenAt ? relativeSweep(phone.lastSeenAt, now) : "never";
  const ends = phone.sessions.map((session) => session.expiresAt).sort()[0];
  const tags: { label: string; name: string; tone: TagTone }[] = [
    { label: scopeLabel(phone.scope), name: scopeLabel(phone.scope), tone: SCOPE_TONES[phone.scope] ?? "neutral" },
  ];
  if (phone.actsAs) tags.push({ label: phone.actsAs.displayName, name: `Acts as ${phone.actsAs.displayName}`, tone: "neutral" });
  // A child's phone signs in for its family group, never as an account.
  if (phone.person) tags.push({ label: `For ${phone.person.name}`, name: `For ${phone.person.name}`, tone: "neutral" });
  if (phone.clientType === "me" && !phone.revokedAt) tags.push(...childPhoneTags(phone, now));
  if (phone.alerts !== undefined && !phone.revokedAt) {
    const alerts = phone.alerts ? ALERTS_CARD_COPY.accessOn : ALERTS_CARD_COPY.accessOff;
    tags.push({ label: alerts, name: alerts, tone: phone.alerts ? "green" : "yellow" });
  }
  return {
    tags,
    access: phone.revokedAt ? `Revoked ${dayText(phone.revokedAt, words)}` : `Last seen ${seen === "now" || seen === "never" ? seen : `${seen} ago`}`,
    via: phone.pairedVia ? { url: phone.pairedVia.url, transport: transportLabel(phone.pairedVia.transport) } : null,
    origin: origin(phone, parentName),
    // A phone or agent another phone paired goes when that phone is revoked; a Watch or an app's Siri and shortcuts says so in its origin.
    dates: `Paired ${dayText(phone.enrolledAt, words)}${parentName && phone.clientType !== "app-watch" && phone.clientType !== "me-watch" && !isAppControls(phone) ? ` from ${parentName}` : ""}${ends ? ` · expires ${dayText(ends, words)}` : ""}`,
    expired: !phone.revokedAt && phone.sessions.length === 0,
  };
}

/**
 * Remote access's note on a Quick tunnel: its address changes with every restart, and how devices
 * find the new one, through FamilyFi's lookup service (Finding home) or on home Wi-Fi.
 */
export function quickTunnelNote({ routeLookup, home }: { routeLookup: boolean | undefined; home: boolean }): string {
  const changes = "A free Cloudflare quick tunnel: no account needed. Its address changes whenever FamilyFi restarts, automatic updates included.";
  const finding =
    routeLookup === false
      ? home
        ? "Turn on Finding home in Settings › Household so devices find the new one. Until then they pick it up on home Wi-Fi."
        : "Turn on Finding home in Settings › Household so devices find the new one. Until then they must be paired again after a restart."
      : `Devices find the new one through FamilyFi's lookup service${home ? " or on home Wi-Fi" : ""}.`;
  return `${changes} ${finding} Cloudflare doesn’t promise quick tunnels stay up. For an address that never changes, use Cloudflare on your own domain.`;
}

/**
 * What the pairing sheet says before a code exists, while one is showing, and once a phone used it.
 * `child`: the sheet pairs FamilyFi Me on a child's phone, for a family group rather than as an adult.
 */
export function pairingSheetCopy({
  replacing,
  claimed,
  claimedName,
  child = false,
  home = false,
}: { replacing?: Pick<PairedPhone, "displayName"> | null; claimed?: boolean; claimedName?: string | null; child?: boolean; home?: boolean } = {}) {
  return {
    name: child
      ? {
          title: PAIR_COPY.pairMe,
          sub: "Makes a single-use code that pairs FamilyFi Me on a person's phone. It shows them their own rules and lets them ask you for more time. It expires in five minutes.",
        }
      : {
          title: replacing ? `Re-pair ${replacing.displayName}` : PAIR_COPY.pairPhone,
          sub: replacing
            ? "Makes a new single-use code for this device. Its old pairing keeps working until the code is used, then is signed out and removed, and its Watch moves to the new pairing."
            : "Makes a single-use code that pairs one device and signs it in as the adult you choose. It expires in five minutes.",
        },
    code: claimed
      ? child
        ? {
            title: "Phone paired",
            // The phone's own app limits (Screen Time, Family Link) can lock FamilyFi Me, the app they ask from.
            sub: `${claimedName ?? "The phone"} is paired. If it has downtime or app limits, add FamilyFi Me to its always allowed apps so they can still ask you for more time.`,
          }
        : { title: "Device paired", sub: `${claimedName ?? "The device"} is paired and signed in${replacing ? "; its old entry is gone" : ""}.` }
      : child
        ? {
            title: "Scan with FamilyFi Me",
            sub: "Open FamilyFi Me on their phone and scan the QR, or copy the pairing code and paste it in the app.",
          }
        : {
            title: "Scan with the FamilyFi app",
            sub: "Open FamilyFi on the device and scan the QR, or copy the pairing code and paste it in the app. Then confirm the household it shows.",
          },
    route: "Route",
    routeNote: home
      ? `${child ? "The phone" : "The device"} must be on home Wi-Fi while it pairs. Turn on Remote access so it reaches home from anywhere.`
      : child
        ? "The phone must reach this address while it pairs. Change it under Remote access."
        : "The device must reach this address while it pairs. Change it under Remote access.",
    phone: child ? "Phone name" : "Device name",
    signsInAs: "Signs in as",
    /** FamilyFi Me: the person it is for. */
    forGroup: "For",
    defaultName: "Device",
    cancel: "Cancel",
    show: "Show pairing code",
    newCode: "New code",
    done: "Done",
    codeLabel: "Pairing code",
    qrLabel: "Pairing QR code",
    expired: "Expired",
    expiredLine: "This code expired. Make a new one.",
    claimedLine: `Paired ${claimedName ?? ""} ✓`,
    issueFailed: "Could not create a pairing code.",
    accountsFailed: "Could not load the administrators a device can sign in as.",
    noAccounts: "A device signs in as an adult with administrator access, never as the built-in admin. Give an adult admin access under Settings › Household, then pair this device.",
    noAccountsLink: "Open Settings",
    noGroups: "FamilyFi Me is for a person in your family. Add them under Family, then pair their phone.",
    copy: "Copy",
    copied: "Copied",
  };
}

export function expiresLine(countdownText: string): string {
  return `Expires in ${countdownText}`;
}

/** Whether a pairing code can no longer be used: past its expiry, or the server says so. */
export function pairingExpired(issued: { expiresAt: string } | null, state: Pick<PairingState, "status"> | null, now: number): boolean {
  return issued ? new Date(issued.expiresAt).getTime() <= now || state?.status === "expired" : false;
}

/**
 * The adults a phone may sign in as: personal administrators, since only administrators have paired
 * phones and none acts as the recovery account.
 */
export function pairingAccounts(accounts: readonly Account[]): Account[] {
  return accounts.filter((account) => account.isAdmin && account.kind !== "recovery");
}

/** The adult a new phone signs in as by default: the one signed in here, else the first who may. */
export function defaultPairingAccount(accounts: readonly Account[], username: string | null | undefined): string {
  const allowed = pairingAccounts(accounts);
  return allowed.find((account) => account.username === username)?.id ?? allowed[0]?.id ?? "";
}

type Send = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;

/** Sign a paired device out now; it must pair again. Revoking a phone revokes everything paired from it too. */
export function revokePhone(send: Send, phone: Pick<PairedPhone, "id">) {
  return send(`/api/v1/paired/devices/${encodeURIComponent(phone.id)}`, { method: "DELETE" });
}

/** Take a revoked device off the list for good. */
export function removePhone(send: Send, phone: Pick<PairedPhone, "id">) {
  return send(`/api/v1/paired/devices/${encodeURIComponent(phone.id)}?remove=true`, { method: "DELETE" });
}

/** Take every revoked device off the list. */
export function removeRevokedPhones(send: Send) {
  return send("/api/v1/paired/devices?status=revoked", { method: "DELETE" });
}

/** What an administrator's invite for a phone carries. */
export type PhoneInvite = { endpointId: string; displayName: string; accountId?: string; replacesDeviceId?: string };

/** Invites the app on a phone, tablet or Mac. */
export async function invitePhone<T>(request: ApiRequest, invite: PhoneInvite): Promise<T> {
  return request<T>("/api/v1/paired/invites", { method: "POST", body: { clientType: "app", ...invite } });
}

/** The family members a child's phone may be paired for: children, then teens, then adults. */
export function pairingChildGroups(groups: readonly Group[]): Group[] {
  const order = (group: Group) => (group.familyRole === "child" ? 0 : group.familyRole === "teen" ? 1 : 2);
  // Children and teens first, so the first one is who a phone is most likely for; the sort keeps the household's order within each.
  return groups.filter((group) => group.kind === "family").sort((a, b) => order(a) - order(b));
}

/** A child's phone's name until someone changes it: "Emma's phone". */
export function childPhoneName(group: Pick<Group, "name"> | undefined): string {
  return group ? `${group.name}'s phone` : "Phone";
}

/** What an administrator's invite for FamilyFi Me on a child's phone carries: the person it is for (their family group's id), never an account. */
export type ChildPhoneInvite = { endpointId: string; displayName: string; personId: string };

/** Invites FamilyFi Me on a child's phone, for its family group. */
export async function inviteChildPhone<T>(request: ApiRequest, invite: ChildPhoneInvite): Promise<T> {
  return request<T>("/api/v1/paired/invites", { method: "POST", body: { clientType: "me", ...invite } });
}

/** A family member's FamilyFi Me phones that are still paired, most recently seen first. */
export function childPhonesOf(phones: readonly PairedPhone[], groupId: string): PairedPhone[] {
  return phones.filter((phone) => phone.clientType === "me" && !phone.revokedAt && phone.person?.id === groupId);
}

/**
 * The notice under Pair Device's and Pair FamilyFi Me's header while no phone can reach FamilyFi: no
 * saved In-home access address and no published remote access route (`canPair` is false).
 */
export const NO_ROUTE_COPY = {
  title: "Devices can’t reach FamilyFi yet",
  device: "Save FamilyFi’s address on your home network under In-home access, or turn on remote access below. Then you can pair a device.",
  me: "Save FamilyFi’s address on your home network under In-home access, or turn on remote access on Pair Device. Then you can pair FamilyFi Me.",
  openHomeAccess: "Open In-home access",
} as const;

/** The FamilyFi Me block on a family member's page. */
export const CHILD_PHONES_COPY = {
  title: "FamilyFi Me",
  pair: PAIR_COPY.pairMe,
  empty: (name: string) => `Pair FamilyFi Me on ${name}'s phone so they can see their rules and ask you for more time.`,
  remoteFirst: "Save an In-home access address in Settings › Household, or turn on remote access under Pair Device, then pair FamilyFi Me.",
  /** The app's, which changes neither. */
  remoteFirstOnWeb: "In FamilyFi on the web, save an In-home access address in Settings › Household, or turn on remote access under Pair Device. Then pair FamilyFi Me.",
  loading: "Loading…",
  loadFailed: "Couldn't load FamilyFi Me phones.",
  tryAgain: "Try again",
  revoke: PAIR_COPY.revoke,
} as const;

/**
 * Pair Device's list: every paired device except FamilyFi Me phones and Watches still paired, which
 * Pair FamilyFi Me lists. On the web, `agents: false` also leaves out AI agents, active or revoked,
 * which Pair Agent lists (`agentList`); the app has no Pair Agent, so it keeps them.
 */
export function pairDeviceList(phones: readonly PairedPhone[], { agents = true }: { agents?: boolean } = {}): PairedPhone[] {
  return phones.filter((phone) => (!signsInForGroup(phone.clientType) || phone.revokedAt) && (agents || phone.clientType !== "agent"));
}

/** Pair Agent's list: the AI agents, active and revoked. Home Assistant is a device, on Pair Device. */
export function agentList(phones: readonly PairedPhone[]): PairedPhone[] {
  return phones.filter((phone) => phone.clientType === "agent");
}

/**
 * Removes each of these revoked devices' records, one at a time: what a list's Remove all revoked
 * does when it shows only some of the household's devices, so a revoked device another page lists
 * is never removed unseen (`removeRevokedPhones` removes every one).
 */
export async function removeEachRevoked(send: Send, phones: readonly PairedPhone[]): Promise<void> {
  for (const phone of phones) if (phone.revokedAt) await removePhone(send, phone);
}

/** Pairing › Pair Agent: In-home access, how AI assistants reach FamilyFi from outside, and the agents connected. */
export const AGENT_PAGE_COPY = {
  title: "Pair Agent",
  sub: "Connect AI agents and assistants that act for you, within what you let them do",
  agents: "Paired agents",
  agentsSub: "AI agents and assistants you connected; revoke any one of them",
  empty: "No agents connected yet. Choose Connect an agent to add one.",
  showAll: (count: number) => `Show all ${count} agents`,
  removeAllConfirm: (count: number) => ({ title: `Remove all ${count} revoked agents from the list?`, message: "This can't be undone.", confirmLabel: PAIR_COPY.removeAllRevoked }),
} as const;

/** The two chip rows above a list of paired devices: whose they are, and what they may do. */
export const DEVICE_FILTER_COPY = {
  peopleLabel: "Show devices for",
  everyone: "Everyone",
  accessLabel: "Show devices with",
  anyAccess: "Any access",
  noMatch: "No paired devices match these filters.",
} as const;

/**
 * A device's person: the adult whose account it acts as, or the person FamilyFi Me signs in for.
 * `id` tells two people of the same name apart, as the Rules page's chips go by group id.
 */
export function devicePerson(phone: Pick<PairedPhone, "actsAs" | "person">): { id: string; name: string } | null {
  if (phone.actsAs) return { id: `account:${phone.actsAs.username}`, name: phone.actsAs.displayName };
  return phone.person ? { id: `person:${phone.person.id}`, name: phone.person.name } : null;
}

/** The person's `id` (`devicePerson`) and the access label picked; null in either is everyone, or any access. */
export type DeviceFilter = { person: string | null; access: string | null };

/** An access label's place: that of its first scope in `CLIENT_SCOPE_VALUES`, most access first; one from a newer server goes last. */
function accessRank(label: string): number {
  const index = CLIENT_SCOPE_VALUES.findIndex((scope) => scopeLabel(scope) === label);
  return index < 0 ? CLIENT_SCOPE_VALUES.length : index;
}

/**
 * The people and access levels the active devices in a list have: people by name, access from most
 * to least, so a chip keeps its place as devices check in. Revoked devices, folded away, add none.
 * A row with one value narrows nothing, so it comes back empty.
 */
export function deviceFilterChoices(phones: readonly PairedPhone[], words: Words = ENGLISH): { people: { id: string; name: string }[]; access: string[] } {
  const active = phones.filter((phone) => !phone.revokedAt);
  const byName = compareNames(words);
  const people = [...new Map(active.map(devicePerson).filter((person) => person !== null).map((person) => [person.id, person])).values()].sort((a, b) => byName(a.name, b.name));
  const access = [...new Set(active.map((phone) => scopeLabel(phone.scope)))].sort((a, b) => accessRank(a) - accessRank(b));
  return { people: people.length > 1 ? people : [], access: access.length > 1 ? access : [] };
}

/** Whether a device shows under the chips picked. */
export function matchesDeviceFilter(phone: PairedPhone, filter: DeviceFilter): boolean {
  return (filter.person === null || devicePerson(phone)?.id === filter.person) && (filter.access === null || scopeLabel(phone.scope) === filter.access);
}

/** System › Pair FamilyFi Me: getting FamilyFi Me, the phones paired with it, asking for more time, and the Things it shows. */
export const ME_PAGE_COPY = {
  title: PAIR_COPY.pairMe,
  sub: "FamilyFi Me shows a family member their own rules and lets them ask you for more time, and lets a TV ask to be unblocked",
  getApp: "Get FamilyFi Me",
  getAppSub: "Install it on their phone before you pair it.",
  phones: "Paired devices",
  phonesSub: "FamilyFi Me on each family member's phone and Watch, and on TVs; revoke any one of them",
  empty: "No FamilyFi Me phones or TVs paired yet. Choose Pair FamilyFi Me to pair a family member's phone, or Pair a TV to pair a TV.",
  shared: "Shared Things",
  sharedSub: "Things everyone with FamilyFi Me sees and can ask you for more time on",
  noThings: "No Things groups yet.",
} as const;

/** Pair FamilyFi Me's Pair a TV sheet, on the web and in the app (`src/lib/tv-code.ts`, `src/lib/tv-pairing.ts`). */
export const TV_PAIR_COPY = {
  title: "Pair a TV",
  menu: "Pair a TV",
  sub: "Open FamilyFi Me on the TV and enter the code it shows. The TV can ask to be unblocked, and can't change anything else.",
  code: "Code on the TV",
  group: "Group it asks for",
  groupHint: "Its asks show on this group's card, and your alerts name the TV.",
  noThings: "Make a Things group for the TV first, under Things.",
  name: "Name",
  defaultName: "TV",
  pair: "Pair TV",
  pairing: "Pairing…",
  cancel: "Cancel",
  done: "Done",
  /** After a code ran out: back to the form, with the group and name kept. */
  enterNewCode: "Enter new code",
  waiting: "Waiting for the TV…",
  paired: (name: string) => `${name} is paired.`,
  expired: "The TV didn't pair in time. Check it's online, then enter the new code it shows.",
  route: "Route",
  /** The TV pairs over the route a phone would: the one Remote access publishes, or else the home route. */
  routeNote: (home: boolean) =>
    home ? "The TV must be on home Wi-Fi while it pairs. Turn on Remote access so it reaches home from anywhere." : "The TV must reach this address while it pairs. Change it under Remote access.",
  // The app scans the QR code the TV shows, or takes its code typed.
  scanTitle: "Scan the code on the TV",
  scanBody: "Open FamilyFi Me on the TV and point your camera at the code. You can do this from across the room.",
  typeInstead: "Type the code instead",
  /** iOS, when the camera is off for FamilyFi: the scan step says so, with Open Settings. */
  cameraOff: "Camera access is off for FamilyFi. Allow it in Settings, or type the code instead.",
  scanInstead: "Scan the code instead",
  next: "Next",
  confirmTitle: "Pair this TV",
  confirmBody: (code: string) => `Code ${code}. The TV can ask to be unblocked, and can't change anything else.`,
  groupHintFor: (group: string) => `Its asks show on the card for ${group}, and your alerts name the TV.`,
  // The check step (2026-12-19, Nick): nothing is sealed or sent until Yes; No, or closing it, cancels the code.
  checkTitle: (check: string) => `Does the TV show ${check}?`,
  checkSub: "Look for this number beside the code on the TV.",
  checkNumber: "Check number",
  checkCode: "Code",
  checkNote: "If they match, FamilyFi sets up the TV. If they don’t, choose No and nothing is sent.",
  no: "No, it’s different",
  yes: (name: string) => `Yes, pair ${name}`,
  /** After a parent's No: the TV already shows a new code. */
  afterNo: "Nothing was sent to the TV. It shows a new code now. Enter it to try again.",
} as const;

/** The groups a TV may ask for: Things groups, in the household's order. */
export function pairingTvGroups(groups: readonly Group[]): Group[] {
  return groups.filter((group) => group.kind === "things");
}

/**
 * What an administrator's invite for FamilyFi Me on a TV carries: the Things group it asks for, the
 * code the TV shows, the check number the parent saw on it, and the route it pairs over.
 */
export type TvInvite = { groupId: string; displayName: string; tvCode: string; check: string; endpointId: string };

/** The check number of the TV showing `tvCode`, for Pair a TV's check step. Nothing is sent to the TV. */
export async function tvCodeCheck(request: ApiRequest, tvCode: string): Promise<string> {
  const { check } = await request<{ check: string }>(`/api/v1/paired/codes/${encodeURIComponent(tvCode)}`);
  return check;
}

/** A parent's No on the check step, or closing it: FamilyFi cancels the code, and the TV shows a new one. */
export async function cancelTvCode(request: ApiRequest, tvCode: string): Promise<void> {
  await request(`/api/v1/paired/codes/${encodeURIComponent(tvCode)}`, { method: "DELETE" });
}

/** Invites FamilyFi Me on a TV by the code it shows; FamilyFi hands the TV its pairing code itself. */
export async function inviteTv<T>(request: ApiRequest, invite: TvInvite): Promise<T> {
  return request<T>("/api/v1/paired/invites", { method: "POST", body: { clientType: "me-tv", ...invite } });
}

/** Pair FamilyFi Me's list: the FamilyFi Me phones and Watches still paired, the ones Pair Device leaves out (`pairDeviceList`). */
export function mePhones(phones: readonly PairedPhone[]): PairedPhone[] {
  return phones.filter((phone) => signsInForGroup(phone.clientType) && !phone.revokedAt);
}

/**
 * Remote access's count of devices paired through its route, " · 2 devices paired here", saying how
 * many are FamilyFi Me phones, which Pair FamilyFi Me lists rather than Pair Device. Empty for none.
 */
export function pairedHereLabel(count: number, me: number): string {
  if (!count) return "";
  const devices = `${count} device${count === 1 ? "" : "s"} paired here`;
  if (!me) return ` · ${devices}`;
  return ` · ${devices}, ${me === count ? (count === 1 ? "on FamilyFi Me" : "all on FamilyFi Me") : `${me} on FamilyFi Me`}`;
}
