import { describe, expect, it } from "vitest";
import {
  connectionScreenCopy,
  RETRY_SECONDS,
  retryEvery,
  connectionAlert,
  connectionRoutesView,
  connectionHeadline,
  connectionRowDetail,
  gatewayLine,
  isHomeNetworkRoute,
  lastChangeLine,
  offlineNotice,
  securityRows,
  wayIn,
  wayRows,
  waysHeading,
  type ConnectionReader,
} from "@/lib/connection-ways";
import { ENGLISH } from "@/i18n/english";
import { routeLookupCopy } from "@/lib/settings-copy";
import type { ConnectionRoute, SyncStatus } from "@/lib/types";

const APP: ConnectionReader = { device: "This device", app: "app", retrySeconds: RETRY_SECONDS };
const ME: ConnectionReader = { device: "This iPhone", app: "me", retrySeconds: 60 };

const base: ConnectionRoute = {
  id: "r",
  url: "https://example.test",
  kind: "own",
  transport: "lan",
  trustMode: "system",
  spkiSha256: null,
  priority: 0,
  enabled: true,
  edgeAuth: "none",
  edgeTokenVersion: null,
};
const HOME: ConnectionRoute = { ...base, id: "home", url: "https://192.168.1.20:7003", trustMode: "pinned", spkiSha256: "p".repeat(43), priority: 1000 };
const QUICK: ConnectionRoute = { ...base, id: "quick", url: "https://calm-river-plaza.trycloudflare.com", kind: "quick", transport: "cloudflare" };
const AUTO: ConnectionRoute = { ...base, id: "auto", url: "https://familyfi.example.com", kind: "domain", transport: "cloudflare" };
const MINE: ConnectionRoute = { ...base, id: "mine", url: "https://home.example.com" };
const TAIL: ConnectionRoute = { ...base, id: "tail", url: "https://familyfi.tail1234.ts.net", transport: "tailscale" };
const ADV: ConnectionRoute = { ...base, id: "adv", url: "https://ff.example.com", transport: "cloudflare", edgeAuth: "serviceToken", edgeTokenVersion: 1 };

const sync = (over: Partial<SyncStatus> = {}): SyncStatus => ({
  revision: 1,
  connectionStatus: "ok",
  appPolicyCount: 0,
  failingCount: 0,
  issues: [],
  lastRun: { id: "r", status: "applied", requestedRevision: 1, appliedRevision: 1, startedAt: "2026-09-14T19:50:00Z", finishedAt: "2026-09-14T20:14:00Z", error: null },
  changes: [],
  checkupProblems: 0,
  ...over,
});

