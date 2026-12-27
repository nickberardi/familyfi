import { describe, expect, it } from "vitest";
import { tableFor } from "@/i18n/tables";
import { ENGLISH } from "@/i18n/english";
import { createWords, type PlainKey, type Words } from "@/i18n/words";
import { accessLabel, agentPlaces, agentPrompt, agentScopesFor, assistantMessage, scopeLabel } from "@/lib/agent-prompt";
import { alertsScreenCopy } from "@/lib/alert-registration";
import { ApiError, apiErrorOf, TransportError, waitForChange, type ApiRequest } from "@/lib/api-client";
import { hopLinks } from "@/lib/connection-hops";
import {
  accessRollout,
  addressConflict,
  assistantBlockerNotice,
  assistantChoices,
  assistantCopy,
  assistantStatus,
  ownRouteStatus,
  remoteStatus,
  removeRouteConfirm,
  routeTrust,
  transportLabel,
} from "@/lib/connection-routes";
import {
  connectionAlert,
  connectionHeadline,
  connectionRowDetail,
  connectionScreenCopy,
  gatewayDown,
  gatewayLine,
  lastChangeLine,
  offlineNotice,
  retryEvery,
  securityRows,
  wayRows,
  waysHeading,
  type ConnectionReader,
} from "@/lib/connection-ways";
import { companionOfflineGuard } from "@/lib/household-store";
import { companionStaleMessage, PAIRING_CODE_OTHER_CLIENT, pairingErrorMessage, pairingFailure, routeCheckError } from "@/lib/companion-pairing";
import { IDENTITY_MISMATCH, TrustError } from "@/lib/companion-trust";
import { HOME_ASSISTANT_GUIDES, HOME_ASSISTANT_STORES, homeAssistantGuideCopy } from "@/lib/home-assistant";
import {
  agentPageCopy,
  appStoresFor,
  childPhoneName,
  childPhonesCopy,
  deviceFilterChoices,
  deviceFilterCopy,
  matchesDeviceFilter,
  meAppStoresFor,
  mePageCopy,
  noRouteCopy,
  pairCopy,
  pairedHereLabel,
  pairingSheetCopy,
  phoneLines,
  playBeta,
  quickTunnelNote,
  removeAllConfirm,
  removeConfirm,
  revokeConfirm,
  revokedToggleLabel,
  tvPairCopy,
} from "@/lib/pair-device";
import { meChooseCopy, meChooseLoadCopy, meNetworkCopy, pairedAppCopy, pairedAppMark } from "@/lib/paired-app";
import { PairingCodeError, PAIRING_CODE_INCOMPLETE } from "@/lib/pairing-code";
import { TV_CODE_INVALID, normalizeTvCode } from "@/lib/tv-code";
import type { ConnectionRoute, PairedPhone, SyncStatus, UnifiSettings } from "@/lib/types";
import { MARKED, outsideMarks, strings, unmarked } from "../helpers/marked-words";

const NOW = new Date("2026-11-16T17:00:00Z");
const NY = "America/New_York";
const ODD = ["{{count}} & 50%", "$t(connect.pairTitle)"] as const;

const table = tableFor("en");
const wordsWith = (connect: Record<string, string>) => createWords("en", { ...table, connect: { ...table.connect, ...connect } });

/** What a copy object says, its functions called with `value`. */
function called(copy: Record<string, unknown>, value: unknown = "Sam"): unknown[] {
  return Object.values(copy).map((each) => (typeof each === "function" ? each(value, value) : each && typeof each === "object" ? called(each as Record<string, unknown>, value) : each));
}

const route = (over: Partial<ConnectionRoute> = {}): ConnectionRoute => ({
  id: "r1",
  url: "https://home.example",
  kind: "own",
  transport: "lan",
  priority: 0,
  enabled: true,
  trustMode: "system",
  spkiSha256: null,
  edgeAuth: "none",
  edgeTokenVersion: null,
  ...over,
});

