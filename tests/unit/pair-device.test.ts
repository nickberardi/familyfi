import { describe, expect, it } from "vitest";
import { ENGLISH } from "@/i18n/english";
import { accessLabel } from "@/lib/agent-prompt";
import {
  APP_STORE_URL,
  TESTFLIGHT_URL,
  appStoresFor,
  childPhonesCopy,
  ME_TESTFLIGHT_URL,
  isPreReleaseVersion,
  meAppStoresFor,
  storeReleaseFor,
  ME_APP_STORE_URL,
  mePageCopy,
  pairCopy,
  playBeta,
  canRepair,
  childPhoneName,
  childPhonesOf,
  defaultPairingAccount,
  inviteChildPhone,
  invitePhone,
  isApp,
  isAppControls,
  mePhones,
  agentList,
  removeEachRevoked,
  pairConnect,
  pairConnectLink,
  pairedHereLabel,
  pairDeviceList,
  pairingAccounts,
  pairingChildGroups,
  pairingExpired,
  pairingSheetCopy,
  quickTunnelNote,
  phoneLines,
  publishedRoute,
  removeAllConfirm,
  removeConfirm,
  removePhone,
  removeRevokedPhones,
  revokeConfirm,
  revokePhone,
  revokedToggleLabel,
  splitPhones,
  deviceFilterChoices,
  devicePerson,
  matchesDeviceFilter,
} from "@/lib/pair-device";
import type { Account, ConnectionRoute, Group, PairedPhone } from "@/lib/types";

const phone = (over: Partial<PairedPhone> = {}): PairedPhone => ({
  id: "p1",
  displayName: "A phone",
  clientType: "app",
  scope: "app:full",
  actsAs: { username: "admin", displayName: "An adult" },
  parentDeviceId: null,
  enrolledAt: "2026-09-01T12:00:00Z",
  lastSeenAt: "2026-09-14T19:58:00Z",
  revokedAt: null,
  pairedVia: { endpointId: "r1", url: "https://home.example", transport: "lan" },
  edgeTokens: [],
  sessions: [],
  ...over,
});

