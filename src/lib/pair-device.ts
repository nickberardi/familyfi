import { compareNames, dayText } from "@/i18n/format";
import type { PlainKey, Words } from "@/i18n/words";
import { actsLikeAgent, CLIENT_SCOPE_VALUES, signsInForGroup } from "./client-type";
import { ME_QUIET_AFTER_MS } from "./me-protection";
import { ALERTS_CARD_COPY } from "./alert-copy";
import { accessOf, scopeLabel } from "./agent-prompt";
import type { ApiRequest } from "./api-client";
import { ageOf } from "./sync-copy";
import { transportLabel } from "./connection-routes";
import type { Account, ConnectionRoute, Group, PairedPhone, PairingState, RemoteAccess } from "./types";

/**
 * Pair Device, as every client shows it: which paired devices (phones, Watches and agents) are
 * listed, the published route a phone pairs through, each device's lines, and what the pairing
 * sheet says at each step. Only administrators have paired phones.
 */

/** Most recently seen first (the API's order); a test harness can leave hundreds behind. */
export const PHONES_SHOWN = 8;

export function pairCopy({ t }: Words) {
  return {
    title: t("connect.pairTitle"),
    sub: t("connect.pairSub"),
    pairPhone: t("connect.pairPhone"),
    /** FamilyFi Me, the app on a person's phone that shows them their rules. */
    pairMe: t("connect.pairMe"),
    connectAgent: t("connect.connectAgent"),
    connectHomeAssistant: t("connect.connectHomeAssistant"),
    moreWays: t("connect.pairMoreWays"),
    adminOnly: t("connect.pairAdminOnly"),
    loadFailed: t("connect.pairLoadFailed"),
    actionFailed: t("connect.pairActionFailed"),
    paired: t("connect.pairedDevices"),
    pairedSub: t("connect.pairedDevicesSub"),
    /** The web's Pair Device, where agents are on Pair Agent. */
    pairedSubNoAgents: t("connect.pairedDevicesSubNoAgents"),
    noPhones: t("connect.pairedNone"),
    noPhonesNoAgents: t("connect.pairedNoneNoAgents"),
    /** Nothing here but FamilyFi Me phones, which Pair FamilyFi Me lists. */
    noPhonesMeElsewhere: t("connect.pairedNoneMeElsewhere"),
    remoteFirst: t("connect.remoteFirst"),
    remoteFirstPhones: t("connect.remoteFirstPhones"),
    /** The app's: it changes neither, so it sends the household to the web, as `remoteOnWeb` does. */
    remoteFirstOnWeb: t("connect.remoteFirstOnWeb"),
    remoteFirstPhonesOnWeb: t("connect.remoteFirstPhonesOnWeb"),
    /** Remote access is Off, so phones pair, and reach home, over home Wi-Fi only. */
    pairAtHome: t("connect.remotePairAtHome"),
    expired: t("connect.expiredRepair"),
    /** Watches and agents are not re-paired from the list. */
    expiredPairAgain: t("connect.expiredPairAgain"),
    /** An app's Siri and shortcuts: the app sets them up again by itself. */
    expiredControls: t("connect.expiredControls"),
    showRecent: t("connect.showRecent"),
    removeAllRevoked: t("connect.removeAllRevoked"),
    revoke: t("connect.revoke"),
    repair: t("connect.repair"),
    remove: t("connect.remove"),
    remote: t("connect.remoteTitle"),
    remoteSub: t("connect.remoteSub"),
    /** Remote access on the web, where it is chosen: which choice most households start with. */
    remoteChoose: t("connect.remoteChoose"),
    remoteOff: t("connect.remoteOff"),
    /** Where a client that cannot change remote access sends the household instead. */
    remoteOnWeb: t("connect.remoteOnWeb"),
    getApp: t("connect.getApp"),
    getAppSub: t("connect.getAppSub"),
    getHomeAssistant: t("connect.getHomeAssistant"),
    getHomeAssistantSub: t("connect.getHomeAssistantSub"),
    cancel: t("connect.cancel"),
    /** Where a FamilyFi Me pairing goes to turn remote access on first. */
    openPairDevice: t("connect.openPairDevice"),
  } as const;
}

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
 * Play's badge opens brief steps for joining its closed beta (`playBeta`); a store with no link yet shows
 * its badge unlinked, marked as coming soon.
 */