const ROUTES = [
  route({ id: "home", url: "https://192.168.1.20:7003", trustMode: "pinned", spkiSha256: "a".repeat(43) }),
  route({ id: "quick", kind: "quick", transport: "cloudflare" }),
  route({ id: "domain", kind: "domain", transport: "cloudflare" }),
  route({ id: "own" }),
  route({ id: "tailscale", transport: "tailscale" }),
  route({ id: "access", transport: "cloudflare", edgeAuth: "serviceToken", edgeTokenVersion: 1 }),
  route({ id: "tunnel", transport: "cloudflare" }),
  route({ id: "off", enabled: false }),
];

const phone = (over: Partial<PairedPhone> = {}): PairedPhone => ({
  id: "p1",
  displayName: "Phone A",
  clientType: "app",
  scope: "app:full",
  actsAs: { username: "sam", displayName: "Sam" },
  parentDeviceId: null,
  enrolledAt: "2026-09-01T12:00:00Z",
  lastSeenAt: "2026-11-16T16:55:00Z",
  revokedAt: null,
  pairedVia: { endpointId: "r1", url: "https://home.example", transport: "lan" },
  edgeTokens: [],
  sessions: [{ id: "s", username: "sam", expiresAt: "2026-12-14T12:00:00Z", createdAt: "2026-09-14T12:00:00Z" }],
  ...over,
});

const READERS: ConnectionReader[] = [
  { device: "device", app: "app", retrySeconds: 15 },
  { device: "iPhone", app: "me", retrySeconds: 60 },
];
const STATES = ["checking", "connected", "trying"] as const;
const WAYS = ["home", "quick", "cloudflareAutomatic", "cloudflareAdvanced", "myDomain", "tailscale", null] as const;
const GATEWAYS = ["connected", "error", "unconfigured"] as const;