describe("pair device", () => {
  it("reads a link into one of Pair Device's connection flows, and ignores anything else", () => {
    expect(["device", "agent", "home-assistant", "watch", "", undefined, ["agent"]].map((value) => pairConnect(value as never))).toEqual(["device", "agent", "home-assistant", null, null, null, "agent"]);
    expect(pairConnectLink("home-assistant")).toBe("/pair?connect=home-assistant");
    expect(pairConnectLink("device")).toBe("/pair?connect=device");
    // Connect an agent is on Pair Agent.
    expect(pairConnectLink("agent")).toBe("/pair-agent?connect=agent");
  });

  it("shows both store badges, linking only to a store that has a link", () => {
    for (const release of ["pre-release", "full"] as const) {
      const stores = appStoresFor(release);
      expect(stores.map((store) => ENGLISH.t(store.label))).toEqual(["Download on the App Store", "Get it on Google Play"]);
      expect(stores.every((store) => store.url === null || store.url.startsWith("https://"))).toBe(true);
    }
  });

  it("opens TestFlight for a pre-release and the App Store listing for a full release", () => {
    const apple = (release: Parameters<typeof appStoresFor>[0]) => appStoresFor(release).find((store) => store.id === "apple")?.url;
    expect(apple("pre-release")).toBe(TESTFLIGHT_URL);
    expect(apple("full")).toBe(APP_STORE_URL);
    expect(APP_STORE_URL).toBe("https://apps.apple.com/app/id6819889209");
  });

  it("calls an odd minor since 2.0 a pre-release, and everything else a full release", () => {
    expect(["2.1.0", "2.3.1", "v2.3.0", "3.5.12", "2.3.0-rc.1", "2.3"].map(isPreReleaseVersion)).toEqual([true, true, true, true, true, true]);
    expect(["2.2.7", "2.4.0", "v2.2.6", "3.0.0", "1.3.0", "0.43.1", "2.2", "2.31x", "", "next", null, undefined].map(isPreReleaseVersion)).toEqual([false, false, false, false, false, false, false, false, false, false, false, false]);
    expect(storeReleaseFor("2.3.1")).toBe("pre-release");
    expect(storeReleaseFor("2.2.7")).toBe("full");
  });

  it("opens Google Play's closed beta steps, each linked over HTTPS", () => {
    expect(appStoresFor("full").filter((store) => "steps" in store && store.steps).map((store) => store.id)).toEqual(["google"]);
    expect(playBeta(ENGLISH).steps.map((step) => step.text)).toEqual(["Sign in to the Google account you use on your Android phone", "Join the beta group", "Become a tester", "Install FamilyFi from Google Play"]);
    expect(playBeta(ENGLISH).steps.every((step) => step.url.startsWith("https://"))).toBe(true);
  });

  it("splits active phones from revoked ones, keeping the API's order", () => {
    const { active, revoked } = splitPhones([phone({ id: "a" }), phone({ id: "b", revokedAt: "2026-09-10T00:00:00Z" }), phone({ id: "c" })]);
    expect(active.map((item) => item.id)).toEqual(["a", "c"]);
    expect(revoked.map((item) => item.id)).toEqual(["b"]);
  });

  it("pairs only through the published, enabled route", () => {
    const routes = [{ id: "r1", enabled: true }, { id: "r2", enabled: false }] as ConnectionRoute[];
    expect(publishedRoute({ endpointId: "r1" }, routes)?.id).toBe("r1");
    expect(publishedRoute({ endpointId: "r2" }, routes)).toBeNull();
    expect(publishedRoute(null, routes)).toBeNull();
    expect(publishedRoute({ endpointId: "r1" }, null)).toBeNull();
  });

  it("asks before revoking or removing, in the web's words", () => {
    expect(revokeConfirm(phone(), ENGLISH)).toMatchObject({ title: "Revoke A phone?", message: "It is signed out now and must be paired again. Its shortcuts and system controls, and any Watch, phone or agent it paired, stop working too." });
    expect(revokeConfirm(phone({ clientType: "app-watch", displayName: "A Watch" }), ENGLISH)).toMatchObject({ title: "Revoke A Watch?", message: "It is signed out now and must be paired again." });
    expect(removeConfirm(phone(), ENGLISH)).toMatchObject({ title: "Remove A phone from the list?", message: "This can't be undone; setup would be needed again." });
    expect(removeAllConfirm(3, ENGLISH)).toMatchObject({ title: "Remove all 3 revoked devices from the list?", message: "This can't be undone." });
    expect(ENGLISH.t("connect.showAllDevices", { count: 12 })).toBe("Show all 12 devices");
    expect(revokedToggleLabel(false, 2, ENGLISH)).toBe("Show revoked (2)");
    expect(revokedToggleLabel(true, 2, ENGLISH)).toBe("Hide revoked (2)");
  });

  it("describes every device the same way: access, how it reaches home, and its dates", () => {
    const now = new Date("2026-09-14T20:00:00Z");
    const session = (id: string, expiresAt: string) => ({ id, username: "admin", expiresAt, createdAt: "2026-09-14T12:00:00Z" });
    const lines = phoneLines(phone({ actsAs: { username: "admin", displayName: "An adult" }, sessions: [session("s2", "2026-12-14T12:00:00Z"), session("s1", "2026-10-14T12:00:00Z")] }), now, undefined, ENGLISH);
    expect(lines.tags.map((tag) => tag.label)).toEqual(["Full access", "An adult"]);
    expect(lines.tags[1].name).toBe("Acts as An adult");
    expect(lines.access).toBe("Last seen 2m ago");
    expect(lines.via).toEqual({ url: "https://home.example", transport: "My domain" });
    // The sign-in that ends first is the one that matters.
    expect(lines.dates).toMatch(/^Paired .+ · expires Oct 1[45], 2026$/);
    expect(lines.expired).toBe(false);
    expect(phoneLines(phone({ lastSeenAt: null }), now, undefined, ENGLISH).access).toBe("Last seen never");
    const revoked = phoneLines(phone({ revokedAt: "2026-09-10T00:00:00Z" }), now, undefined, ENGLISH);
    expect(revoked.access).toMatch(/^Revoked /);
    expect(revoked.expired).toBe(false);
    expect(phoneLines(phone(), now, undefined, ENGLISH)).toMatchObject({ dates: expect.not.stringContaining("expires"), expired: true });
    // An expired phone is re-paired in place; Watches and agents, which have no Re-pair, pair again.
    expect(pairCopy(ENGLISH).expired).toBe("Expired. Re-pair it to sign it in again.");
    expect(pairCopy(ENGLISH).expiredPairAgain).toBe("Expired. Revoke it and pair again.");
    expect(phoneLines(phone({ pairedVia: null }), now, undefined, ENGLISH).origin).toBe("via a route that was removed");
  });

  it("tags an app with whether it gets alerts", () => {
    const now = new Date("2026-09-14T20:00:00Z");
    const labels = (alerts: boolean | undefined, revokedAt: string | null = null) => phoneLines(phone({ alerts, revokedAt }), now, undefined, ENGLISH).tags.map((tag) => tag.label);
    expect(labels(true)).toEqual(["Full access", "An adult", "Alerts on"]);
    expect(labels(false)).toEqual(["Full access", "An adult", "Alerts off"]);
    // Watches, Siri's sign-in and agents have no alerts field, and a revoked phone says nothing of them.
    expect(labels(undefined)).toEqual(["Full access", "An adult"]);
    expect(labels(true, "2026-09-10T00:00:00Z")).toEqual(["Full access", "An adult"]);
    // Alerts on are green and off yellow; full access green, rules only blue, read only red; the adult grey.
    const tones = (over: Partial<PairedPhone>) => phoneLines(phone(over), now, undefined, ENGLISH).tags.map((tag) => tag.tone);
    expect(tones({ alerts: true })).toEqual(["green", "neutral", "green"]);
    expect(tones({ alerts: false })).toEqual(["green", "neutral", "yellow"]);
    expect(tones({ scope: "app:rulesOnly" })[0]).toBe("blue");
    expect(tones({ scope: "agent:readOnly" })[0]).toBe("red");
  });

  it("offers Re-pair on any phone, active or revoked, but not the one showing the list", () => {
    expect(canRepair(phone(), { canPair: true })).toBe(true);
    expect(canRepair(phone({ revokedAt: "2026-09-10T00:00:00Z" }), { canPair: true })).toBe(true);
    expect(canRepair(phone(), { canPair: true, selfId: phone().id })).toBe(false);
    expect(canRepair(phone(), { canPair: true, selfId: "another-phone" })).toBe(true);
    expect(canRepair(phone(), { canPair: false })).toBe(false);
    expect(canRepair(phone({ clientType: "app-watch" }), { canPair: true })).toBe(false);
    expect(canRepair(phone({ clientType: "agent" }), { canPair: true })).toBe(false);
    // An app's own Siri and shortcuts sign-in is the app client too, and is never re-paired.
    expect(canRepair(phone({ clientType: "app-controls", scope: "app:rulesOnly" }), { canPair: true })).toBe(false);
  });

  it("tells an app from its Siri and shortcuts by client type", () => {
    expect(isApp(phone())).toBe(true);
    expect(isApp(phone({ clientType: "app-controls", scope: "app:rulesOnly" }))).toBe(false);
    expect(isApp(phone({ clientType: "app-watch", scope: "app:rulesOnly" }))).toBe(false);
    expect(isAppControls(phone({ clientType: "app-controls", scope: "app:rulesOnly" }))).toBe(true);
    expect(isAppControls(phone())).toBe(false);
    expect(isAppControls(phone({ clientType: "app-watch", scope: "app:rulesOnly" }))).toBe(false);
    expect(revokeConfirm(phone({ clientType: "app-controls", scope: "app:rulesOnly", displayName: "Siri and Shortcuts on A phone" }), ENGLISH)).toMatchObject({
      title: "Revoke Siri and Shortcuts on A phone?",
      message: "They stop working now, until you next open FamilyFi on that device. The app itself stays paired.",
    });
    expect(removeConfirm(phone({ clientType: "app-controls", scope: "app:rulesOnly" }), ENGLISH).message).toBe("This can't be undone.");
  });

  it("invites a phone as the app", async () => {
    const sent: unknown[] = [];
    const server = (async (path: string, init: { body: unknown }) => {
      sent.push([path, init.body]);
      return { invite: { id: "i" } };
    }) as never;
    await invitePhone(server, { endpointId: "r1", displayName: "iPhone" });
    expect(sent).toEqual([["/api/v1/paired/invites", { clientType: "app", endpointId: "r1", displayName: "iPhone" }]]);
  });

  it("says how devices find a Quick tunnel's new address, and when they must pair again", () => {
    expect(quickTunnelNote({ routeLookup: true, home: true }, ENGLISH)).toContain("Devices find the new one through FamilyFi's lookup service or on home Wi-Fi.");
    expect(quickTunnelNote({ routeLookup: undefined, home: false }, ENGLISH)).toContain("Devices find the new one through FamilyFi's lookup service.");
    expect(quickTunnelNote({ routeLookup: false, home: true }, ENGLISH)).toContain("so devices find the new one. Until then they pick it up on home Wi-Fi.");
    expect(quickTunnelNote({ routeLookup: false, home: false }, ENGLISH)).toContain("Until then they must be paired again after a restart.");
    expect(quickTunnelNote({ routeLookup: false, home: false }, ENGLISH)).not.toContain(";");
  });

  it("titles each step of the pairing sheet", () => {
    expect(pairingSheetCopy(undefined, ENGLISH).name.title).toBe("Pair a device");
    expect(pairingSheetCopy({ replacing: { displayName: "Old phone" } }, ENGLISH).name.title).toBe("Re-pair Old phone");
    expect(pairingSheetCopy({ replacing: { displayName: "Old phone" } }, ENGLISH).name.sub).toBe(
      "Makes a new single-use code for this device. Its old pairing keeps working until the code is used, then is signed out and removed, and its Watch moves to the new pairing.",
    );
    expect(pairingSheetCopy(undefined, ENGLISH).code.title).toBe("Scan with the FamilyFi app");
    expect(pairingSheetCopy(undefined, ENGLISH).name.sub).toBe("Makes a single-use code that pairs one device and signs it in as the adult you choose. It expires in five minutes.");
    expect(pairingSheetCopy({ claimed: true, claimedName: "New phone" }, ENGLISH).code).toEqual({ title: "Device paired", sub: "New phone is paired and signed in." });
    expect(pairingSheetCopy({ claimed: true, replacing: { displayName: "Old" } }, ENGLISH).code.sub).toBe("The device is paired and signed in; its old entry is gone.");
  });

  it("says a device pairing over the home route must be on home Wi-Fi", () => {
    expect(pairingSheetCopy({ home: true }, ENGLISH).routeNote).toBe("The device must be on home Wi-Fi while it pairs. Turn on Remote access so it reaches home from anywhere.");
    expect(pairingSheetCopy({ home: true, child: true }, ENGLISH).routeNote).toMatch(/^The phone must be on home Wi-Fi/);
    expect(pairingSheetCopy(undefined, ENGLISH).routeNote).toBe("The device must reach this address while it pairs. Change it under Remote access.");
  });

  it("speaks of any phone, not only an iPhone, since the app runs on Android too", () => {
    expect(pairCopy(ENGLISH).sub).not.toContain("iPhone");
    expect(pairingSheetCopy(undefined, ENGLISH).defaultName).not.toContain("iPhone");
  });

  it("expires a code at its time, or when the server says so", () => {
    const issued = { expiresAt: "2026-09-14T20:05:00Z" };
    const at = (iso: string) => new Date(iso).getTime();
    expect(pairingExpired(null, null, at("2026-09-14T20:00:00Z"))).toBe(false);
    expect(pairingExpired(issued, null, at("2026-09-14T20:00:00Z"))).toBe(false);
    expect(pairingExpired(issued, null, at("2026-09-14T20:05:00Z"))).toBe(true);
    expect(pairingExpired(issued, { status: "expired" }, at("2026-09-14T20:00:00Z"))).toBe(true);
  });

  it("revokes and removes phones at their routes", async () => {
    const sent: { path: string; init?: { method?: string } }[] = [];
    const send = async <T,>(path: string, init?: { method?: string }) => {
      sent.push({ path, init });
      return {} as T;
    };
    await revokePhone(send, { id: "p1" });
    await removePhone(send, { id: "p1" });
    await removeRevokedPhones(send);
    expect(sent).toEqual([
      { path: "/api/v1/paired/devices/p1", init: { method: "DELETE" } },
      { path: "/api/v1/paired/devices/p1?remove=true", init: { method: "DELETE" } },
      { path: "/api/v1/paired/devices?status=revoked", init: { method: "DELETE" } },
    ]);
  });

  it("names a device's scope, the adult it acts as, and where it came from", () => {
    expect(phoneLines(phone({ actsAs: null }), undefined, undefined, ENGLISH).tags.map((tag) => tag.label)).toEqual(["Full access"]);
    const agent = phone({ clientType: "agent", scope: "agent:readOnly", pairedVia: null, actsAs: { username: "admin", displayName: "An adult" } });
    expect(phoneLines(agent, undefined, undefined, ENGLISH).tags.map((tag) => tag.label)).toEqual(["Read only", "An adult"]);
    expect(phoneLines(agent, undefined, undefined, ENGLISH).origin).toBe("On the home network");
    const watch = phone({ clientType: "app-watch", scope: "app:rulesOnly", pairedVia: null });
    expect(phoneLines(watch, undefined, undefined, ENGLISH).origin).toBe("Paired automatically from an iPhone");
    expect(phoneLines(watch, new Date(), "Kitchen iPhone", ENGLISH).origin).toBe("Paired automatically from Kitchen iPhone");
  });

  it("names the phone a phone or agent was paired from, which revoking takes it with", () => {
    const paired = phone({ clientType: "agent", scope: "agent:readOnly", pairedVia: null });
    expect(phoneLines(paired, new Date(), "Kitchen iPhone", ENGLISH).dates).toMatch(/^Paired .+ from Kitchen iPhone/);
    expect(phoneLines(paired, undefined, undefined, ENGLISH).dates).not.toContain(" from ");
    const watch = phone({ clientType: "app-watch", scope: "app:rulesOnly", pairedVia: null });
    expect(phoneLines(watch, new Date(), "Kitchen iPhone", ENGLISH).dates).not.toContain(" from ");
    const controls = phone({ clientType: "app-controls", scope: "app:rulesOnly", pairedVia: null });
    expect(phoneLines(controls, new Date(), "Kitchen iPhone", ENGLISH).origin).toBe("Set up automatically by Kitchen iPhone");
    expect(phoneLines(controls, undefined, undefined, ENGLISH).origin).toBe("Set up automatically by the FamilyFi app");
    expect(phoneLines(controls, new Date(), "Kitchen iPhone", ENGLISH).dates).not.toContain(" from ");
  });

  it("offers a phone only personal administrators to sign in as, the one signed in here first", () => {
    const account = (over: Partial<Account>): Account => ({
      id: "a1", username: "admin", displayName: "An adult", kind: "personal", isAdmin: true, groupId: null, recovery: false, ...over,
    });
    const accounts = [
      account({ id: "member", username: "member", isAdmin: false }),
      account({ id: "recovery", username: "recovery", kind: "recovery", isAdmin: false, recovery: true }),
      account({ id: "admin", username: "admin" }),
    ];
    // No device acts as the recovery admin, even when it is the one signed in here.
    expect(pairingAccounts(accounts).map((each) => each.id)).toEqual(["admin"]);
    expect(defaultPairingAccount(accounts, "admin")).toBe("admin");
    expect(defaultPairingAccount(accounts, "member")).toBe("admin");
    expect(defaultPairingAccount(accounts, "recovery")).toBe("admin");
    expect(defaultPairingAccount([], "admin")).toBe("");
  });
});