describe("ways in", () => {
  it("names Finding home as Settings › Household does", () => {
    expect(connectionScreenCopy(ENGLISH).findingHome).toBe(routeLookupCopy(ENGLISH).title);
  });

  it("names every route the way Pair Device and Settings › Household do", () => {
    expect([HOME, QUICK, AUTO, MINE, TAIL, ADV].map(wayIn)).toEqual(["home", "quick", "cloudflareAutomatic", "myDomain", "tailscale", "cloudflareAdvanced"]);
    // A lan route on a private address is on the home network too; a public one pinned to its own certificate is not mistaken for My domain.
    expect(isHomeNetworkRoute({ ...MINE, url: "https://192.168.1.30:8443" })).toBe(true);
    expect(isHomeNetworkRoute(MINE)).toBe(false);
    expect(isHomeNetworkRoute({ ...TAIL, trustMode: "pinned" })).toBe(false);
  });

  it("says which way in answered, and that a phone away moves home on Wi-Fi only when it holds a home route", () => {
    expect(connectionHeadline("connected", "home", true, APP, ENGLISH)).toEqual({ title: "Connected on home Wi-Fi", body: "This device reaches FamilyFi straight over your home network." });
    expect(connectionHeadline("connected", "quick", true, ME, ENGLISH)).toEqual({
      title: "Connected through Quick tunnel",
      body: "Away from home, this iPhone reaches FamilyFi through Cloudflare. On your home Wi-Fi, it switches to Home Wi-Fi within 15 minutes.",
    });
    expect(connectionHeadline("connected", "quick", false, APP, ENGLISH).body).toBe("Away from home, this device reaches FamilyFi through Cloudflare.");
    expect(connectionHeadline("connected", "tailscale", false, APP, ENGLISH).title).toBe("Connected through Tailscale");
    // A My domain route is a lan route, which a read never trades for Home Wi-Fi (tryLanFirst), so it promises no move.
    expect(connectionHeadline("connected", "myDomain", true, APP, ENGLISH).body).toBe("This device reaches FamilyFi at the address you publish yourself.");
    expect(connectionHeadline("connected", null, false, APP, ENGLISH)).toEqual({ title: "Connected", body: "This device reaches FamilyFi." });
    expect(connectionHeadline("trying", null, true, ME, ENGLISH)).toEqual({
      title: "Trying to reach FamilyFi",
      body: "None of the addresses below answered yet. This iPhone tries again every minute.",
    });
    expect(connectionHeadline("checking", null, true, APP, ENGLISH).title).toBe("Checking…");
  });

  it("says how often each app tries again, in its own words", () => {
    expect([10, 15, 60, 120].map((seconds) => retryEvery(seconds, ENGLISH))).toEqual(["every 10 seconds", "every 15 seconds", "every minute", "every 2 minutes"]);
  });

  it("gives the More and About row the way in use, or that it can't reach FamilyFi", () => {
    expect(connectionRowDetail("connected", "home", ENGLISH)).toBe("Home Wi-Fi");
    expect(connectionRowDetail("trying", "home", ENGLISH)).toBe("Can’t reach");
    expect(connectionRowDetail("checking", null, ENGLISH)).toBe("");
  });

  it("tells a tab what to expect while nothing answers, without alarm", () => {
    const notice = offlineNotice(true, APP, ENGLISH);
    expect(notice.title).toBe("Trying to reach FamilyFi");
    expect(notice.body).toBe("This device can’t reach your FamilyFi right now. It tries again by itself every 15 seconds.");
    expect(offlineNotice(true, { ...ME, retrySeconds: 10 }, ENGLISH).body).toContain("tries again by itself every 10 seconds");
    expect(notice.expect.map((line) => line.icon)).toEqual(["shield", "users", "house"]);
    expect(offlineNotice(false, APP, ENGLISH).expect.map((line) => line.icon)).toEqual(["shield", "users"]);
  });
});

describe("the note while nothing answers", () => {
  it("warns that a Quick tunnel may have moved, and how this device picks up the new address", () => {
    expect(connectionAlert([QUICK, HOME], APP, ENGLISH)).toEqual({
      tone: "warning",
      title: "FamilyFi may have a new address",
      body: "If FamilyFi restarted, its Quick tunnel address changed. Join your home Wi-Fi to pick up the new one.",
      guide: { label: "Set up Cloudflare on your domain", url: "https://github.com/nickberardi/familyfi/wiki/Remote-access-Cloudflare-Automatic" },
    });
    expect(connectionAlert([QUICK], APP, ENGLISH)?.body).toBe("If FamilyFi restarted, its Quick tunnel address changed. Pair this device again from Pair Device in FamilyFi on the web.");
  });

  it("sends FamilyFi Me to a parent, never to a guide", () => {
    expect(connectionAlert([QUICK, HOME], ME, ENGLISH)).toEqual({
      tone: "warning",
      title: "FamilyFi may have a new address",
      body: "Join your home Wi-Fi to pick it up. If it still can’t connect, ask a parent to check FamilyFi.",
      guide: null,
    });
    expect(connectionAlert([HOME], ME, ENGLISH)?.body).toBe("This iPhone reaches FamilyFi on home Wi-Fi only. A parent can turn on Remote access in FamilyFi on the web.");
  });

  it("says a device with no way in from outside reaches FamilyFi at home only, and says nothing for a lasting address", () => {
    expect(connectionAlert([HOME, { ...QUICK, enabled: false }], APP, ENGLISH)).toMatchObject({ tone: "info", title: null });
    expect(connectionAlert([AUTO, HOME], APP, ENGLISH)).toBeNull();
    expect(connectionAlert([QUICK, TAIL], APP, ENGLISH)).toBeNull();
    expect(connectionAlert([], APP, ENGLISH)).toBeNull();
  });
});