/** Everything the area's libraries say, in one language. */
function everything(words: Words): string[] {
  const t = (key: PlainKey) => words.t(key);
  const unifi = (connectionStatus: (typeof GATEWAYS)[number]) => ({ connectionStatus, connectionError: null }) as unknown as UnifiSettings;
  const clients = ["app", "app-watch", "app-controls", "agent", "home-assistant", "me", "me-watch", "me-tv"];
  return strings([
    called(connectionScreenCopy(words)),
    STATES.map((state) => [
      GATEWAYS.map((status) => [Object.values(hopLinks(state, unifi(status), words)).map((link) => link.label), gatewayLine(unifi(status), "2026-11-16T12:00:00Z", state, NY, words).label, gatewayLine(unifi(status), null, state, NY, words).label]),
      WAYS.map((way) => connectionRowDetail(state, way, words)),
    ]),
    READERS.flatMap((reader) => [
      ...STATES.flatMap((state) => WAYS.flatMap((way) => [true, false].map((home) => connectionHeadline(state, way, home, reader, words)))),
      ...[true, false].map((home) => {
        const notice = offlineNotice(home, reader, words);
        return [notice.title, notice.body, notice.expect.map((line) => line.text)];
      }),
      ...[[ROUTES[0]!], [ROUTES[1]!], [ROUTES[0]!, ROUTES[1]!]].map((routes) => {
        const alert = connectionAlert(routes, reader, words)!;
        return [alert.title, alert.body, alert.guide?.label];
      }),
      ...STATES.map((state) => waysHeading(state, reader, words)),
      ...STATES.flatMap((state) =>
        [true, false].flatMap((lookup) =>
          (["nothing", null] as const).flatMap((lookedUp) =>
            wayRows(ROUTES, { state, activeId: "home", onWifi: false, lookup, lookedUp }, reader, words).map((row) => [row.name, row.tag?.label, row.body]),
          ),
        ),
      ),
      ...securityRows({ signedInAs: "Sam", keyFingerprint: "b".repeat(43), routes: ROUTES }, reader, words).map((row) => [row.label, row.detail]),
    ]),
    gatewayDown(words),
    lastChangeLine(null, NY, words).label,
    lastChangeLine({ changes: [{ status: "applied", scope: "device.assign", error: "", updatedAt: "2026-11-16T12:00:00Z" }] } as unknown as SyncStatus, NY, words).label,
    ["lan", "tailscale", "cloudflare"].map((transport) => transportLabel(transport, words)),
    [undefined, 1, 2].flatMap((version) =>
      [[], [phone()], [phone({ edgeTokens: [{ endpointId: "r1", version: 2, updatedAt: "" } as never] })]].map((devices) => accessRollout({ id: "r1", edgeTokenVersion: version ?? null }, devices, NOW.getTime(), words).text),
    ),
    (["tailscale", "access"] as const).map((blocker) => assistantBlockerNotice(blocker, words)),
    ROUTES.map((each) => [addressConflict(each, words), routeTrust(each, words).split(" · ")]),
    [true, false].flatMap((published) => [0, 1, 3].map((pairedCount) => removeRouteConfirm(route(), { published, pairedCount }, words))),
    (["off", "signing-in", "starting", "running", "error", "unavailable"] as const).map((status) => remoteStatus({ status, reachability: null }, NOW, words).label),
    [null, "2026-11-16T16:59:50Z", "2026-11-16T16:55:00Z", "2026-11-16T10:00:00Z", "2026-10-16T10:00:00Z"].flatMap((reachedAt) => [
      ownRouteStatus({ reachedAt, checkedAt: null, result: null, message: null }, NOW, words).label,
      ownRouteStatus({ reachedAt, checkedAt: "2026-11-16T16:59:59Z", result: "failed", message: null }, NOW, words).detail,
      assistantStatus({ mode: "devices", reachedAt }, NOW, words).label,
      phoneLines(phone({ lastSeenAt: reachedAt }), NOW, undefined, words).access,
    ]),
    assistantStatus({ mode: "off", reachedAt: null }, NOW, words).label,
    assistantChoices(words).map((choice) => choice.label),
    called(assistantCopy(words)),
    called(pairCopy(words)),
    called(childPhonesCopy(words)),
    called(noRouteCopy(words)),
    called(agentPageCopy(words), 3),
    called(deviceFilterCopy(words)),
    called(mePageCopy(words)),
    called(tvPairCopy(words)),
    [...appStoresFor("full"), ...meAppStoresFor("full"), ...HOME_ASSISTANT_STORES].map((store) => t(store.label)),
    [playBeta(words).title, playBeta(words).sub, playBeta(words).more, playBeta(words).done, playBeta(words).steps.map((step) => step.text)],
    [0, 1, 12].flatMap((count) => [words.t("connect.showAllDevices", { count: count }), revokedToggleLabel(true, count, words), revokedToggleLabel(false, count, words), removeAllConfirm(count, words)]),
    clients.flatMap((clientType) => [
      [null, { id: "g", name: "Emma" }].map((person) => revokeConfirm(phone({ clientType, person }), words)),
      removeConfirm(phone({ clientType }), words),
      [null, "Kitchen iPhone"].map((parent) => phoneLines(phone({ clientType, pairedVia: null }), NOW, parent ?? undefined, words).origin),
      pairedAppMark({ clientType }, words),
      called(pairedAppCopy(clientType, words)),
    ]),
    (["on", "removed"] as const).map((protection) => phoneLines(phone({ clientType: "me", scope: "me:askOnly", protection, lastSeenAt: "2026-11-01T00:00:00Z", person: { id: "g", name: "Emma" }, actsAs: null }), NOW, undefined, words).tags.map((tag) => tag.name)),
    [true, false].flatMap((routeLookup) => [true, false].map((home) => quickTunnelNote({ routeLookup, home }, words))),
    [true, false].flatMap((child) =>
      [true, false].flatMap((claimed) => [null, { displayName: "Old" }].flatMap((replacing) => [null, "New"].map((claimedName) => pairingSheetCopy({ child, claimed, replacing, claimedName, home: claimed }, words)))),
    ),
    words.t("connect.codeExpiresIn", { time: "4:59" }),
    [1, 3].flatMap((count) => [0, 1, count].map((me) => pairedHereLabel(count, me, words).replace(" · ", ""))),
    childPhoneName({ name: "Emma" }, words),
    childPhoneName(undefined, words),
    called(meChooseLoadCopy(words)),
    called(meChooseCopy("Emma’s iPad", "Emma", words)),
    called(meNetworkCopy("Emma", words)),
    Object.values(HOME_ASSISTANT_GUIDES).map((guide) => [t(guide.title), t(guide.sub), guide.steps.map((step) => [t(step.text), step.button ? t(step.button.label) : null])]),
    called(homeAssistantGuideCopy(words)),
    agentPlaces(words).map((place) => [place.label, place.detail]),
    agentScopesFor("home", words).map((scope) => [scope.label, scope.detail]),
    called(alertsScreenCopy(words)),
    called(companionOfflineGuard(words)),
  ]);
}