describe("with no route to pair over", () => {
  // The app has no In-home access or remote access setting, so its wording sends the household to the web.
  it("tells the app where on the web to set one up, and keeps the web's own wording", () => {
    const app = [pairCopy(ENGLISH).remoteFirstOnWeb, pairCopy(ENGLISH).remoteFirstPhonesOnWeb, childPhonesCopy(ENGLISH).remoteFirstOnWeb];
    for (const words of app) {
      expect(words).toMatch(/^In FamilyFi on the web, save an In-home access address in Settings › Household, or turn on remote access under Pair Device\. Then pair /);
    }
    expect(pairCopy(ENGLISH).remoteFirstOnWeb).toContain("Agents connect over the home network.");
    expect(pairCopy(ENGLISH).remoteFirstPhonesOnWeb).not.toContain("Agents");
    expect(childPhonesCopy(ENGLISH).remoteFirstOnWeb).toMatch(/Then pair FamilyFi Me\.$/);
    expect(pairCopy(ENGLISH).remoteFirst).toBe("Save an In-home access address in Settings › Household, or turn on remote access, then pair a device. Agents connect over the home network.");
    expect(pairCopy(ENGLISH).remoteFirstPhones).toBe("Save an In-home access address in Settings › Household, or turn on remote access, then pair a device.");
    expect(childPhonesCopy(ENGLISH).remoteFirst).toBe("Save an In-home access address in Settings › Household, or turn on remote access under Pair Device, then pair FamilyFi Me.");
  });
});