describe("the ways card", () => {
  it("lists each way in, marks the one in use, and ends with Finding home", () => {
    const rows = wayRows([HOME, QUICK], { state: "connected", activeId: "home", onWifi: true, lookup: true, lookedUp: null }, APP, ENGLISH);
    expect(rows.map((row) => [row.name, row.tag?.label ?? null, row.address])).toEqual([
      ["Home Wi-Fi", "In use", "192.168.1.20:7003"],
      ["Quick tunnel", null, "calm-river-plaza.trycloudflare.com"],
      ["Finding home", "On", null],
    ]);
    expect(rows[0]!.body).toBe("Used on your home Wi-Fi. This device talks to FamilyFi without leaving home.");
    expect(rows[2]!.body).toBe("If no address answers, this device asks FamilyFi’s lookup service for the new one. It only uses an address that comes from your FamilyFi.");
    expect(waysHeading("connected", APP, ENGLISH).title).toBe("How this device reaches FamilyFi");
    expect(waysHeading("connected", ME, ENGLISH).body).toBe("A parent changes these in FamilyFi on the web.");
  });

  it("says what each way did while nothing answers: home only away from Wi-Fi, no answer, and the lookup's result", () => {
    const rows = wayRows([HOME, QUICK], { state: "trying", activeId: "home", onWifi: false, lookup: true, lookedUp: "nothing" }, ME, ENGLISH);
    expect(rows.map((row) => [row.tag?.label, row.tag?.tone])).toEqual([
      ["Home only", "neutral"],
      ["No answer", "neutral"],
      ["No new address", "neutral"],
    ]);
    expect(rows[0]!.body).toBe("Used on your home Wi-Fi. It doesn’t answer away from home.");
    expect(rows[2]!.body).toBe("This iPhone asked FamilyFi’s lookup service. It has nothing newer yet.");
    expect(waysHeading("trying", ME, ENGLISH)).toEqual({ title: "What this iPhone tried", body: "In the order it tries them." });
    // On Wi-Fi the home route was tried too.
    expect(wayRows([HOME], { state: "trying", activeId: null, onWifi: true, lookup: false, lookedUp: null }, APP, ENGLISH)[0]!.tag?.label).toBe("No answer");
  });

  it("describes Cloudflare Access, turned-off addresses and Finding home off", () => {
    const rows = wayRows([ADV, { ...QUICK, enabled: false }], { state: "connected", activeId: "adv", onWifi: true, lookup: false, lookedUp: null }, APP, ENGLISH);
    expect(rows[0]!.body).toBe("Used away from home, through your own Cloudflare Tunnel. Cloudflare Access checks this device’s token before letting it in.");
    expect(rows[1]).toMatchObject({ tag: { label: "Off", tone: "neutral" }, body: "FamilyFi doesn’t use this address now." });
    expect(rows[2]).toMatchObject({ tag: { label: "Off" }, body: "If the address changes, this device pairs again. Turn on Finding home in Settings › Household on the web." });
    const home = wayRows([HOME], { state: "connected", activeId: "home", onWifi: true, lookup: false, lookedUp: null }, ME, ENGLISH);
    expect(home[1]!.body).toBe("If the address changes, this iPhone picks up the new one on home Wi-Fi. A parent can turn on Finding home in FamilyFi on the web.");
  });
});