describe("the connect text", () => {
  it("says all of it from the language files, the same in English", () => {
    const english = everything(ENGLISH);
    const marked = everything(MARKED);
    expect(marked.map(unmarked)).toEqual(english);
    expect([...new Set(marked.map(outsideMarks))].filter((text) => /\p{L}{2}/u.test(text))).toEqual([]);
  });

  it("writes FamilyFi's own words for an error with none, and shows the server's as sent", () => {
    const words = wordsWith({ requestFailed: "Nope." });
    expect(apiErrorOf(null, 502, ENGLISH).message).toBe("Request failed.");
    expect(apiErrorOf(null, 502, words).message).toBe("Nope.");
    expect(apiErrorOf({ error: { code: "x", message: "Request failed." } }, 502, words).message).toBe("Request failed.");
  });

  it("says a change is still applying in the words given", async () => {
    const pending = (async () => ({ change: { status: "pending", error: null } })) as unknown as ApiRequest;
    const sleep = async () => {};
    expect(await waitForChange(pending, "c1", { attempts: 1, sleep, words: wordsWith({ stillApplying: "Wait." }) })).toEqual({ status: "pending", error: "Wait." });
  });

  it("keeps what is pasted into an agent in English", () => {
    expect(agentPrompt("http://192.168.1.10:7001", "abc")).toBe("Read http://192.168.1.10:7001/agents.md and follow it to connect to my FamilyFi. My pairing code is abc");
    expect(assistantMessage("abc")).toBe("Connect to FamilyFi with pairing code abc");
  });

  it("puts an address or a code into its sentence as a value", () => {
    expect(removeRouteConfirm(route({ url: "https://[fe80::1]" }), { published: false, pairedCount: 0 }, ENGLISH).title).toBe("Remove https://[fe80::1]?");
    expect(tvPairCopy(ENGLISH).confirmBody("K7M-2XP")).toBe("Code K7M-2XP. The TV can ask to be unblocked, and can't change anything else.");
    expect(addressConflict(route(), wordsWith({ addressConflict: "{{choice}}!", wayMyDomain: "Eigene" }))).toBe("Eigene!");
  });

  it("asks for the TV's check number, read digit by digit, and names the TV as it was typed", () => {
    const tv = tvPairCopy(ENGLISH);
    expect(tv.checkTitle("4821")).toBe("Does the TV show 4821?");
    expect(tv.checkNumberRead("4821")).toBe("Check number 4 8 2 1");
    expect(tv.checkNumberRead("0070")).toBe("Check number 0 0 7 0");
    expect(tv.checkCode("K7M-2XP")).toBe("Code K7M-2XP");
    for (const name of ODD) expect(tv.yes(name)).toBe(`Yes, pair ${name}`);
    // The number is always the TV's own, wherever a language puts it.
    expect(tvPairCopy(wordsWith({ tvCheck: "Zeigt der Fernseher {{number}} an?" })).checkTitle("4821")).toBe("Zeigt der Fernseher 4821 an?");
  });

  it("counts none, one and several", () => {
    const paired = (pairedCount: number) => removeRouteConfirm(route(), { published: false, pairedCount }, ENGLISH).message;
    expect([0, 1, 2].map(paired)).toEqual(["Devices aren't using it now.", "Devices aren't using it now. 1 device first paired through it.", "Devices aren't using it now. 2 devices first paired through it."]);
    expect([0, 1, 2].map((count) => pairedHereLabel(count, 0, ENGLISH))).toEqual(["", " · 1 device paired here", " · 2 devices paired here"]);
    expect([0, 1, 2].map((count) => revokedToggleLabel(false, count, ENGLISH))).toEqual(["Show revoked (0)", "Show revoked (1)", "Show revoked (2)"]);
    expect([15, 60, 120].map((seconds) => retryEvery(seconds, ENGLISH))).toEqual(["every 15 seconds", "every minute", "every 2 minutes"]);
  });

  it("shows a name as it was typed", () => {
    for (const name of ODD) {
      expect(childPhoneName({ name }, ENGLISH)).toBe(`${name}'s phone`);
      expect(revokeConfirm(phone({ displayName: name }), ENGLISH).title).toBe(`Revoke ${name}?`);
      expect(phoneLines(phone(), NOW, name, ENGLISH).dates).toContain(` from ${name} · expires `);
      expect(pairedAppMark({ clientType: "me", person: name }, ENGLISH)).toBe(`FamilyFi Me · ${name}`);
      expect(meChooseCopy(name, name, ENGLISH).inGroup).toBe(`In ${name}’s group`);
      expect(pairingSheetCopy({ claimed: true, claimedName: name }, ENGLISH).code.sub).toBe(`${name} is paired and signed in.`);
      expect(accessRollout({ id: "r1", edgeTokenVersion: 1 }, [phone({ displayName: name })], NOW.getTime(), ENGLISH).text).toContain(`Waiting for ${name}.`);
    }
  });

  it("decides how long ago from the time, never from the text", () => {
    // Settings' own word for a sweep just now has no say in these sentences.
    const words = createWords("en", {
      ...table,
      settings: { ...table.settings, syncAgeNow: "jetzt", syncAgeNever: "nie" },
      connect: { ...table.connect, reachedNow: "Gerade erreicht", reachedMinutes_other: "Vor {{count}} Min. erreicht", lastSeenNow: "Gerade gesehen", lastSeenNever: "Nie gesehen" },
    });
    const reached = (reachedAt: string) => ownRouteStatus({ reachedAt, checkedAt: null, result: null, message: null }, NOW, words).label;
    expect(reached("2026-11-16T16:59:50Z")).toBe("Gerade erreicht");
    expect(reached("2026-11-16T16:55:00Z")).toBe("Vor 5 Min. erreicht");
    expect(assistantStatus({ mode: "devices", reachedAt: "2026-11-16T16:59:50Z" }, NOW, words).label).toBe("Gerade erreicht");
    expect(phoneLines(phone({ lastSeenAt: "2026-11-16T16:59:50Z" }), NOW, undefined, words).access).toBe("Gerade gesehen");
    expect(phoneLines(phone({ lastSeenAt: null }), NOW, undefined, words).access).toBe("Nie gesehen");
  });

  it("counts the phones that have the token and the phones waited for apart", () => {
    const words = wordsWith({
      rolloutHave_one: "{{count}} von {{total}} hat ihn.",
      rolloutHave_other: "{{count}} von {{total}} haben ihn.",
      rolloutWaiting_one: "Warten auf {{names}}: es wird abgewiesen.",
      rolloutWaiting_other: "Warten auf {{names}}: sie werden abgewiesen.",
      rolloutHaveReplaced_one: "{{count}} von {{total}} hat den neuen.",
      rolloutHaveReplaced_other: "{{count}} von {{total}} haben den neuen.",
      rolloutWaitingReplaced_one: "Warten auf {{names}}: es fehlt.",
      rolloutWaitingReplaced_other: "Warten auf {{names}}: sie fehlen.",
    });
    const text = (version: number, have: number, waiting: string[]) =>
      accessRollout(
        { id: "r1", edgeTokenVersion: version },
        [...Array.from({ length: have }, () => phone({ edgeTokens: [{ endpointId: "r1", version }] })), ...waiting.map((displayName) => phone({ displayName, edgeTokens: [] }))],
        NOW.getTime(),
        words,
      ).text;
    expect(text(1, 2, ["A"])).toBe("2 von 3 haben ihn. Warten auf A: es wird abgewiesen.");
    expect(text(1, 1, ["A", "B"])).toBe("1 von 3 hat ihn. Warten auf A, B: sie werden abgewiesen.");
    expect(text(2, 2, ["A"])).toBe("2 von 3 haben den neuen. Warten auf A: es fehlt.");
    expect(text(2, 1, ["A", "B"])).toBe("1 von 3 hat den neuen. Warten auf A, B: sie fehlen.");
  });

  it("words a pairing error where it is shown, and keeps its own message in English", () => {
    const words = wordsWith({ codeIncomplete: "Unvollständig.", codeOtherMe: "Falsche App.", trustMismatch: "Falscher Schlüssel.", pairingUnreachable: "Nicht erreichbar.", localNetworkDenied: "Erlauben.", routesUnreachable: "Keine Route." });
    const incomplete = new PairingCodeError(PAIRING_CODE_INCOMPLETE);
    expect(incomplete.message).toBe("This pairing code is incomplete. Make a new code and copy all of it.");
    expect(pairingErrorMessage(incomplete, words)).toBe("Unvollständig.");
    expect(pairingErrorMessage(new PairingCodeError(PAIRING_CODE_OTHER_CLIENT.me), words)).toBe("Falsche App.");
    expect(new TrustError(IDENTITY_MISMATCH).message).toBe("The server signing key does not match the pairing code.");
    expect(pairingErrorMessage(new TrustError(IDENTITY_MISMATCH), words)).toBe("Falscher Schlüssel.");
    expect(pairingErrorMessage(new ApiError("As sent.", 400), words)).toBe("As sent.");
    expect(pairingFailure(new TransportError(null, ENGLISH), true, words)).toEqual({ message: "Nicht erreichbar.", settings: false });
    expect(pairingFailure(new TransportError(null, ENGLISH), false, words)).toEqual({ message: "Erlauben.", settings: true });
    expect(routeCheckError(new TransportError(null, ENGLISH), words)).toBe("Keine Route.");
    expect(routeCheckError(new TrustError(IDENTITY_MISMATCH), words)).toBe("Falscher Schlüssel.");
    expect(routeCheckError(incomplete, words)).toBe("Unvollständig.");
    expect(() => normalizeTvCode("nope")).toThrow("Enter the 6 letters and numbers the TV shows.");
    expect(wordsWith({ tvCodeInvalid: "Sechs Zeichen." }).t(TV_CODE_INVALID)).toBe("Sechs Zeichen.");
  });

  it("knows a message about the connection by its kind, not its sentence", () => {
    const words = wordsWith({ offlineStale: "Offline.", localNetworkOff: "Geräte in der Nähe ist aus." });
    const stale = companionOfflineGuard(ENGLISH).stale;
    expect(companionStaleMessage({ error: stale, errorKind: "stale" }, true, words)).toBe("Offline.");
    expect(companionStaleMessage({ error: stale, errorKind: "stale" }, false, words)).toBe("Geräte in der Nähe ist aus.");
    // The same sentence from anywhere else is shown as it came.
    expect(companionStaleMessage({ error: stale, errorKind: null }, false, words)).toBe(stale);
  });

  it("filters by what a device may do, whatever it is called", () => {
    const words = wordsWith({ accessFull: "Alles", accessRulesOnly: "Regeln" });
    const phones = [phone({ id: "a" }), phone({ id: "b", clientType: "agent", scope: "agent:full" }), phone({ id: "c", clientType: "agent", scope: "agent:rulesOnly" }), phone({ id: "d", scope: "robot:new" as PairedPhone["scope"] })];
    const { access } = deviceFilterChoices(phones, words);
    expect(access).toEqual(deviceFilterChoices(phones, ENGLISH).access);
    expect(access.map((each) => accessLabel(each, words))).toEqual(["Alles", "Regeln", "robot:new"]);
    expect(access.map((each) => phones.filter((device) => matchesDeviceFilter(device, { person: null, access: each })).map((device) => device.id))).toEqual([["a", "b"], ["c"], ["d"]]);
    expect(scopeLabel("agent:full", words)).toBe("Alles");
  });
});