describe("FamilyFi Me on a child's phone", () => {
  const child = (over: Partial<PairedPhone> = {}) =>
    phone({ id: "m1", displayName: "Emma's phone", clientType: "me", scope: "me:askOnly", actsAs: null, person: { id: "g1", name: "Emma" }, ...over });

  it("is tagged for its family member, never as an account", () => {
    const { tags } = phoneLines(child(), new Date("2026-09-15T12:00:00Z"), undefined, ENGLISH);
    expect(tags).toEqual([
      { label: "Asks only", name: "Asks only", tone: "neutral" },
      { label: "For Emma", name: "For Emma", tone: "neutral" },
    ]);
  });

  it("says whether Screen Time is on, once the phone has said, and that it isn't checking in", () => {
    const now = new Date("2026-09-15T12:00:00Z");
    const recent = { lastSeenAt: "2026-09-15T11:00:00Z" };
    const tagsOf = (over: Partial<PairedPhone>) => phoneLines(child({ ...recent, ...over }), now, undefined, ENGLISH).tags.slice(2);
    expect(tagsOf({})).toEqual([]);
    expect(tagsOf({ protection: "on" })).toEqual([{ label: "Screen Time on", name: "Screen Time on", tone: "green" }]);
    expect(tagsOf({ protection: "removed" })).toEqual([{ label: "Screen Time off", name: "Screen Time off", tone: "red" }]);
    expect(tagsOf({ protection: "notAllowed" })).toEqual([{ label: "Screen Time off", name: "Screen Time off", tone: "red" }]);
    // A value this client doesn't know says nothing.
    expect(tagsOf({ protection: "paused" })).toEqual([]);
    expect(tagsOf({ protection: "on", lastSeenAt: "2026-09-14T11:59:00Z" })).toEqual([
      { label: "Screen Time on", name: "Screen Time on", tone: "green" },
      { label: "Not checking in", name: "Not checking in", tone: "yellow" },
    ]);
    // A revoked phone says neither.
    expect(tagsOf({ protection: "on", lastSeenAt: "2026-09-01T00:00:00Z", revokedAt: "2026-09-10T00:00:00Z" })).toEqual([]);
  });

  it("lists a family member's own phones that are still paired", () => {
    const phones = [child(), child({ id: "m2", revokedAt: "2026-09-10T12:00:00Z" }), child({ id: "m3", person: { id: "g2", name: "Max" } }), phone()];
    expect(childPhonesOf(phones, "g1").map((item) => item.id)).toEqual(["m1"]);
  });

  it("leaves FamilyFi Me phones still paired off Pair Device, and keeps revoked ones there to remove", () => {
    const phones = [child(), child({ id: "m2", revokedAt: "2026-09-10T12:00:00Z" }), phone()];
    expect(pairDeviceList(phones).map((item) => item.id)).toEqual(["m2", "p1"]);
  });

  it("leaves agents to Pair Agent on the web, active or revoked, and keeps them in the app's one list", () => {
    const agent = phone({ id: "a1", clientType: "agent", scope: "agent:full" });
    const gone = phone({ id: "a2", clientType: "agent", scope: "agent:readOnly", revokedAt: "2026-09-10T12:00:00Z" });
    const homeAssistant = phone({ id: "h1", clientType: "home-assistant", scope: "home-assistant:full" });
    const phones = [agent, gone, homeAssistant, phone()];
    expect(pairDeviceList(phones).map((item) => item.id)).toEqual(["a1", "a2", "h1", "p1"]);
    // Home Assistant is a device: it stays on Pair Device.
    expect(pairDeviceList(phones, { agents: false }).map((item) => item.id)).toEqual(["h1", "p1"]);
    expect(agentList(phones).map((item) => item.id)).toEqual(["a1", "a2"]);
  });

  it("removes only the revoked devices a list shows, one at a time", async () => {
    const removed: string[] = [];
    const send = async <T,>(path: string, init?: { method?: string }) => {
      removed.push(`${init?.method} ${path}`);
      return undefined as T;
    };
    const phones = [phone({ id: "a1", clientType: "agent" }), phone({ id: "a2", clientType: "agent", revokedAt: "2026-09-10T12:00:00Z" }), phone({ id: "p2", revokedAt: "2026-09-10T12:00:00Z" })];
    await removeEachRevoked(send, agentList(phones));
    expect(removed).toEqual(["DELETE /api/v1/paired/devices/a2?remove=true"]);
  });

  it("lists only the FamilyFi Me phones still paired on Pair FamilyFi Me", () => {
    const phones = [child(), child({ id: "m2", revokedAt: "2026-09-10T12:00:00Z" }), child({ id: "m4", person: { id: "a1", name: "Nick" } }), phone()];
    expect(mePhones(phones).map((item) => item.id)).toEqual(["m1", "m4"]);
  });

  it("says how many devices paired through a route are on FamilyFi Me", () => {
    expect(pairedHereLabel(0, 0, ENGLISH)).toBe("");
    expect(pairedHereLabel(3, 0, ENGLISH)).toBe(" · 3 devices paired here");
    expect(pairedHereLabel(2, 2, ENGLISH)).toBe(" · 2 devices paired here, all on FamilyFi Me");
    expect(pairedHereLabel(1, 1, ENGLISH)).toBe(" · 1 device paired here, on FamilyFi Me");
    expect(pairedHereLabel(3, 1, ENGLISH)).toBe(" · 3 devices paired here, 1 on FamilyFi Me");
  });

  it("points FamilyFi Me's App Store badge at its listing on a full release, with Google Play coming", () => {
    expect(meAppStoresFor("full").map((store) => store.url)).toEqual([ME_APP_STORE_URL, null]);
    expect(ME_APP_STORE_URL).toBe("https://apps.apple.com/app/id6836159703");
  });

  it("points FamilyFi Me's badge at its TestFlight link on a pre-release, or its listing while it has none", () => {
    expect(meAppStoresFor("pre-release")[0].url).toBe(ME_TESTFLIGHT_URL ?? ME_APP_STORE_URL);
  });

  it("never says child or children on Pair FamilyFi Me", () => {
    const words = [...Object.values(mePageCopy(ENGLISH)), ...Object.values(pairingSheetCopy({ child: true }, ENGLISH)).flatMap((value) => (typeof value === "string" ? [value] : Object.values(value)))];
    expect(words.filter((word) => /\bchild(ren)?\b|\bkids?\b/i.test(word))).toEqual([]);
  });

  it("is paired for a family member, named for them until someone renames it", () => {
    const groups = [
      { id: "a1", kind: "family", name: "Nick", familyRole: "adult" },
      { id: "t2", kind: "family", name: "Betsy", familyRole: "teen" },
      { id: "g1", kind: "family", name: "Emma", familyRole: "child" },
      { id: "t1", kind: "things", name: "TV" },
    ] as Group[];
    // Children, then teens, then adults: the first is who a phone is most likely for.
    expect(pairingChildGroups(groups).map((group) => group.id)).toEqual(["g1", "t2", "a1"]);
    expect(childPhoneName({ name: "Emma" }, ENGLISH)).toBe("Emma's phone");
    expect(childPhoneName(undefined, ENGLISH)).toBe("Phone");
  });

  it("says what the code is for at each step", () => {
    const copy = pairingSheetCopy({ child: true }, ENGLISH);
    expect(copy.name.title).toBe(pairCopy(ENGLISH).pairMe);
    expect(copy.code.title).toBe("Scan with FamilyFi Me");
    expect(copy.phone).toBe("Phone name");
    expect(pairingSheetCopy({ child: true, claimed: true, claimedName: "Emma's phone" }, ENGLISH).code).toEqual({ title: "Phone paired", sub: "Emma's phone is paired. If it has downtime or app limits, add FamilyFi Me to its always allowed apps so they can still ask you for more time." });
    expect(childPhonesCopy(ENGLISH).empty("Emma")).toBe("Pair FamilyFi Me on Emma's phone so they can see their rules and ask you for more time.");
  });

  it("says what revoking takes from the child", () => {
    expect(revokeConfirm(child(), ENGLISH).message).toBe("FamilyFi Me on it signs out now and can't show Emma's rules or ask for more time until it is paired again. Its Watch, if it has one, signs out too.");
    expect(revokeConfirm({ ...child(), clientType: "me-watch", displayName: "Watch" }, ENGLISH).message).toBe("FamilyFi Me on it signs out now and can't show Emma's rules or ask for more time until FamilyFi Me is next opened on Emma's phone. The phone stays paired.");
  });

  it("lists FamilyFi Me's Watch with its phone on Pair FamilyFi Me, not on Pair Device", () => {
    const watch = { ...child(), id: "w1", clientType: "me-watch", displayName: "Watch", parentDeviceId: child().id };
    expect(mePhones([child(), watch]).map((phone) => phone.id)).toEqual([child().id, "w1"]);
    expect(pairDeviceList([child(), watch])).toEqual([]);
    expect(phoneLines(watch, undefined, undefined, ENGLISH).origin).toBe("Paired automatically from a FamilyFi Me phone");
    expect(phoneLines(watch, new Date(), "Emma's phone", ENGLISH).origin).toBe("Paired automatically from Emma's phone");
  });

  it("invites for its person (their family group) and no account", async () => {
    const sent: { path: string; init?: { method?: string; body?: unknown } }[] = [];
    const request = (async (path: string, init?: { method?: string; body?: unknown }) => {
      sent.push({ path, init });
      return {};
    }) as never;
    await inviteChildPhone(request, { endpointId: "r1", displayName: "Emma's phone", personId: "g1" });
    expect(sent).toEqual([{ path: "/api/v1/paired/invites", init: { method: "POST", body: { clientType: "me", endpointId: "r1", displayName: "Emma's phone", personId: "g1" } } }]);
  });
});