export function appStoresFor(release: StoreRelease) {
  return [
    { id: "apple", label: "connect.storeApple", badge: "/stores/app-store.svg", badgeWidth: 120, url: release === "pre-release" ? TESTFLIGHT_URL : APP_STORE_URL },
    { id: "google", label: "connect.storeGoogle", badge: "/stores/google-play.svg", badgeWidth: 135, url: "https://getfamilyfi.com/android/", steps: true },
  ] as const satisfies readonly AppStore[];
}

/**
 * `badgeWidth` is the badge drawn 40 points tall, the height both are shown at. A store with
 * `steps` opens `playBeta`'s steps instead of its link, which is their full version. `label` is the badge's words by
 * key, so a page the server draws can hand its stores to a component that knows the language.
 */
export type AppStore = { id: string; label: PlainKey; badge: string; badgeWidth: number; url: string | null; steps?: boolean };

/** Google Play's closed beta: a tester signs in to their phone's Google account, joins the group, opts in, then installs. */
export function playBeta({ t }: Words) {
  return {
    title: t("connect.betaTitle"),
    sub: t("connect.betaSub"),
    steps: [
      { text: t("connect.betaSignIn"), url: "https://accounts.google.com" },
      { text: t("connect.betaJoin"), url: "https://groups.google.com/g/familyfi-beta" },
      { text: t("connect.betaTester"), url: "https://play.google.com/apps/testing/com.getfamilyfi" },
      { text: t("connect.betaInstall"), url: "https://play.google.com/store/apps/details?id=com.getfamilyfi" },
    ],
    more: t("connect.fullInstructions"),
    done: t("connect.done"),
  } as const;
}

export const APP_STORE_SOON: PlainKey = "connect.storeSoon";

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
    { id: "apple", label: "connect.storeAppleMe", badge: "/stores/app-store.svg", badgeWidth: 120, url: meAppStoreUrl(release) },
    { id: "google", label: "connect.storeGoogleMe", badge: "/stores/google-play.svg", badgeWidth: 135, url: null },
  ] as const satisfies readonly AppStore[];
}

export function showAllLabel(count: number, { t }: Words): string {
  return t("connect.showAllDevices", { count });
}