describe("FamilyFi and the gateway", () => {
  /** When FamilyFi last reached the gateway, as GET /api/v1/connection says. */
  const REACHED = "2026-09-14T20:14:00Z";

  it("names the gateway's state plainly, and only what was last reported while this device can't ask", () => {
    expect(gatewayLine({ connectionStatus: "connected", connectionError: null }, REACHED, "connected", "UTC", ENGLISH)).toEqual({ label: "Connected", detail: null, tone: "on" });
    expect(gatewayLine({ connectionStatus: "error", connectionError: "The API key was refused." }, REACHED, "connected", "UTC", ENGLISH)).toEqual({
      label: "Can’t reach your gateway",
      detail: "The API key was refused.",
      tone: "danger",
    });
    expect(gatewayLine({ connectionStatus: "unconfigured", connectionError: null }, null, "connected", "UTC", ENGLISH).label).toBe("Not set up");
    expect(gatewayLine({ connectionStatus: "connected", connectionError: null }, REACHED, "trying", "UTC", ENGLISH)).toEqual({
      label: "Unknown",
      detail: "Last reported at Sep 14, 8:14 PM: Connected",
      tone: "muted",
    });
    expect(gatewayLine(null, null, "trying", "UTC", ENGLISH)).toEqual({ label: "Unknown", detail: null, tone: "muted" });
    expect(gatewayLine({ connectionStatus: "connected", connectionError: null }, null, "trying", "UTC", ENGLISH).detail).toBe("Last reported: Connected");
  });

  it("shows the last change and how it landed", () => {
    expect(lastChangeLine(null, "UTC", ENGLISH)).toEqual({ label: "Nothing yet", detail: "Pause or resume something and it shows here.", tone: "muted" });
    const applied = sync({ changes: [{ id: "c", revision: 1, appliedRevision: 1, status: "applied", scope: "pause", deviceMac: null, error: null, updatedAt: "2026-09-14T20:14:00Z" }] });
    expect(lastChangeLine(applied, "UTC", ENGLISH)).toEqual({ label: "Applied", detail: "Pause all internet · Sep 14, 8:14 PM", tone: "on" });
    const failed = sync({ changes: [{ id: "c", revision: 1, appliedRevision: null, status: "failed", scope: "pause", deviceMac: null, error: "UniFi timed out", updatedAt: "2026-09-14T20:14:00Z" }] });
    expect(lastChangeLine(failed, "UTC", ENGLISH)).toMatchObject({ label: "Failed", detail: "UniFi timed out", tone: "danger" });
  });
});

describe("security details", () => {
  it("lists who the device acts as, the household's key and how each way in is trusted", () => {
    expect(securityRows({ signedInAs: "Sam", keyFingerprint: "f".repeat(43), routes: [HOME, QUICK, { ...TAIL, enabled: false }] }, APP, ENGLISH)).toEqual([
      { id: "signed-in", label: "Signed in as", detail: null, value: "Sam" },
      { id: "key", label: "Your FamilyFi’s key", detail: "This device checks that each address list comes from your FamilyFi.", value: "ffffff…ffffff" },
      { id: "home", label: "Home Wi-Fi certificate", detail: "Pinned when this device paired.", value: "pppppp…pppppp" },
      { id: "quick", label: "Quick tunnel certificate", detail: "Checked by the system.", value: null },
    ]);
  });
});

describe("the ways in as listed", () => {
  const OFF: ConnectionRoute = { ...QUICK, id: "old", enabled: false };
  it("orders them as a request tries them, then the ones turned off, and names the way in use", () => {
    expect(connectionRoutesView([OFF, QUICK, HOME], "home", { kind: "wifi" })).toMatchObject({ way: "home", hasHome: true, onWifi: true, activeId: "home" });
    expect(connectionRoutesView([OFF, QUICK, HOME], "home", { kind: "wifi" }).routes.map((route) => route.id)).toEqual(["home", "quick", "old"]);
    // On cellular the home route goes last.
    expect(connectionRoutesView([OFF, QUICK, HOME], null, { kind: "cellular" }).routes.map((route) => route.id)).toEqual(["quick", "home", "old"]);
    expect(connectionRoutesView([QUICK], null, null)).toMatchObject({ way: null, hasHome: false, onWifi: false });
  });
});