describe("filtering paired devices by person and access", () => {
  const nick = { username: "nick", displayName: "Nick" };
  const betsy = { username: "betsy", displayName: "Betsy" };
  const devices = [
    phone({ id: "app", actsAs: nick }),
    phone({ id: "watch", clientType: "app-watch", scope: "app:rulesOnly", actsAs: nick }),
    phone({ id: "agent", clientType: "agent", scope: "agent:readOnly", actsAs: betsy }),
    phone({ id: "ha", clientType: "home-assistant", scope: "home-assistant:full", actsAs: nick }),
  ];

  it("names a device's person: the adult it acts as, or the person FamilyFi Me signs in for", () => {
    expect(devicePerson(devices[0])).toEqual({ id: "account:nick", name: "Nick" });
    expect(devicePerson(phone({ clientType: "me", scope: "me:askOnly", actsAs: null, person: { id: "g1", name: "Abby" } }))).toEqual({ id: "person:g1", name: "Abby" });
    expect(devicePerson(phone({ clientType: "me", scope: "me:askOnly", actsAs: null, person: null }))).toBeNull();
  });

  /** The choices as the chips show them: each access level by its label. */
  const choices = (phones: PairedPhone[]) => {
    const { people, access } = deviceFilterChoices(phones, ENGLISH);
    return { people, access: access.map((each) => accessLabel(each, ENGLISH)) };
  };
  /** The access level a chip's label stands for. */
  const accessNamed = (label: string | null) => (label === null ? null : (deviceFilterChoices(devices, ENGLISH).access.find((each) => accessLabel(each, ENGLISH) === label) ?? label));

  it("offers each person once by name and each access level once from most to least, and no row with a single choice", () => {
    expect(choices(devices)).toEqual({ people: [{ id: "account:betsy", name: "Betsy" }, { id: "account:nick", name: "Nick" }], access: ["Full access", "Rules only", "Read only"] });
    expect(choices([devices[2], devices[1], devices[0]]).access).toEqual(["Full access", "Rules only", "Read only"]);
    expect(choices(devices.slice(0, 1))).toEqual({ people: [], access: [] });
    // Revoked devices are folded away, so they add no chip of their own.
    expect(choices([devices[0], { ...devices[2], revokedAt: "2026-09-20T00:00:00Z" }])).toEqual({ people: [], access: [] });
    // Two people of one name stay two chips.
    expect(choices([devices[0], phone({ id: "other", actsAs: { username: "nick2", displayName: "Nick" } })]).people.map((person) => person.id)).toEqual(["account:nick", "account:nick2"]);
  });

  it("keeps the devices both picks match, an unset pick matching all", () => {
    const ids = (filter: { person: string | null; access: string | null }) => devices.filter((device) => matchesDeviceFilter(device, { ...filter, access: accessNamed(filter.access) })).map((device) => device.id);
    expect(ids({ person: null, access: null })).toEqual(["app", "watch", "agent", "ha"]);
    expect(ids({ person: "account:nick", access: null })).toEqual(["app", "watch", "ha"]);
    expect(ids({ person: null, access: "Full access" })).toEqual(["app", "ha"]);
    expect(ids({ person: "account:betsy", access: "Full access" })).toEqual([]);
  });
});