export function revokedToggleLabel(open: boolean, count: number, { t }: Words): string {
  return open ? t("connect.hideRevoked", { count }) : t("connect.showRevoked", { count });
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
export function revokeConfirm(phone: Pick<PairedPhone, "displayName"> & Partial<Pick<PairedPhone, "clientType" | "person">>, words: Words) {
  const { t } = words;
  return { title: t("connect.revokeTitle", { name: phone.displayName }), message: revokeMessage(phone, words), confirmLabel: t("connect.revoke") };
}

function revokeMessage({ clientType, person }: Partial<Pick<PairedPhone, "clientType" | "person">>, { t }: Words): string {
  // Nothing pairs an app's Siri and shortcuts again: the app sets them up itself when it next opens.
  if (clientType === "app-controls") return t("connect.revokeControls");
  if (clientType === "me-tv") return person ? t("connect.revokeTv", { group: person.name }) : t("connect.revokeTvUnknown");
  if (clientType === "me") return person ? t("connect.revokeMe", { person: person.name }) : t("connect.revokeMeUnknown");
  // FamilyFi Me sets its Watch up again itself, from the phone.
  if (clientType === "me-watch") return person ? t("connect.revokeMeWatch", { person: person.name }) : t("connect.revokeMeWatchUnknown");
  return clientType === "app" ? t("connect.revokeApp") : t("connect.revokeDevice");
}

export function removeConfirm(phone: Pick<PairedPhone, "displayName"> & Partial<Pick<PairedPhone, "clientType">>, { t }: Words) {
  // An app sets its own Siri and shortcuts up again, so there is no setup to warn about.
  const controls = phone.clientType !== undefined && isAppControls({ clientType: phone.clientType });
  return { title: t("connect.removeTitle", { name: phone.displayName }), message: controls ? t("connect.removeControls") : t("connect.removeDevice"), confirmLabel: t("connect.remove") };
}

export function removeAllConfirm(count: number, { t }: Words) {
  return { title: t("connect.removeAllDevices", { count }), message: t("connect.removeControls"), confirmLabel: t("connect.removeAllRevoked") };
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
function origin(device: Pick<PairedPhone, "clientType">, parentName: string | null, { t }: Words): string {
  if (device.clientType === "app-watch") return parentName === null ? t("connect.originWatchUnknown") : t("connect.originWatch", { parent: parentName });
  if (device.clientType === "me-watch") return parentName === null ? t("connect.originMeWatchUnknown") : t("connect.originWatch", { parent: parentName });
  if (isAppControls(device)) return parentName === null ? t("connect.originControlsUnknown") : t("connect.originControls", { parent: parentName });
  if (actsLikeAgent(device.clientType)) return t("connect.originHome");
  return t("connect.originRemoved");
}

import type { TagTone } from "./tag-tone";

export type { TagTone };

/** Each access in its colour, as the operator chose: full green, rules only blue, read only red. */
const SCOPE_TONES: Record<string, TagTone> = { "app:full": "green", "agent:full": "green", "app:rulesOnly": "blue", "agent:rulesOnly": "blue", "agent:readOnly": "red", "me:askOnly": "neutral", "home-assistant:full": "green" };

/** What a child's phone's tags say: its Screen Time permission, and that it has gone quiet. */
export const CHILD_PHONE_TAGS = {
  on: "connect.tagScreenTimeOn",
  off: "connect.tagScreenTimeOff",
  quiet: "connect.tagQuiet",
} as const satisfies Record<string, PlainKey>;

/**
 * A child's phone (FamilyFi Me): whether Screen Time is on, once an iPhone or iPad has said (Android
 * never does), and that it hasn't been heard from for `ME_QUIET_AFTER_MS`, as parents are alerted.
 */
function childPhoneTags(phone: PairedPhone, now: Date, { t }: Words): { label: string; name: string; tone: TagTone }[] {
  const tags: { label: string; name: string; tone: TagTone }[] = [];
  const add = (tag: keyof typeof CHILD_PHONE_TAGS, tone: TagTone) => tags.push({ label: t(CHILD_PHONE_TAGS[tag]), name: t(CHILD_PHONE_TAGS[tag]), tone });
  if (phone.protection === "on") add("on", "green");
  else if (phone.protection === "notAllowed" || phone.protection === "removed") add("off", "red");
  if (phone.lastSeenAt && now.getTime() - Date.parse(phone.lastSeenAt) > ME_QUIET_AFTER_MS) add("quiet", "yellow");
  return tags;
}

/** When a device was last heard from, chosen from the time itself. */
function lastSeenLine(at: string | null, now: Date, { t }: Words): string {
  if (!at) return t("connect.lastSeenNever");
  const { unit, count } = ageOf(at, now);
  if (unit === "now") return t("connect.lastSeenNow");
  if (unit === "minutes") return t("connect.lastSeenMinutes", { count });
  return unit === "hours" ? t("connect.lastSeenHours", { count }) : t("connect.lastSeenDays", { count });
}

/**
 * A paired device's tags and lines, the same for phones, Watches and agents. Tags beside its name say
 * what it may do, whose account it acts as and, for an app, whether it takes alerts; the lines say
 * when it was last seen, how it reaches home, and when it paired and its sign-in ends.
 */
export function phoneLines(phone: PairedPhone, now = new Date(), parentName: string | null = null, words: Words) {
  const { t } = words;
  const ends = phone.sessions.map((session) => session.expiresAt).sort()[0];
  const tags: { label: string; name: string; tone: TagTone }[] = [
    { label: scopeLabel(phone.scope, words), name: scopeLabel(phone.scope, words), tone: SCOPE_TONES[phone.scope] ?? "neutral" },
  ];
  if (phone.actsAs) tags.push({ label: phone.actsAs.displayName, name: t("connect.tagActsAs", { name: phone.actsAs.displayName }), tone: "neutral" });
  // A child's phone signs in for its family group, never as an account.
  if (phone.person) {
    const label = t("connect.tagFor", { name: phone.person.name });
    tags.push({ label, name: label, tone: "neutral" });
  }
  if (phone.clientType === "me" && !phone.revokedAt) tags.push(...childPhoneTags(phone, now, words));
  if (phone.alerts !== undefined && !phone.revokedAt) {
    const alerts = phone.alerts ? ALERTS_CARD_COPY.accessOn : ALERTS_CARD_COPY.accessOff;
    tags.push({ label: alerts, name: alerts, tone: phone.alerts ? "green" : "yellow" });
  }
  return {
    tags,
    access: phone.revokedAt ? t("connect.revokedOn", { date: dayText(phone.revokedAt, words) }) : lastSeenLine(phone.lastSeenAt, now, words),
    via: phone.pairedVia ? { url: phone.pairedVia.url, transport: transportLabel(phone.pairedVia.transport, words) } : null,
    origin: origin(phone, parentName, words),
    // A phone or agent another phone paired goes when that phone is revoked; a Watch or an app's Siri and shortcuts says so in its origin.
    dates: [
      parentName && phone.clientType !== "app-watch" && phone.clientType !== "me-watch" && !isAppControls(phone)
        ? t("connect.pairedOnFrom", { date: dayText(phone.enrolledAt, words), parent: parentName })
        : t("connect.pairedOn", { date: dayText(phone.enrolledAt, words) }),
      ends ? t("connect.expiresOn", { date: dayText(ends, words) }) : null,
    ].filter((part) => part !== null).join(" · "),
    expired: !phone.revokedAt && phone.sessions.length === 0,
  };
}

/**
 * Remote access's note on a Quick tunnel: its address changes with every restart, and how devices
 * find the new one, through FamilyFi's lookup service (Finding home) or on home Wi-Fi.
 */
export function quickTunnelNote({ routeLookup, home }: { routeLookup: boolean | undefined; home: boolean }, { t }: Words): string {
  const finding =
    routeLookup === false ? (home ? t("connect.quickTurnOnHome") : t("connect.quickTurnOn")) : home ? t("connect.quickFindsHome") : t("connect.quickFinds");
  return `${t("connect.quickNote")} ${finding} ${t("connect.quickUptime")}`;
}

/**
 * What the pairing sheet says before a code exists, while one is showing, and once a phone used it.
 * `child`: the sheet pairs FamilyFi Me on a child's phone, for a family group rather than as an adult.
 */
export function pairingSheetCopy(
  {
    replacing,
    claimed,
    claimedName,
    child = false,
    home = false,
  }: { replacing?: Pick<PairedPhone, "displayName"> | null; claimed?: boolean; claimedName?: string | null; child?: boolean; home?: boolean } = {},
  { t }: Words,
) {
  const claimedSub = (name: string | null | undefined) => {
    // The phone's own app limits (Screen Time, Family Link) can lock FamilyFi Me, the app they ask from.
    if (child) return name == null ? t("connect.sheetPhonePairedUnnamed") : t("connect.sheetPhonePaired", { name });
    if (replacing) return name == null ? t("connect.sheetDeviceRepairedUnnamed") : t("connect.sheetDeviceRepaired", { name });
    return name == null ? t("connect.sheetDevicePairedUnnamed") : t("connect.sheetDevicePaired", { name });
  };
  return {
    name: child
      ? { title: t("connect.pairMe"), sub: t("connect.sheetMeSub") }
      : replacing
        ? { title: t("connect.sheetRepairTitle", { name: replacing.displayName }), sub: t("connect.sheetRepairSub") }
        : { title: t("connect.pairPhone"), sub: t("connect.sheetPairSub") },
    code: claimed
      ? { title: child ? t("connect.sheetPhonePairedTitle") : t("connect.sheetDevicePairedTitle"), sub: claimedSub(claimedName) }
      : child
        ? { title: t("connect.sheetMeScanTitle"), sub: t("connect.sheetMeScan") }
        : { title: t("connect.sheetScanTitle"), sub: t("connect.sheetScan") },
    route: t("connect.sheetRoute"),
    routeNote: home ? (child ? t("connect.sheetRouteHomeMe") : t("connect.sheetRouteHome")) : child ? t("connect.sheetRouteNoteMe") : t("connect.sheetRouteNote"),
    phone: child ? t("connect.sheetPhoneName") : t("connect.sheetDeviceName"),
    signsInAs: t("connect.sheetSignsInAs"),
    /** FamilyFi Me: the person it is for. */
    forGroup: t("connect.sheetFor"),
    defaultName: t("connect.defaultDeviceName"),
    cancel: t("connect.cancel"),
    show: t("connect.showPairingCode"),
    newCode: t("connect.newCode"),
    done: t("connect.done"),
    codeLabel: t("connect.pairingCode"),
    copyCodeLabel: t("connect.copyPairingCode"),
    qrLabel: t("connect.pairingQrCode"),
    expired: t("connect.expired"),
    expiredLine: t("connect.codeExpired"),
    claimedLine: t("connect.sheetClaimed", { name: claimedName ?? "" }),
    issueFailed: t("connect.codeFailed"),
    accountsFailed: t("connect.accountsFailed"),
    noAccounts: t("connect.noAccounts"),
    noAccountsLink: t("connect.openSettings"),
    noGroups: t("connect.noFamily"),
    copy: t("connect.copy"),
    copied: t("connect.copied"),
  };
}

export function expiresLine(countdownText: string, { t }: Words): string {
  return t("connect.codeExpiresIn", { time: countdownText });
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

/** A child's phone's name until someone changes it: "Emma's phone", in the language shown when it is saved. */
export function childPhoneName(group: Pick<Group, "name"> | undefined, { t }: Words): string {
  return group ? t("connect.defaultPersonPhoneName", { person: group.name }) : t("connect.defaultPhoneName");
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
export function noRouteCopy({ t }: Words) {
  return {
    title: t("connect.noRouteTitle"),
    device: t("connect.noRouteDevice"),
    me: t("connect.noRouteMe"),
    openHomeAccess: t("connect.openHomeAccess"),
  } as const;
}

/** The FamilyFi Me block on a family member's page. */
export function childPhonesCopy({ t }: Words) {
  return {
    title: t("connect.familyfiMe"),
    pair: t("connect.pairMe"),
    empty: (name: string) => t("connect.childPhonesEmpty", { name }),
    remoteFirst: t("connect.childPhonesRemoteFirst"),
    /** The app's, which changes neither. */
    remoteFirstOnWeb: t("connect.childPhonesRemoteFirstOnWeb"),
    loading: t("connect.loading"),
    loadFailed: t("connect.childPhonesFailed"),
    tryAgain: t("connect.tryAgain"),
    revoke: t("connect.revoke"),
  } as const;
}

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
export function agentPageCopy({ t }: Words) {
  return {
    title: t("connect.agentPageTitle"),
    sub: t("connect.agentPageSub"),
    agents: t("connect.agentsPaired"),
    agentsSub: t("connect.agentsPairedSub"),
    empty: t("connect.agentsNone"),
    showAll: (count: number) => t("connect.showAllAgents", { count }),
    removeAllConfirm: (count: number) => ({ title: t("connect.removeAllAgents", { count }), message: t("connect.removeControls"), confirmLabel: t("connect.removeAllRevoked") }),
  } as const;
}

/** The two chip rows above a list of paired devices: whose they are, and what they may do. */
export function deviceFilterCopy({ t }: Words) {
  return {
    peopleLabel: t("connect.filterPeople"),
    everyone: t("connect.filterEveryone"),
    accessLabel: t("connect.filterAccess"),
    anyAccess: t("connect.filterAnyAccess"),
    noMatch: t("connect.filterNoMatch"),
  } as const;
}

/**
 * A device's person: the adult whose account it acts as, or the person FamilyFi Me signs in for.
 * `id` tells two people of the same name apart, as the Rules page's chips go by group id.
 */
export function devicePerson(phone: Pick<PairedPhone, "actsAs" | "person">): { id: string; name: string } | null {
  if (phone.actsAs) return { id: `account:${phone.actsAs.username}`, name: phone.actsAs.displayName };
  return phone.person ? { id: `person:${phone.person.id}`, name: phone.person.name } : null;
}

/** The person's `id` (`devicePerson`) and the access picked (`accessOf`); null in either is everyone, or any access. */
export type DeviceFilter = { person: string | null; access: string | null };

/** An access's place: that of its first scope in `CLIENT_SCOPE_VALUES`, most access first; one from a newer server goes last. */
function accessRank(access: string): number {
  const index = CLIENT_SCOPE_VALUES.findIndex((scope) => accessOf(scope) === access);
  return index < 0 ? CLIENT_SCOPE_VALUES.length : index;
}

/**
 * The people and access levels the active devices in a list have: people by name, access from most
 * to least, so a chip keeps its place as devices check in. Revoked devices, folded away, add none.
 * A row with one value narrows nothing, so it comes back empty.
 */
export function deviceFilterChoices(phones: readonly PairedPhone[], words: Words): { people: { id: string; name: string }[]; access: string[] } {
  const active = phones.filter((phone) => !phone.revokedAt);
  const byName = compareNames(words);
  const people = [...new Map(active.map(devicePerson).filter((person) => person !== null).map((person) => [person.id, person])).values()].sort((a, b) => byName(a.name, b.name));
  const access = [...new Set(active.map((phone) => accessOf(phone.scope)))].sort((a, b) => accessRank(a) - accessRank(b));
  return { people: people.length > 1 ? people : [], access: access.length > 1 ? access : [] };
}

/** Whether a device shows under the chips picked. */
export function matchesDeviceFilter(phone: PairedPhone, filter: DeviceFilter): boolean {
  return (filter.person === null || devicePerson(phone)?.id === filter.person) && (filter.access === null || accessOf(phone.scope) === filter.access);
}

/** System › Pair FamilyFi Me: getting FamilyFi Me, the phones paired with it, asking for more time, and the Things it shows. */
export function mePageCopy({ t }: Words) {
  return {
    title: t("connect.pairMe"),
    sub: t("connect.mePageSub"),
    getApp: t("connect.getMe"),
    getAppSub: t("connect.getMeSub"),
    phones: t("connect.pairedDevices"),
    phonesSub: t("connect.mePhonesSub"),
    empty: t("connect.mePhonesNone"),
    shared: t("connect.sharedThings"),
    sharedSub: t("connect.sharedThingsSub"),
    noThings: t("connect.sharedThingsNone"),
  } as const;
}

/** Pair FamilyFi Me's Pair a TV sheet, on the web and in the app (`src/lib/tv-code.ts`, `src/lib/tv-pairing.ts`). */
export function tvPairCopy({ t }: Words) {
  return {
    title: t("connect.tvPair"),
    menu: t("connect.tvPair"),
    sub: t("connect.tvSub"),
    code: t("connect.tvCode"),
    group: t("connect.tvGroup"),
    groupHint: t("connect.tvGroupHint"),
    noThings: t("connect.tvNoThings"),
    name: t("connect.name"),
    defaultName: t("connect.defaultTvName"),
    pair: t("connect.tvPairNow"),
    pairing: t("connect.tvPairing"),
    cancel: t("connect.cancel"),
    done: t("connect.done"),
    /** After a code ran out: back to the form, with the group and name kept. */
    enterNewCode: t("connect.tvNewCode"),
    waiting: t("connect.tvWaiting"),
    paired: (name: string) => t("connect.tvPaired", { name }),
    expired: t("connect.tvExpired"),
    route: t("connect.sheetRoute"),
    /** The TV pairs over the route a phone would: the one Remote access publishes, or else the home route. */
    routeNote: (home: boolean) =>
      (home ? t("connect.tvRouteHome") : t("connect.tvRouteNote")),
    // The app scans the QR code the TV shows, or takes its code typed.
    scanTitle: t("connect.tvScanTitle"),
    scanBody: t("connect.tvScan"),
    typeInstead: t("connect.tvTypeInstead"),
    /** iOS, when the camera is off for FamilyFi: the scan step says so, with Open Settings. */
    cameraOff: t("connect.tvCameraOff"),
    scanInstead: t("connect.tvScanInstead"),
    next: t("connect.next"),
    confirmTitle: t("connect.tvConfirmTitle"),
    confirmBody: (code: string) => t("connect.tvConfirm", { code }),
    groupHintFor: (group: string) => t("connect.tvGroupHintFor", { group }),
    // The check step (2026-12-19, Nick): nothing is sealed or sent until Yes; No, or closing it, cancels the code.
    checkTitle: (check: string) => t("connect.tvCheck", { number: check }),
    checkSub: t("connect.tvCheckSub"),
    checkNumber: t("connect.tvCheckNumber"),
    /** The tiles as a screen reader says them: digit by digit, never as one number. */
    checkNumberRead: (check: string) => t("connect.tvCheckNumberRead", { digits: check.split("").join(" ") }),
    /** The line under the tiles, before the TV's name; the code may be `VALUE`, drawn in mono. */
    checkCode: (code: string) => t("connect.tvCheckCode", { code }),
    checkNote: t("connect.tvCheckNote"),
    no: t("connect.tvCheckNo"),
    yes: (name: string) => t("connect.tvCheckYes", { name }),
    /** After a parent's No: the TV already shows a new code. */
    afterNo: t("connect.tvCheckAfterNo"),
  } as const;
}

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
export function pairedHereLabel(count: number, me: number, { t }: Words): string {
  if (!count) return "";
  if (!me) return ` · ${t("connect.pairedHere", { count })}`;
  return ` · ${me === count ? t("connect.pairedHereAllMe", { count }) : t("connect.pairedHereSomeMe", { count, me })}`;
}
