import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type Page } from "./fixtures";

import { APP_STORE_URL, isPreReleaseVersion, ME_APP_STORE_URL, ME_TESTFLIGHT_URL, TESTFLIGHT_URL } from "@/lib/pair-device";
import { APP_VERSION } from "@/lib/version";

import { answerConfirm, answerConfirms } from "./confirm-dialog";
import { withoutHomeRoute } from "./home-route";

const password = process.env.FAMILYFI_DEFAULT_PASSWORD;
const shots = process.env.PHONES_SCREENSHOT_DIR;

// Remote access publishes one route for the whole household, so the tests that switch it run one
// at a time and in one viewport (`@desktop`); the phone viewport only checks the layout.
test.describe.configure({ mode: "serial" });

type Route = { id: string; url: string; kind: string; transport: string; enabled: boolean };

/** Signs in as the recovery admin, or as the seed household's own administrator, `nick`, whose password is the same. */
async function signIn(page: Page, username = "admin") {
  test.skip(!password, "FAMILYFI_DEFAULT_PASSWORD is required for browser tests");
  const login = await page.request.post("/api/v1/auth/login", { data: { username, password, client: "browser" } });
  expect(login.ok()).toBe(true);
}

/** Connect an agent is Pair Agent's header button. */
async function connectAgent(page: Page) {
  await page.getByRole("button", { name: "Connect an agent", exact: true }).click();
}

/** Connect Home Assistant lives in Pair Device's header dropdown, beside Pair a device. */
async function connectFromMenu(page: Page, name: "Connect Home Assistant") {
  await page.getByRole("button", { name: "More ways to connect" }).click();
  await page.getByRole("button", { name, exact: true }).click();
}

async function csrf(page: Page): Promise<Record<string, string>> {
  const value = (await page.context().cookies()).find((cookie) => cookie.name === "familyfi_csrf")?.value ?? "";
  return { "x-csrf-token": value, "content-type": "application/json" };
}

/** The seed household's personal administrator, whom an invite made here names: no phone signs in as the recovery admin. */
async function pairingAccountId(page: Page): Promise<string> {
  const { accounts } = (await (await page.request.get("/api/v1/accounts")).json()) as { accounts: { id: string; kind: string; isAdmin: boolean }[] };
  const account = accounts.find((candidate) => candidate.isAdmin && candidate.kind === "personal");
  expect(account, "the seed household has a personal administrator").toBeTruthy();
  return account!.id;
}

type PairingPayload = { version: number; url: string; code: string; fingerprint: string; pin?: string; access?: { clientId: string; clientSecret: string } };

/** Reads a pairing code the way the phone does: base64url JSON, whose `code` is `pairingId.token`. */
function decodePairingCode(pairingCode: string) {
  expect(pairingCode).toMatch(/^[A-Za-z0-9_-]+$/);
  const payload = JSON.parse(Buffer.from(pairingCode, "base64url").toString("utf8")) as PairingPayload;
  const dot = payload.code.indexOf(".");
  return { payload, pairingId: payload.code.slice(0, dot), token: payload.code.slice(dot + 1) };
}

async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${test.info().project.name}-${name}.png`, fullPage: true });
}

async function routes(page: Page): Promise<Route[]> {
  return ((await (await page.request.get("/api/v1/connection/endpoints")).json()) as { endpoints: Route[] }).endpoints;
}

/** The routes phones are handed: after any switch, exactly the published one or none. */
async function enabledUrls(page: Page): Promise<string[]> {
  return (await routes(page)).filter((route) => route.enabled).map((route) => route.url);
}

/** Leaves remote access Off and deletes the household's own routes this test made. */
async function cleanUp(page: Page, urls: string[]) {
  await signIn(page);
  const headers = await csrf(page);
  await page.request.put("/api/v1/connection/tunnel", { headers, data: { mode: "off" } });
  for (const route of (await routes(page)).filter((item) => item.kind === "own" && urls.includes(item.url))) {
    await page.request.delete(`/api/v1/connection/endpoints/${route.id}`, { headers });
  }
}

async function publishMyDomain(page: Page, url: string) {
  const card = page.getByTestId("remote-access");
  await card.getByRole("button", { name: "My domain" }).click();
  await card.getByLabel("Address").fill(url);
  return card;
}

test("both pairing pages link the App Store badge to this server's release: TestFlight for a pre-release, else the App Store", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  // The test server runs this checkout's version: an odd minor since 2.0 is a pre-release.
  const preRelease = isPreReleaseVersion(APP_VERSION);
  await page.goto("/pair");
  await expect(page.getByRole("link", { name: "Download on the App Store" })).toHaveAttribute("href", preRelease ? TESTFLIGHT_URL : APP_STORE_URL);
  await page.goto("/pair-me");
  await expect(page.getByRole("link", { name: "Download FamilyFi Me on the App Store" })).toHaveAttribute("href", preRelease ? (ME_TESTFLIGHT_URL ?? ME_APP_STORE_URL) : ME_APP_STORE_URL);
});

test("going back to Off from an unsaved My domain choice switches the picker to Off", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await withoutHomeRoute(page);
  try {
    await page.request.put("/api/v1/connection/tunnel", { headers: await csrf(page), data: { mode: "off" } });
    await page.goto("/pair");
    const card = page.getByTestId("remote-access");
    const picker = card.getByRole("group", { name: "Remote access" });
    await expect(picker.getByRole("button", { name: "Off" })).toHaveAttribute("aria-pressed", "true");
    // My domain only opens its choices; nothing is published yet.
    await picker.getByRole("button", { name: "My domain" }).click();
    await expect(picker.getByRole("button", { name: "My domain" })).toHaveAttribute("aria-pressed", "true");
    // Off is already what the server has, and the picker must still follow the click.
    await picker.getByRole("button", { name: "Off" }).click();
    await expect(picker.getByRole("button", { name: "Off" })).toHaveAttribute("aria-pressed", "true");
    await expect(card.getByText("No route is published, so devices can’t reach home or pair.")).toBeVisible();
  } finally {
    await cleanUp(page, []);
  }
});

test("publishes a My domain route, pairs a phone through it, and revokes it", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const url = `https://pair-e2e-${Date.now()}.home`;
  await answerConfirms(page);
  // A browser on a Mac, where the app can be: the sheet offers the code as a link too.
  await page.addInitScript(() => Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15" }));

  try {
    await page.goto("/pair");
    await expect(page.getByRole("heading", { name: "Pair Device" })).toBeVisible();
    await page.getByTestId("remote-access").getByRole("button", { name: "Off" }).click();
    // Nothing is published while Off, so there is nothing to pair through yet.
    await expect(page.getByRole("button", { name: "Pair a device" })).toBeDisabled();
    // The notice under the header says why, where a touch screen shows it too, and the list doesn't repeat it.
    const notice = page.getByTestId("pair-device-no-route");
    await expect(notice).toContainText("Devices can’t reach FamilyFi yet");
    await expect(notice).toContainText("Save FamilyFi’s address on your home network under In-home access, or turn on remote access below. Then you can pair a device.");
    await expect(page.getByTestId("paired-devices")).not.toContainText("Save an In-home access address");

    const card = await publishMyDomain(page, url);
    await expect(card.getByRole("link", { name: /Set up a reverse proxy/ })).toHaveAttribute("href", /\/wiki\/Remote-access-home-network$/);
    await shot(page, "home-network-form");
    await card.getByRole("button", { name: "Use this address" }).click();
    await expect(card.getByTestId("remote-url")).toHaveText(url);
    await expect(notice).toHaveCount(0);
    // Publishing is not evidence the address works: never "On" on its say-so.
    await expect(card.getByTestId("remote-status")).toHaveText(/^(Published|Not reached)$/);
    expect(await enabledUrls(page)).toEqual([url]);
    // Nothing answers at this made-up address, and no phone has come in through it.
    await card.getByTestId("saved-route").getByRole("button", { name: "Check" }).click();
    await expect(card.getByTestId("remote-status")).toHaveText("Not reached", { timeout: 10_000 });
    await expect(card.getByTestId("remote-detail")).toContainText("FamilyFi could not resolve");

    // A household whose only administrator is the recovery admin is told how to add one, with no menu to pick from.
    await page.route("**/api/v1/accounts", async (route) => {
      const { accounts } = (await (await route.fetch()).json()) as { accounts: { kind: string }[] };
      await route.fulfill({ json: { accounts: accounts.filter((account) => account.kind === "recovery") } });
    });
    await page.getByRole("button", { name: "Pair a device" }).click();
    const noAdmins = page.getByRole("dialog", { name: "Pair a device" });
    await expect(noAdmins.getByTestId("pairing-no-accounts")).toContainText("never as the built-in admin");
    await expect(noAdmins.getByTestId("pairing-no-accounts").getByRole("link", { name: "Open Settings" })).toHaveAttribute("href", "/settings");
    await expect(noAdmins.getByTestId("pairing-account")).toHaveCount(0);
    await expect(noAdmins.getByTestId("pairing-show")).toBeDisabled();
    await shot(page, "pair-no-admins");
    await noAdmins.getByTestId("pairing-cancel").click();
    await page.unroute("**/api/v1/accounts");

    // With a route published, a link to Pair a device opens it, and closing it takes the link off the address.
    await page.goto("/pair?connect=device");
    const linked = page.getByRole("dialog", { name: "Pair a device" });
    await expect(linked).toBeVisible();
    await linked.getByTestId("pairing-cancel").click();
    await expect(linked).toHaveCount(0);
    await expect(page).toHaveURL(/\/pair$/);

    await page.getByRole("button", { name: "Pair a device" }).click();
    const pairSheet = page.getByRole("dialog", { name: "Pair a device" });
    await expect(pairSheet.getByTestId("pairing-route")).toContainText(url);
    // The phone keeps the name given here, not the one it calls itself when it claims the code.
    await pairSheet.getByLabel("Device name", { exact: true }).fill("Kitchen iPhone");
    await pairSheet.getByRole("button", { name: "Show pairing code" }).click();

    const qrSheet = page.getByRole("dialog", { name: "Scan with the FamilyFi app" });
    await expect(qrSheet.getByRole("img", { name: "Pairing QR code" })).toBeVisible();
    await expect(qrSheet.getByTestId("pairing-countdown")).toContainText(/Expires in [45]:\d\d/);
    await shot(page, "qr-sheet");

    // The copyable code is the one the QR carries, and it names the route the phone pairs over.
    const { payload, pairingId, token: pairingToken } = decodePairingCode((await qrSheet.getByTestId("pairing-code").textContent()) ?? "");
    expect(payload.url).toBe(url);
    expect(payload.pin).toBeUndefined();
    expect(payload.access).toBeUndefined();
    await expect(qrSheet.getByRole("link", { name: "Open in the FamilyFi app" })).toBeVisible();
    const claim = await page.request.post(`/api/v1/paired/invites/${pairingId}/claim`, {
      data: { token: pairingToken, deviceName: "Playwright iPhone" },
    });
    expect(claim.ok()).toBe(true);
    // Pairing signs the phone in: its bearer comes with the claim, and there is no password step.
    const { token } = (await claim.json()) as { device: { id: string }; token: string };

    await expect(page.getByTestId("pairing-claimed")).toContainText("Paired Kitchen iPhone", { timeout: 10_000 });
    const bearer = { authorization: `Bearer ${token}` };
    expect((await page.request.get("/api/v1/connection", { headers: bearer })).status()).toBe(200);

    await page.getByRole("dialog", { name: "Device paired" }).getByRole("button", { name: "Done" }).click();
    await expect(card.getByTestId("published-route")).toContainText("1 device paired here");
    const row = page.getByTestId("phone-row").filter({ hasText: "Kitchen iPhone" }).filter({ hasText: url });
    await expect(row).toBeVisible();
    await shot(page, "paired");
    await row.getByRole("button", { name: "Revoke" }).click();
    await expect(row).toHaveCount(0);

    // A revoked phone's bearer session is gone: its next request is rejected and it must pair again.
    await page.context().clearCookies();
    expect((await page.request.get("/api/v1/connection", { headers: bearer })).status()).toBe(401);
  } finally {
    await cleanUp(page, [url]);
  }
});

test("pins a My domain certificate from a pasted PEM and puts the pin in the pairing code", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const url = `https://pinned-e2e-${Date.now()}.home`;
  const dir = mkdtempSync(path.join(tmpdir(), "familyfi-pin-e2e-"));
  await answerConfirms(page);
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2", "-subj", "/CN=familyfi.home", "-keyout", path.join(dir, "k.pem"), "-out", path.join(dir, "c.pem")], { stdio: "ignore" });
    const certificate = readFileSync(path.join(dir, "c.pem"), "utf8");

    await page.goto("/pair");
    const card = await publishMyDomain(page, url);
    await card.getByRole("button", { name: "Pin this certificate" }).click();
    await card.getByRole("button", { name: "Paste certificate instead" }).click();
    await card.getByLabel("Certificate (PEM)").fill(certificate);
    await card.getByRole("button", { name: "Use this certificate" }).click();
    await expect(card.getByTestId("certificate-read")).toContainText("CN=familyfi.home");
    await expect(card.getByLabel("SPKI SHA-256 pin")).toHaveValue(/^[A-Za-z0-9_-]{43}$/);
    await shot(page, "pinned-form");
    await card.getByRole("button", { name: "Use this address" }).click();

    const saved = card.getByTestId("saved-route");
    await expect(saved).toContainText(url);
    await expect(saved).toContainText("Pinned");
    // Published, its Check reaches it as a phone would, pin included. Nothing answers at this
    // made-up address, so it is not reached, never "matches".
    await saved.getByRole("button", { name: "Check" }).click();
    await expect(card.getByTestId("remote-status")).toHaveText("Not reached", { timeout: 10_000 });

    await page.getByRole("button", { name: "Pair a device" }).click();
    await page.getByRole("dialog", { name: "Pair a device" }).getByRole("button", { name: "Show pairing code" }).click();
    const qr = page.getByRole("dialog", { name: "Scan with the FamilyFi app" });
    const { payload } = decodePairingCode((await qr.getByTestId("pairing-code").textContent()) ?? "");
    expect(payload.pin).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(payload.access).toBeUndefined();
    await shot(page, "pinned-qr");
    await qr.getByRole("button", { name: "Cancel" }).click();
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await cleanUp(page, [url]);
  }
});

test("switches between saved routes and Off, publishing exactly one at a time", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const stamp = Date.now();
  const home = `https://switch-home-${stamp}.home`;
  const tailnet = `https://switch-${stamp}.tail1234.ts.net`;
  await answerConfirms(page);
  try {
    await page.goto("/pair");
    const card = await publishMyDomain(page, home);
    await card.getByRole("button", { name: "Use this address" }).click();
    await expect(card.getByTestId("remote-url")).toHaveText(home);

    const via = card.getByRole("group", { name: "Remote access" });
    await via.getByRole("button", { name: "Tailscale" }).click();
    await expect(card.getByRole("link", { name: /Set up the Tailscale sidecar/ })).toHaveAttribute("href", /\/wiki\/Remote-access-Tailscale$/);
    await card.getByLabel("Address").fill(tailnet);
    await card.getByRole("button", { name: "Use this address" }).click();
    await expect(card.getByTestId("remote-url")).toHaveText(tailnet);
    expect(await enabledUrls(page)).toEqual([tailnet]);

    // The My domain route is still saved: switching back publishes it without retyping.
    await via.getByRole("button", { name: "My domain" }).click();
    await card.getByTestId("saved-route").getByRole("button", { name: "Use this route" }).click();
    await expect(card.getByTestId("remote-url")).toHaveText(home);
    expect(await enabledUrls(page)).toEqual([home]);

    await card.getByRole("button", { name: "Off" }).click();
    await expect(card.getByTestId("remote-url")).toHaveCount(0);
    expect(await enabledUrls(page)).toEqual([]);
    await expect(page.getByRole("button", { name: "Pair a device" })).toBeDisabled();

  } finally {
    await cleanUp(page, [home, tailnet]);
  }
});

test("lists every saved Tailscale route and removes them, turning remote access off with the published one", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const stamp = Date.now();
  const first = `https://remove-a-${stamp}.tail1234.ts.net`;
  const second = `https://remove-b-${stamp}.tail1234.ts.net`;
  const headers = await csrf(page);
  const add = async (url: string, priority: number) =>
    ((await (await page.request.post("/api/v1/connection/endpoints", { headers, data: { url, transport: "tailscale", trustMode: "system", priority } })).json()) as { endpoint: { id: string } }).endpoint.id;
  const published = await add(first, 0);
  await add(second, 1);
  await page.request.put("/api/v1/connection/tunnel", { headers, data: { mode: "named", endpointId: published } });
  const asked: string[] = [];
  await answerConfirms(page, (question) => asked.push(question));
  let invite = "";
  try {
    await page.goto("/pair");
    const card = page.getByTestId("remote-access");
    await expect(card.getByRole("button", { name: "Tailscale" })).toHaveAttribute("aria-pressed", "true");
    const saved = card.getByTestId("saved-route");
    await expect(saved).toHaveCount(2);
    await expect(saved.nth(0)).toContainText(first);
    await expect(saved.nth(1)).toContainText(second);
    // Only the route that isn't published offers to be used.
    await expect(saved.nth(0).getByRole("button", { name: "Use this route" })).toHaveCount(0);
    await expect(saved.nth(1).getByRole("button", { name: "Use this route" })).toBeVisible();
    await shot(page, "saved-routes");

    await saved.filter({ hasText: second }).getByRole("button", { name: "Remove" }).click();
    await expect(saved).toHaveCount(1);
    expect(asked.pop()).toBe(`Remove ${second}? Devices aren't using it now.`);
    await shot(page, "removed-unpublished");
    expect((await routes(page)).map((route) => route.url)).not.toContain(second);

    // A pairing code still waiting on the published route keeps it, and says why.
    invite = ((await (await page.request.post("/api/v1/paired/invites", { headers, data: { clientType: "app", endpointId: published, displayName: "Waiting phone", accountId: await pairingAccountId(page) } })).json()) as { invite: { id: string } }).invite.id;
    await saved.getByRole("button", { name: "Remove" }).click();
    await expect(card.getByRole("alert")).toHaveText("A pairing code for this route is still active. Cancel it or wait for it to expire.");
    await expect(saved).toHaveCount(1);
    await shot(page, "remove-in-use");
    await page.request.delete(`/api/v1/paired/invites/${invite}`, { headers });
    invite = "";

    await saved.getByRole("button", { name: "Remove" }).click();
    await expect(card.getByRole("button", { name: "Off" })).toHaveAttribute("aria-pressed", "true");
    expect(asked.pop()).toBe(`Remove ${first}? Devices reach home through it now, so remote access turns off.`);
    await expect(card.getByTestId("remote-url")).toHaveCount(0);
    expect(await enabledUrls(page)).toEqual([]);
    await expect(page.getByRole("button", { name: "Pair a device" })).toBeDisabled();
    await shot(page, "removed-published");
  } finally {
    if (invite) await page.request.delete(`/api/v1/paired/invites/${invite}`, { headers });
    await cleanUp(page, [first, second]);
  }
});

test("won't move an address saved under Tailscale to My domain", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const tailnet = `https://moved-${Date.now()}.tail1234.ts.net`;
  await answerConfirms(page);
  try {
    await page.goto("/pair");
    const card = page.getByTestId("remote-access");
    const via = card.getByRole("group", { name: "Remote access" });
    await via.getByRole("button", { name: "Tailscale" }).click();
    await card.getByLabel("Address").fill(tailnet);
    await card.getByRole("button", { name: "Use this address" }).click();
    await expect(card.getByTestId("remote-url")).toHaveText(tailnet);

    await publishMyDomain(page, tailnet);
    await card.getByRole("button", { name: "Use this address" }).click();
    await expect(card.getByRole("alert")).toHaveText(
      "This address is already saved as your Tailscale route. Choose Tailscale to use it, or enter a different address.",
    );
    expect((await routes(page)).filter((route) => route.url === tailnet).map((route) => route.transport)).toEqual(["tailscale"]);
    expect(await enabledUrls(page)).toEqual([tailnet]);
  } finally {
    await cleanUp(page, [tailnet]);
  }
});

test("publishes your own Cloudflare Tunnel, puts it behind Access, and tracks a token replacement", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const stamp = Date.now();
  const url = `https://advanced-${stamp}.example.com`;
  const phone = `Access iPhone ${stamp}`;
  const first = { id: `${stamp}aaaaaaaaaaaaaaaaaaaa.access`, secret: `first-${stamp}-0123456789abcdef` };
  const second = { id: first.id, secret: `second-${stamp}-fedcba9876543210` };
  const asked: string[] = [];
  await answerConfirms(page, (question) => asked.push(question));
  try {
    await page.goto("/pair");
    const card = page.getByTestId("remote-access");
    await card.getByRole("button", { name: "Cloudflare", exact: true }).click();
    await card.getByRole("group", { name: "Cloudflare setup" }).getByRole("button", { name: "Advanced" }).click();
    const advanced = card.getByTestId("cloudflare-advanced");
    await expect(advanced).toContainText("http://app:7002");
    await expect(advanced.getByRole("link", { name: /Set up the tunnel/ })).toHaveAttribute("href", /\/wiki\/Remote-access-Cloudflare-Tunnel$/);

    // Unticked, it is an ordinary trusted route.
    await advanced.getByLabel("Address").fill(url);
    await expect(advanced.getByLabel("Client ID")).toHaveCount(0);
    await advanced.getByRole("button", { name: "Use this address" }).click();
    await expect(card.getByTestId("remote-url")).toHaveText(url);
    expect(await enabledUrls(page)).toEqual([url]);
    await expect(card.getByTestId("saved-route")).toContainText("No Cloudflare Access");

    // Ticked, it needs both halves of the token before it saves.
    await card.getByTestId("saved-route").getByRole("button", { name: "Edit" }).click();
    await advanced.getByLabel("Protect with Cloudflare Access").check();
    await advanced.getByLabel("Client ID").fill(first.id);
    await expect(advanced.getByRole("button", { name: "Use this address" })).toBeDisabled();
    await advanced.getByLabel("Client Secret").fill(first.secret);
    await shot(page, "cloudflare-advanced");
    await advanced.getByRole("button", { name: "Use this address" }).click();
    const saved = card.getByTestId("saved-route");
    await expect(saved.getByTestId("access-badge")).toBeVisible();
    await expect(saved).toContainText("Token 1");
    await expect(page.locator("body")).not.toContainText(first.secret);

    // The pairing code carries the token, so a phone can get past Access to pair.
    await page.getByRole("button", { name: "Pair a device" }).click();
    const pairSheet = page.getByRole("dialog", { name: "Pair a device" });
    await pairSheet.getByLabel("Device name", { exact: true }).fill(phone);
    await pairSheet.getByRole("button", { name: "Show pairing code" }).click();
    const qrSheet = page.getByRole("dialog", { name: "Scan with the FamilyFi app" });
    const { payload, pairingId, token: pairingToken } = decodePairingCode((await qrSheet.getByTestId("pairing-code").textContent()) ?? "");
    expect(payload.access).toEqual({ clientId: first.id, clientSecret: first.secret });
    const claim = await page.request.post(`/api/v1/paired/invites/${pairingId}/claim`, { data: { token: pairingToken, deviceName: phone } });
    expect(claim.ok()).toBe(true);
    const claimed = (await claim.json()) as { device: { id: string }; token: string };
    await page.getByRole("dialog", { name: "Device paired" }).getByRole("button", { name: "Done" }).click();
    const bearer = { authorization: `Bearer ${claimed.token}` };

    // Replacing the token: the phone is waited for until its next manifest carries the new one.
    await saved.getByRole("button", { name: "Edit" }).click();
    await advanced.getByLabel("Client ID").fill(second.id);
    await advanced.getByLabel("Client Secret").fill(second.secret);
    await advanced.getByRole("button", { name: "Use this address" }).click();
    await expect(saved).toContainText("Token 2");
    await expect(saved.getByTestId("access-rollout")).toContainText(phone);
    await expect(saved.getByTestId("access-rollout")).toContainText("Keep the old token in Cloudflare");
    await shot(page, "cloudflare-access-rotation");
    expect((await page.request.get("/api/v1/connection", { headers: bearer })).status()).toBe(200);
    await page.reload();
    await expect(page.getByTestId("saved-route").getByTestId("access-rollout")).not.toContainText(phone);

    // Turning Access off says what to remove in Cloudflare too.
    await page.getByTestId("saved-route").getByRole("button", { name: "Turn off Access" }).click();
    await expect(page.getByTestId("saved-route")).toContainText("No Cloudflare Access");
    expect(asked.pop()).toContain("Phones stop sending the token");
    await page.request.delete(`/api/v1/paired/devices/${claimed.device.id}?remove=true`, { headers: await csrf(page) });
  } finally {
    await cleanUp(page, [url]);
  }
});

test("lists an app's Siri and shortcuts as its own device, set up by its phone", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const url = `https://controls-e2e-${Date.now()}.home`;
  const name = `Kitchen iPhone ${Date.now()}`;
  const headers = await csrf(page);
  const route = ((await (await page.request.post("/api/v1/connection/endpoints", { headers, data: { url, transport: "lan", trustMode: "system" } })).json()) as { endpoint: { id: string } }).endpoint.id;
  await page.request.put("/api/v1/connection/tunnel", { headers, data: { mode: "named", endpointId: route } });
  let phoneId = "";
  try {
    const { invite } = (await (await page.request.post("/api/v1/paired/invites", { headers, data: { clientType: "app", endpointId: route, displayName: name, accountId: await pairingAccountId(page) } })).json()) as { invite: { id: string; code: string } };
    const phone = (await (await page.request.post(`/api/v1/paired/invites/${invite.id}/claim`, { data: { token: decodePairingCode(invite.code).token, deviceName: name } })).json()) as { device: { id: string }; token: string };
    phoneId = phone.device.id;
    // The app sets its controls up itself, with its own bearer: no browser can.
    await page.goto("/pair");
    const app = await page.context().browser()!.newContext({ extraHTTPHeaders: { authorization: `Bearer ${phone.token}` } });
    const controls = await app.request.post(`${new URL(page.url()).origin}/api/v1/paired/invites?claim=true`, { data: { clientType: "app-controls", clientId: randomUUID(), displayName: `Siri and Shortcuts on ${name}` } });
    expect(controls.status()).toBe(201);
    await app.close();

    await page.reload();
    const row = page.getByTestId("phone-row").filter({ hasText: `Siri and Shortcuts on ${name}` });
    await expect(row).toContainText(`Set up automatically by ${name}`);
    await expect(row).toContainText("Rules only");
    // It is revoked on its own, never re-paired: its phone sets it up again.
    await expect(row.getByRole("button", { name: "Revoke" })).toBeVisible();
    await expect(row.getByRole("button", { name: "Re-pair" })).toHaveCount(0);
    await row.scrollIntoViewIfNeeded();
    await shot(page, "app-controls");
  } finally {
    if (phoneId) await page.request.delete(`/api/v1/paired/devices/${phoneId}?remove=true`, { headers: await csrf(page) });
    await cleanUp(page, [url]);
  }
});

test("re-pairs a revoked phone in place and removes another", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const url = `https://revoked-e2e-${Date.now()}.home`;
  const tag = `${Date.now()}`;
  await answerConfirms(page);
  const headers = await csrf(page);
  const route = ((await (await page.request.post("/api/v1/connection/endpoints", { headers, data: { url, transport: "lan", trustMode: "system" } })).json()) as { endpoint: { id: string } }).endpoint.id;
  await page.request.put("/api/v1/connection/tunnel", { headers, data: { mode: "named", endpointId: route } });

  async function pairAndRevoke(name: string) {
    const { invite } = (await (await page.request.post("/api/v1/paired/invites", { headers, data: { clientType: "app", endpointId: route, displayName: name, accountId: await pairingAccountId(page) } })).json()) as { invite: { id: string; code: string } };
    const claimed = (await (await page.request.post(`/api/v1/paired/invites/${invite.id}/claim`, { data: { token: decodePairingCode(invite.code).token, deviceName: name } })).json()) as { device: { id: string } };
    await page.request.delete(`/api/v1/paired/devices/${claimed.device.id}`, { headers });
  }

  try {
    await pairAndRevoke(`Old phone ${tag}`);
    await pairAndRevoke(`Lost phone ${tag}`);
    await page.goto("/pair");
    await page.getByRole("button", { name: /Show revoked/ }).click();

    const old = page.getByTestId("phone-row").filter({ hasText: `Old phone ${tag}` });
    await old.getByRole("button", { name: "Re-pair" }).click();
    const sheet = page.getByRole("dialog", { name: `Re-pair Old phone ${tag}` });
    await expect(sheet.getByLabel("Device name", { exact: true })).toHaveValue(`Old phone ${tag}`);
    await expect(sheet.getByTestId("pairing-route")).toContainText(url);
    await sheet.getByRole("button", { name: "Show pairing code" }).click();
    const { pairingId, token: pairingToken } = decodePairingCode((await page.getByTestId("pairing-code").textContent()) ?? "");
    expect((await page.request.post(`/api/v1/paired/invites/${pairingId}/claim`, { data: { token: pairingToken, deviceName: `Old phone ${tag}` } })).ok()).toBe(true);
    await expect(page.getByTestId("pairing-claimed")).toBeVisible({ timeout: 10_000 });
    await shot(page, "repaired");
    await page.getByRole("button", { name: "Done" }).click();

    // One entry for the re-paired phone, and it is active again.
    await expect(page.getByTestId("phone-row").filter({ hasText: `Old phone ${tag}` })).toHaveCount(1);
    await expect(page.getByTestId("phone-row").filter({ hasText: `Old phone ${tag}` }).getByRole("button", { name: "Revoke" })).toBeVisible();

    const lost = page.getByTestId("phone-row").filter({ hasText: `Lost phone ${tag}` });
    await lost.getByRole("button", { name: "Remove" }).click();
    await expect(lost).toHaveCount(0);
    await shot(page, "removed");
  } finally {
    const list = (await (await page.request.get("/api/v1/paired/devices")).json()) as { devices: { id: string; displayName: string }[] };
    for (const device of list.devices.filter((item) => item.displayName.includes(tag))) {
      await page.request.delete(`/api/v1/paired/devices/${device.id}?remove=true`, { headers });
    }
    await cleanUp(page, [url]);
  }
});

test("re-pairs an active phone without revoking it first", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const url = `https://active-e2e-${Date.now()}.home`;
  const tag = `${Date.now()}`;
  const name = `Active phone ${tag}`;
  const headers = await csrf(page);
  const route = ((await (await page.request.post("/api/v1/connection/endpoints", { headers, data: { url, transport: "lan", trustMode: "system" } })).json()) as { endpoint: { id: string } }).endpoint.id;
  await page.request.put("/api/v1/connection/tunnel", { headers, data: { mode: "named", endpointId: route } });
  type Device = { id: string; displayName: string; client: string; parentDeviceId: string | null; revokedAt: string | null };
  const devices = async () => ((await (await page.request.get("/api/v1/paired/devices")).json()) as { devices: Device[] }).devices;

  try {
    const { invite } = (await (await page.request.post("/api/v1/paired/invites", { headers, data: { clientType: "app", endpointId: route, displayName: name, accountId: await pairingAccountId(page) } })).json()) as { invite: { id: string; code: string } };
    const old = (await (await page.request.post(`/api/v1/paired/invites/${invite.id}/claim`, { data: { token: decodePairingCode(invite.code).token, deviceName: name } })).json()) as { device: { id: string }; token: string };
    const bearer = { authorization: `Bearer ${old.token}` };
    const watch = (await (
      await page.request.post("/api/v1/paired/invites?claim=true", { headers: bearer, data: { clientType: "app-watch", clientId: crypto.randomUUID(), displayName: `Watch ${tag}` } })
    ).json()) as { device: { id: string } };

    await page.goto("/pair");
    // The Watch's row names its phone too, so rows are found by the phone's own name.
    const rows = () => page.getByTestId("phone-row").filter({ has: page.getByText(name, { exact: true }) });
    const row = rows();
    await expect(row.getByRole("button", { name: "Revoke" })).toBeVisible();
    // A Watch is re-paired from its phone, never from the list.
    await expect(page.getByTestId("phone-row").filter({ hasText: `Watch ${tag}` }).getByRole("button", { name: "Re-pair" })).toHaveCount(0);
    await shot(page, "active-repair");
    await row.getByRole("button", { name: "Re-pair" }).click();
    const sheet = page.getByRole("dialog", { name: `Re-pair ${name}` });
    await expect(sheet).toContainText("Its old pairing works until the code is used");
    await sheet.getByRole("button", { name: "Show pairing code" }).click();
    const { pairingId, token: pairingToken } = decodePairingCode((await page.getByTestId("pairing-code").textContent()) ?? "");
    // The old phone still works while the new code waits.
    expect((await page.request.get("/api/v1/connection", { headers: bearer })).status()).toBe(200);
    const claim = await page.request.post(`/api/v1/paired/invites/${pairingId}/claim`, { data: { token: pairingToken, deviceName: name } });
    expect(claim.ok()).toBe(true);
    const replacement = ((await claim.json()) as { device: { id: string } }).device.id;
    await expect(page.getByTestId("pairing-claimed")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Done" }).click();

    await expect(rows()).toHaveCount(1);
    const listed = await devices();
    expect(listed.filter((device) => device.displayName === name).map((device) => device.id)).toEqual([replacement]);
    expect(listed.find((device) => device.id === watch.device.id)).toMatchObject({ parentDeviceId: replacement, revokedAt: null });
    expect((await page.request.get("/api/v1/connection", { headers: bearer })).status()).toBe(401);
  } finally {
    for (const device of (await devices()).filter((item) => item.displayName.includes(tag))) {
      await page.request.delete(`/api/v1/paired/devices/${device.id}?remove=true`, { headers });
    }
    await cleanUp(page, [url]);
  }
});

test("sets up remote access on a domain through the Cloudflare sign-in link", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.goto("/pair");
  const card = page.getByTestId("remote-access");
  // Off becomes pickable once the card has loaded the server's state.
  await expect(card.getByRole("button", { name: "Off" })).toBeEnabled();
  test.skip(await card.getByRole("button", { name: "Quick tunnel" }).isDisabled(), "needs cloudflared (or CLOUDFLARED_BIN pointing at tests/fixtures/cloudflared) on the server");
  const hostname = `familyfi-${test.info().project.name}.example.com`;
  try {
    await card.getByRole("button", { name: "Cloudflare", exact: true }).click();
    await card.getByLabel("Hostname").fill(hostname);
    await card.getByRole("button", { name: "Connect with Cloudflare" }).click();
    const link = card.getByRole("link", { name: "Open Cloudflare to authorize FamilyFi" });
    await expect(link).toHaveAttribute("href", /^https:\/\/dash\.cloudflare\.com\/argotunnel/);
    await shot(page, "remote-domain-login");
    await expect(card.getByTestId("remote-url")).toHaveText(`https://${hostname}`, { timeout: 15_000 });
    await expect(card.getByTestId("published-route")).toContainText("Cloudflare Tunnel");
    expect(await enabledUrls(page)).toEqual([`https://${hostname}`]);
    await shot(page, "remote-domain-running");

    // Forget asks for one more sign-in to delete FamilyFi's tunnel and DNS record; Keep them leaves them.
    await card.getByRole("button", { name: "Forget domain" }).click();
    await answerConfirm(page);
    const removal = card.getByRole("link", { name: "Sign in to Cloudflare to delete them" });
    await expect(removal).toHaveAttribute("href", /^https:\/\/dash\.cloudflare\.com\/argotunnel/);
    await expect(card.getByTestId("remote-login")).toContainText(`${hostname} is forgotten.`);
    await shot(page, "remote-domain-forget");
    await card.getByRole("button", { name: "Keep them" }).click();
    await expect(removal).toBeHidden();
    expect(await enabledUrls(page)).toEqual([]);
  } finally {
    await signIn(page);
    await page.request.put("/api/v1/connection/tunnel", { headers: await csrf(page), data: { mode: "off", forget: true } });
    // Skip Forget's Cloudflare sign-in: the stand-in has nothing real to delete.
    await page.request.put("/api/v1/connection/tunnel", { headers: await csrf(page), data: { mode: "off" } });
  }
});

test("shows a Quick tunnel's address as a field nobody can edit", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.goto("/pair");
  const card = page.getByTestId("remote-access");
  await expect(card.getByRole("button", { name: "Off" })).toBeEnabled();
  test.skip(await card.getByRole("button", { name: "Quick tunnel" }).isDisabled(), "needs cloudflared (or CLOUDFLARED_BIN pointing at tests/fixtures/cloudflared) on the server");
  try {
    await card.getByRole("button", { name: "Quick tunnel" }).click();
    await expect(card.getByTestId("remote-url")).toHaveText(/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/, { timeout: 15_000 });
    // Cloudflare picks the address, so there is nothing to type into.
    await expect(card.getByTestId("published-route").getByRole("textbox")).toHaveCount(0);
    await expect(card.getByTestId("published-route")).toContainText("Quick tunnel");
    await shot(page, "remote-quick-running");
  } finally {
    await signIn(page);
    await page.request.put("/api/v1/connection/tunnel", { headers: await csrf(page), data: { mode: "off" } });
  }
});

test("lays out remote access on a phone", { tag: "@phone" }, async ({ page }) => {
  await signIn(page);
  await page.goto("/pair");
  await expect(page.getByRole("heading", { name: "Pair Device" })).toBeVisible();
  const card = page.getByTestId("remote-access");
  await expect(card.getByRole("group", { name: "Remote access" })).toBeVisible();
  for (const name of ["Off", "Quick tunnel", "Cloudflare", "Tailscale", "My domain"]) await expect(card.getByRole("button", { name, exact: true })).toBeVisible();
  await shot(page, "remote-access");
});

test("links the App Store badge and opens Google Play's closed beta steps in a modal", { tag: "@phone" }, async ({ page }) => {
  await signIn(page);
  await page.goto("/pair");
  const card = page.getByTestId("app-stores");
  await expect(card.getByRole("link", { name: "Download on the App Store" })).toHaveAttribute("href", /^https:\/\//);
  await card.getByRole("button", { name: "Get it on Google Play" }).click();
  const dialog = page.getByRole("dialog", { name: "Join the Android beta" });
  for (const name of ["Sign in to the Google account you use on your Android phone", "Join the beta group", "Become a tester", "Install FamilyFi from Google Play", "Full instructions"])
    await expect(dialog.getByRole("link", { name })).toHaveAttribute("href", /^https:\/\//);
  await shot(page, "play-beta");
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
});

test("asks the recovery admin to sign in as themselves to connect an agent", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.goto("/pair-agent");
  await connectAgent(page);
  const sheet = page.getByRole("dialog", { name: "Connect an agent" });
  await expect(sheet.getByTestId("agent-recovery-note")).toContainText("Sign in as yourself to connect an agent.");
  await expect(sheet.getByRole("button", { name: "Continue" })).toBeDisabled();
  await shot(page, "agent-recovery");
});

test("an agent's suggested name follows where it runs, and a typed one stays", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page, "nick");
  await page.goto("/pair-agent");
  await connectAgent(page);
  const sheet = page.getByRole("dialog");
  const name = sheet.getByLabel("Name");
  const place = (label: string) => sheet.getByRole("group", { name: "Where the agent runs" }).getByRole("button", { name: label });
  await place("AI assistant").click();
  await expect(name).toHaveValue("AI assistant");
  await place("Home computer").click();
  await expect(name).toHaveValue("AI agent");
  await name.fill("Homework helper");
  await place("AI assistant").click();
  await expect(name).toHaveValue("Homework helper");
  await place("Home computer").click();
  await expect(name).toHaveValue("Homework helper");
});

test("Pair Agent sets how AI assistants reach FamilyFi, apart from the devices' remote access", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page, "nick");
  const asked: string[] = [];
  await answerConfirms(page, (question) => asked.push(question));
  const card = page.getByTestId("assistant-access");
  const segment = (label: string) => card.getByRole("group").getByRole("button", { name: label, exact: true });
  const choose = (label: string) => segment(label).click();
  try {
    await page.goto("/pair-agent");
    // The devices' route is the default, and nothing has reached it yet.
    await expect(segment("Same as devices")).toHaveAttribute("aria-pressed", "true");
    await expect(card.getByTestId("assistant-status")).toHaveText("Not reached yet");

    // My domain: an address of their own, saved with its form, which then gives the MCP address.
    await choose("My domain");
    await card.getByLabel("Assistant address").fill("https://agents.example.net/");
    await card.getByRole("button", { name: "Use this address" }).click();
    await expect(card.getByTestId("assistant-mcp-address")).toContainText("https://agents.example.net/api/v1/mcp");
    await shot(page, "assistant-access-my-domain");
    // A bad address says why, and keeps what was saved.
    await card.getByLabel("Assistant address").fill("http://agents.example.net");
    await card.getByRole("button", { name: "Use this address" }).click();
    await expect(card).toContainText("must be an https address");

    // Cloudflare Access: the address, team domain and AUD tag, normalised as saved.
    await choose("Cloudflare Access");
    await card.getByLabel("Assistant address").fill("https://mcp.example.net");
    await card.getByLabel("Team domain").fill("household");
    await card.getByLabel("AUD tag").fill("A".repeat(64));
    await card.getByRole("button", { name: "Use this address" }).click();
    await expect(card.getByTestId("assistant-mcp-address")).toContainText("https://mcp.example.net/api/v1/mcp");
    await expect(card.getByLabel("Team domain")).toHaveValue("household.cloudflareaccess.com");
    await shot(page, "assistant-access-cloudflare");

    // Leaving Cloudflare Access disconnects the assistants it signed in, so it asks first.
    await choose("Off");
    await expect(segment("Off")).toHaveAttribute("aria-pressed", "true");
    await expect(card.getByTestId("assistant-status")).toHaveText("Off");
    expect(asked.pop()).toMatch(/^Stop using Cloudflare Access\? Any AI assistant connected through it is disconnected/);
    await page.reload();
    await expect(segment("Off")).toHaveAttribute("aria-pressed", "true");
  } finally {
    await page.request.put("/api/v1/connection/assistant", { data: { mode: "devices" }, headers: await csrf(page) });
  }
});

test("Pair Agent lists the agents connected, Pair Device leaves them out, and each removes only its own revoked", { tag: "@desktop" }, async ({ page }) => {
  // An agent acts as whoever connects it, never the recovery admin.
  await signIn(page, "nick");
  await answerConfirms(page);
  const tag = `${Date.now()}`;
  const headers = await csrf(page);
  const ids: string[] = [];
  async function connect(name: string) {
    const { invite } = (await (await page.request.post("/api/v1/paired/invites", { headers, data: { clientType: "agent", displayName: name, scope: "agent:readOnly" } })).json()) as { invite: { id: string; code: string } };
    const claimed = (await (await page.request.post(`/api/v1/paired/invites/${invite.id}/claim`, { data: { token: decodePairingCode(invite.code).token, deviceName: name } })).json()) as { device: { id: string } };
    ids.push(claimed.device.id);
    return claimed.device.id;
  }
  try {
    await connect(`Claude ${tag}`);
    await page.request.delete(`/api/v1/paired/devices/${await connect(`Old agent ${tag}`)}`, { headers });

    await page.goto("/pair-agent");
    await expect(page.getByRole("heading", { name: "Pair Agent" })).toBeVisible();
    await expect(page.getByTestId("home-access")).toBeVisible();
    const agents = page.getByTestId("paired-agents");
    await expect(agents.getByText("Paired agents")).toBeVisible();
    await expect(agents.getByTestId("phone-row").filter({ hasText: `Claude ${tag}` })).toContainText("Read only");
    await shot(page, "pair-agent");

    // Pair Device keeps In-home access beside Remote access, but not the agents, and its menu no longer connects one.
    await page.goto("/pair");
    await expect(page.getByTestId("home-access").getByRole("link", { name: "Edit" })).toHaveAttribute("href", "/settings");
    await expect(page.getByTestId("paired-devices").getByText(`Claude ${tag}`)).toHaveCount(0);
    await page.getByRole("button", { name: "More ways to connect" }).click();
    await expect(page.getByRole("button", { name: "Connect an agent", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Connect Home Assistant", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await shot(page, "pair-device-without-agents");

    // Removing every revoked agent leaves Pair Device's revoked devices alone.
    await page.goto("/pair-agent");
    await agents.getByRole("button", { name: /Show revoked/ }).click();
    await expect(agents.getByText(`Old agent ${tag}`)).toBeVisible();
    await agents.getByRole("button", { name: "Remove all revoked" }).click();
    await expect(agents.getByText(`Old agent ${tag}`)).toHaveCount(0);
    const left = ((await (await page.request.get("/api/v1/paired/devices")).json()) as { devices: { id: string; clientType: string; revokedAt: string | null }[] }).devices;
    expect(left.some((device) => device.clientType === "agent" && device.revokedAt)).toBe(false);
  } finally {
    for (const id of ids) {
      await page.request.delete(`/api/v1/paired/devices/${id}`, { headers: await csrf(page) });
      await page.request.delete(`/api/v1/paired/devices/${id}?remove=true`, { headers: await csrf(page) });
    }
  }
});

test("In-home access suggests this address, saves a home network address, and agents connect there", { tag: "@desktop" }, async ({ page }) => {
  // An agent acts as whoever connects it, never the recovery admin.
  await signIn(page, "nick");
  const home = "http://192.168.1.10:7001";
  try {
    await page.request.put("/api/v1/connection/home", { headers: await csrf(page), data: { url: null } });
    // Pair Agent shows the address, and its Edit opens Settings › Household, where it is edited.
    await page.goto("/pair-agent");
    await page.getByTestId("home-access").getByRole("link", { name: "Edit" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    const card = page.getByTestId("home-access");
    await expect(card.getByText("Always on")).toBeVisible();
    // The test server is on 127.0.0.1, a private address, so it stands in until one is saved.
    const current = new URL(page.url()).origin;
    await expect(card.getByTestId("home-url")).toHaveText(current);
    // Devices pair at home only through a saved address, so the stand-in says so.
    await expect(card.getByText("The address you opened FamilyFi at. Devices pair at home once it’s saved.")).toBeVisible();
    await expect(card.getByTestId("home-warning")).toHaveCount(0);

    await card.getByRole("button", { name: "Edit" }).click();
    const field = card.getByLabel("Home network address");
    await expect(field).toHaveValue(current);
    await field.fill("http://192.168.1.10:7001/familyfi");
    await expect(card.getByText("Use an http or https address with no path.")).toBeVisible();
    await expect(card.getByRole("button", { name: "Save" })).toBeDisabled();
    await field.fill(`${home}/`);
    await card.getByRole("button", { name: "Save" }).click();
    await expect(card.getByTestId("home-url")).toHaveText(home);
    await expect(card.getByText("Saved home network address")).toBeVisible();
    await shot(page, "settings-home-access");

    await page.goto("/pair-agent");
    await expect(page.getByTestId("home-access").getByTestId("home-url")).toHaveText(home);
    await connectAgent(page);
    const sheet = page.getByRole("dialog", { name: "Connect an agent" });
    await sheet.getByRole("button", { name: "Home computer", exact: true }).click();
    await expect(sheet.getByRole("button", { name: "Continue" })).toBeEnabled();
    await expect(page.getByTestId("agent-home-warning")).toHaveCount(0);
    await sheet.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("dialog", { name: "Connect your home computer" })).toBeVisible();
    await shot(page, "agent-home-steps");
    await expect(page.getByTestId("agent-prompt")).toContainText(`Read ${home}/agents.md`);
    await expect(page.getByTestId("agent-address")).toContainText(home);
    const code = /pairing code is (\S+)/.exec((await page.getByTestId("agent-prompt").textContent()) ?? "")?.[1] ?? "";
    expect(decodePairingCode(code).payload.url).toBe(home);

    // Claude Desktop installs FamilyFi's MCP server from the sheet; the server claims this same code.
    const download = page.waitForEvent("download");
    await page.getByTestId("agent-claude-desktop").getByRole("link", { name: "Download the FamilyFi extension" }).click();
    expect((await download).suggestedFilename()).toBe("FamilyFi.mcpb");
  } finally {
    await page.request.put("/api/v1/connection/home", { headers: await csrf(page), data: { url: null } });
  }
});

test("a phone's suggested name follows the family member, and only a different typed name stays", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page, "nick");
  const headers = await csrf(page);
  const saved = await page.request.put("/api/v1/connection/home", { headers, data: { url: "http://192.168.1.10:7001" } });
  expect(saved.ok()).toBe(true);
  try {
    await page.goto("/pair-me");
    await page.getByTestId("pair-me-header").click();
    const sheet = page.getByRole("dialog", { name: "Pair FamilyFi Me" });
    const name = sheet.getByRole("textbox");
    const person = sheet.getByLabel("For");
    const people = await person.locator("option").allTextContents();
    expect(people.length, "the seed household has two family members").toBeGreaterThan(1);

    await person.selectOption({ label: people[0]! });
    await expect(name).toHaveValue(`${people[0]}'s phone`);
    // A letter typed and deleted leaves the suggestion, so it still follows.
    await name.press("End");
    await name.pressSequentially("x");
    await expect(name).toHaveValue(`${people[0]}'s phonex`);
    await name.press("Backspace");
    await person.selectOption({ label: people[1]! });
    await expect(name).toHaveValue(`${people[1]}'s phone`);

    await name.fill("Old iPad");
    await person.selectOption({ label: people[0]! });
    await expect(name).toHaveValue("Old iPad");
  } finally {
    await page.request.put("/api/v1/connection/home", { headers, data: { url: null } });
  }
});

test("Pair Device links open each connection flow, and closing one returns to the page", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page, "nick");
  await page.goto("/pair?connect=home-assistant");
  const ha = page.getByRole("dialog", { name: "Connect Home Assistant" });
  await expect(ha).toBeVisible();
  await ha.getByRole("button", { name: "Cancel" }).click();
  await expect(ha).toHaveCount(0);
  await expect(page).toHaveURL(/\/pair$/);

  // Connect an agent is on Pair Agent now: an older link goes on there, and closing it stays there.
  await page.goto("/pair?connect=agent");
  const agent = page.getByRole("dialog", { name: "Connect an agent" });
  await expect(agent).toBeVisible();
  await expect(page).toHaveURL(/\/pair-agent\?connect=agent$/);
  await agent.getByRole("button", { name: "Cancel" }).click();
  await expect(agent).toHaveCount(0);
  await expect(page).toHaveURL(/\/pair-agent$/);
  await expect(page.getByRole("heading", { name: "Pair Agent" })).toBeVisible();

  // Pairing a device waits for remote access, so its link opens nothing while it is Off.
  await withoutHomeRoute(page);
  await page.goto("/pair?connect=device");
  await expect(page.getByRole("heading", { name: "Pair Device" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Pair a device" })).toHaveCount(0);

  await page.goto("/pair");
  // Get it for Home Assistant walks through adding FamilyFi there, and ends at Connect Home Assistant.
  await page.getByTestId("home-assistant-store").getByRole("button", { name: "Get it for Home Assistant" }).click();
  const setup = page.getByRole("dialog", { name: "Add FamilyFi to Home Assistant" });
  // Each step opens the person's own Home Assistant with Home Assistant's own button.
  await expect(setup.getByRole("link", { name: "Open FamilyFi in Home Assistant's Marketplace" })).toHaveAttribute("href", /marketplace_repository/);
  await expect(setup.getByRole("link", { name: "Add the FamilyFi integration to Home Assistant" })).toHaveAttribute("href", /config_flow_start\/\?domain=familyfi/);
  await setup.getByRole("button", { name: "Connect Home Assistant" }).click();
  await expect(setup).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Connect Home Assistant" })).toBeVisible();
});

test("Connect Home Assistant makes a code with links to Home Assistant", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page, "nick");
  await page.goto("/pair");
  await shot(page, "pair-header");
  await connectFromMenu(page, "Connect Home Assistant");
  const sheet = page.getByRole("dialog", { name: "Connect Home Assistant" });
  await expect(sheet.getByTestId("ha-marketplace")).toHaveAttribute("href", /marketplace_repository/);
  await shot(page, "home-assistant");
  await sheet.getByRole("button", { name: "Show code" }).click();
  const code = (await page.getByTestId("ha-code").textContent())?.trim() ?? "";
  expect(decodePairingCode(code).payload).toMatchObject({ clientType: "home-assistant" });
  await expect(page.getByTestId("ha-open")).toHaveAttribute("href", /config_flow_start\/\?domain=familyfi/);
  await expect(page.getByTestId("ha-address")).toContainText("Home Assistant connects at");
  await shot(page, "home-assistant-code");
  // Home Assistant claims the code; the sheet says so.
  const { pairingId, token } = decodePairingCode(code);
  const claim = await page.request.post(`/api/v1/paired/invites/${pairingId}/claim`, { data: { token, deviceName: "Home Assistant" } });
  expect(claim.ok()).toBe(true);
  const { device } = (await claim.json()) as { device: { id: string; clientType: string; scope: string } };
  expect(device).toMatchObject({ clientType: "home-assistant", scope: "home-assistant:full" });
  try {
    await expect(page.getByRole("dialog", { name: "Home Assistant connected" })).toContainText("It acts as you.", { timeout: 10_000 });
    await shot(page, "home-assistant-connected");
  } finally {
    await page.request.delete(`/api/v1/paired/devices/${device.id}?remove=true`, { headers: await csrf(page) });
  }
});

test("rules-only and read-only agents get the MCP address, whose sign-in page takes the code", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page, "nick");
  const published = "https://home.example.net";
  let remote = true;
  let transport = "cloudflare";
  let access: { kind: string; edgeAuth: string; edgeTokenVersion: number | null } = { kind: "domain", edgeAuth: "none", edgeTokenVersion: null };
  let assistant: { mode: string; url: string | null; teamDomain: string | null; aud: string | null; reachedAt: null } = { mode: "devices", url: null, teamDomain: null, aud: null, reachedAt: null };
  // Stands in for Remote access for AI assistants, which its own test changes for real.
  await page.route("**/api/v1/connection/assistant", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { assistant } }) : route.fallback()));
  // Stands in for remote access publishing a route; the test server runs none.
  await page.route("**/api/v1/connection/tunnel", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { tunnel: { mode: "named", status: remote ? "running" : "off", url: remote ? published : null, endpointId: remote ? "published" : null } } })
      : route.fallback(),
  );
  await page.route("**/api/v1/connection/endpoints", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { endpoints: [{ id: "published", url: published, transport, trustMode: "system", spkiSha256: null, priority: 0, enabled: true, ...access }] } })
      : route.fallback(),
  );
  await page.goto("/pair-agent");
  await connectAgent(page);
  const sheet = page.getByRole("dialog", { name: "Connect an agent" });
  const next = page.getByRole("dialog", { name: "Connect your AI assistant" });
  // An AI assistant opens the sheet, and Full access, which never reaches an assistant's cloud, is offered only at home.
  await expect(sheet.getByRole("button", { name: "AI assistant", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(sheet.getByRole("button", { name: "Full access", exact: true })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Rules only", exact: true })).toHaveAttribute("aria-pressed", "true");
  await shot(page, "agent-rules-only");
  await sheet.getByRole("button", { name: "Home computer", exact: true }).click();
  await expect(sheet.getByRole("button", { name: "Full access", exact: true })).toHaveAttribute("aria-pressed", "true");
  // Let the segments' colour transition end before the picture.
  await page.waitForTimeout(300);
  await shot(page, "agent-home-computer");
  await sheet.getByRole("button", { name: "AI assistant", exact: true }).click();
  await expect(sheet.getByRole("button", { name: "Rules only", exact: true })).toHaveAttribute("aria-pressed", "true");
  await sheet.getByRole("button", { name: "Continue" }).click();
  await expect(next).toBeVisible();
  await expect(page.getByTestId("agent-mcp-address")).toContainText(`${published}/api/v1/mcp`);
  await expect(page.getByTestId("agent-assistant-guide")).toHaveAttribute("href", "https://github.com/nickberardi/familyfi/wiki/AI-assistants");
  // The assistant gets the code alone: the prompt's guide is on the home network, out of its reach.
  await expect(page.getByTestId("agent-prompt")).toHaveCount(0);
  await expect(next.getByText("When FamilyFi’s sign-in page opens, paste this code.")).toBeVisible();
  await shot(page, "agent-mcp-address");
  const code = (await page.getByTestId("agent-message").textContent()) ?? "";

  // The page an assistant opens to sign in, here on the home network: the person pastes the code.
  const verifier = randomUUID() + randomUUID();
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const redirect = "https://assistant.example/oauth/callback";
  await page.goto(`/api/v1/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: "c", redirect_uri: redirect, code_challenge: challenge, code_challenge_method: "S256", state: "s" })}`);
  await expect(page.getByRole("heading", { name: "Connect your assistant to FamilyFi" })).toBeVisible();
  await expect(page.getByText("This lets assistant.example use FamilyFi as an agent.")).toBeVisible();
  await shot(page, "oauth-authorize");
  // Something that is not a code shows why on the page, and sends the person nowhere.
  await page.getByLabel("Pairing code").fill("hello");
  await page.getByRole("button", { name: "Connect assistant" }).click();
  await expect(page.getByRole("alert")).toContainText("not a FamilyFi agent pairing code");
  await shot(page, "oauth-refused");
  await page.getByLabel("Pairing code").fill(code);
  // The page sends the person back to the assistant, which this test has nowhere to serve.
  const [answer] = await Promise.all([
    page.waitForResponse((response) => response.url().includes("/api/v1/oauth/authorize") && response.request().method() === "POST"),
    page.getByRole("button", { name: "Connect assistant" }).click(),
  ]);
  expect(answer.status()).toBe(303);
  const back = new URL((await answer.headerValue("location")) ?? "");
  expect(`${back.origin}${back.pathname}`).toBe(redirect);
  // Chromium then fails to reach the made-up assistant; let that navigation end before the next.
  await page.waitForURL(/^chrome-error:|^https:\/\/assistant\.example\//);
  expect(back.searchParams.get("state")).toBe("s");
  expect(back.searchParams.get("code")).toBeTruthy();

  // Behind Cloudflare Access, an assistant gets through only where the route lets assistants in.
  access = { kind: "own", edgeAuth: "serviceToken", edgeTokenVersion: 1 };
  await page.goto("/pair-agent");
  await connectAgent(page);
  await sheet.getByRole("button", { name: "Rules only", exact: true }).click();
  // An assistant that can't get in gets no code: the sheet says why before one is made.
  await expect(sheet.getByRole("button", { name: "Continue" })).toBeDisabled();
  await expect(page.getByTestId("agent-mcp")).toContainText("can’t get through Cloudflare Access");
  await expect(page.getByTestId("agent-mcp")).toContainText("Choose an address for assistants on Pair Agent");
  await expect(page.getByTestId("agent-mcp-address")).toHaveCount(0);
  await expect(page.getByTestId("agent-assistant-guide")).toHaveAttribute("href", "https://github.com/nickberardi/familyfi/wiki/Assistants-through-Cloudflare-Access");
  // Assistants at a hostname of their own behind their own Access application get through.
  assistant = { mode: "cloudflare", url: "https://mcp.example.net", teamDomain: "household.cloudflareaccess.com", aud: "a".repeat(64), reachedAt: null };
  await page.goto("/pair-agent");
  await connectAgent(page);
  await sheet.getByRole("button", { name: "Read only", exact: true }).click();
  await sheet.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByTestId("agent-mcp")).toContainText("sign in with Cloudflare");
  await expect(page.getByTestId("agent-message")).toContainText("Connect to FamilyFi with pairing code ");
  await expect(page.getByTestId("agent-mcp-address")).toContainText("https://mcp.example.net/api/v1/mcp");
  await expect(page.getByTestId("agent-assistant-guide")).toHaveAttribute("href", "https://github.com/nickberardi/familyfi/wiki/Assistants-through-Cloudflare-Access");
  await shot(page, "agent-mcp-access");
  // An address the household publishes for assistants works whatever devices use, even with remote access off.
  assistant = { mode: "myDomain", url: "https://agents.example.net", teamDomain: null, aud: null, reachedAt: null };
  remote = false;
  await page.goto("/pair-agent");
  await connectAgent(page);
  await sheet.getByRole("button", { name: "Rules only", exact: true }).click();
  await sheet.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByTestId("agent-mcp")).toContainText("Add FamilyFi as a custom connector with this address.");
  await expect(page.getByTestId("agent-mcp-address")).toContainText("https://agents.example.net/api/v1/mcp");
  // Off offers no address at all.
  assistant = { ...assistant, mode: "off" };
  remote = true;
  await page.goto("/pair-agent");
  await connectAgent(page);
  await sheet.getByRole("button", { name: "Rules only", exact: true }).click();
  // An assistant that can't get in gets no code: the sheet says why before one is made.
  await expect(sheet.getByRole("button", { name: "Continue" })).toBeDisabled();
  await expect(page.getByTestId("agent-mcp")).toContainText("Remote access for AI assistants is off");
  await expect(page.getByTestId("agent-mcp-address")).toHaveCount(0);
  assistant = { mode: "devices", url: null, teamDomain: null, aud: null, reachedAt: null };
  access = { kind: "domain", edgeAuth: "none", edgeTokenVersion: null };

  // A Tailscale route is on the household's own network, out of an assistant's reach.
  transport = "tailscale";
  await page.goto("/pair-agent");
  await connectAgent(page);
  await sheet.getByRole("button", { name: "Rules only", exact: true }).click();
  // An assistant that can't get in gets no code: the sheet says why before one is made.
  await expect(sheet.getByRole("button", { name: "Continue" })).toBeDisabled();
  await expect(page.getByTestId("agent-mcp")).toContainText("can’t get through Tailscale");
  await expect(page.getByTestId("agent-mcp-address")).toHaveCount(0);
  await shot(page, "agent-mcp-tailscale");

  // Without remote access there is nowhere an assistant's cloud can reach.
  remote = false;
  await page.goto("/pair-agent");
  await connectAgent(page);
  await sheet.getByRole("button", { name: "Read only", exact: true }).click();
  // An assistant that can't get in gets no code: the sheet says why before one is made.
  await expect(sheet.getByRole("button", { name: "Continue" })).toBeDisabled();
  await expect(page.getByTestId("agent-mcp")).toContainText("Turn on Remote access in Pair Device");
  await expect(page.getByTestId("agent-mcp-address")).toHaveCount(0);
});

test("In-home access warns, and agent codes are still issued, when FamilyFi was opened at a public address and none is saved", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page, "nick");
  // Stands in for a browser that reached FamilyFi through an authenticating proxy on a public name.
  await page.route("**/api/v1/connection/home", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { home: { url: null, current: { url: "https://familyfi.example.com", private: false } } } })
      : route.fallback(),
  );
  await page.goto("/pair-agent");
  const card = page.getByTestId("home-access");
  await expect(card.getByTestId("home-warning")).toBeVisible();
  await expect(card.getByTestId("home-url")).toHaveCount(0);
  await expect(card.getByRole("link", { name: "Set it in Settings" })).toHaveAttribute("href", "/settings");

  await connectAgent(page);
  const sheet = page.getByRole("dialog", { name: "Connect an agent" });
  // The home address matters only to an agent at home.
  await expect(page.getByTestId("agent-home-warning")).toHaveCount(0);
  await sheet.getByRole("button", { name: "Home computer", exact: true }).click();
  await expect(page.getByTestId("agent-home-warning")).toBeVisible();
  await sheet.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByTestId("agent-prompt")).toContainText("pairing code is");
  await expect(page.getByTestId("agent-home-warning")).toBeVisible();
});

test("narrows paired devices by person and by access, the Rules page's way", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page, "nick");
  const now = Date.now();
  const device = (id: string, displayName: string, clientType: string, scope: string, actsAs: string) => ({
    id,
    displayName,
    clientType,
    scope,
    actsAs: { username: actsAs.toLowerCase(), displayName: actsAs },
    parentDeviceId: null,
    enrolledAt: new Date(now - 3 * 86_400_000).toISOString(),
    lastSeenAt: new Date(now - 10 * 60_000).toISOString(),
    revokedAt: null,
    pairedVia: null,
    edgeTokens: [],
    sessions: [{ id: `s-${id}`, username: actsAs.toLowerCase(), expiresAt: new Date(now + 80 * 86_400_000).toISOString(), createdAt: new Date(now).toISOString() }],
  });
  // Pairing another administrator's phone needs a second administrator, so the list carries these as FamilyFi sends them.
  const devices = [
    device("filter-phone", "Kitchen iPhone", "app", "app:full", "Nick"),
    device("filter-watch", "Kitchen Watch", "app-watch", "app:rulesOnly", "Nick"),
    device("filter-ipad", "Studio iPad", "app", "app:full", "Melinda"),
    device("filter-agent", "Claude", "agent", "agent:readOnly", "Melinda"),
    { ...device("filter-old", "Old iPad", "app", "app:full", "Melinda"), revokedAt: new Date(now - 86_400_000).toISOString() },
  ];
  await page.route(/\/api\/v1\/paired\/devices(\?.*)?$/, (route) => (route.request().method() === "GET" ? route.fulfill({ json: { devices } }) : route.fallback()));
  await page.goto("/pair");
  const card = page.getByTestId("paired-devices");
  const names = async () => (await card.getByTestId("phone-row").allTextContents()).map((row) => devices.find((item) => row.startsWith(item.displayName))?.displayName);
  // The agent is Pair Agent's, so neither its row nor its Read only access is here.
  await expect(card.getByTestId("phone-row")).toHaveCount(3);
  await expect(page.getByRole("group", { name: "Show devices for" }).getByRole("button")).toHaveText(["Everyone", "Melinda", "Nick"]);
  await expect(page.getByRole("group", { name: "Show devices with" }).getByRole("button")).toHaveText(["Any access", "Full access", "Rules only"]);
  await shot(page, "device-filters");

  await page.getByTestId("device-person-account:melinda").click();
  await expect(page.getByTestId("device-person-account:melinda")).toHaveAttribute("aria-pressed", "true");
  await expect(card.getByTestId("phone-row")).toHaveCount(1);
  expect(await names()).toEqual(["Studio iPad"]);

  // On the web, Remove all revoked removes only the revoked devices shown, so it stays while the chips narrow the list.
  await card.getByRole("button", { name: "Show revoked (1)" }).click();
  await expect(card.getByTestId("phones-remove-revoked")).toBeVisible();
  await card.getByRole("button", { name: "Hide revoked (1)" }).click();

  await page.getByTestId("device-access-Full access").click();
  await expect(card.getByTestId("phone-row")).toHaveCount(1);
  expect(await names()).toEqual(["Studio iPad"]);
  await shot(page, "device-filters-narrowed");

  await page.getByTestId("device-access-Rules only").click();
  await expect(card.getByTestId("phone-row")).toHaveCount(0);
  await expect(card).toContainText("No paired devices match these filters.");

  await page.getByTestId("device-person-all").click();
  await expect(card.getByTestId("phone-row")).toHaveCount(1);
  expect(await names()).toEqual(["Kitchen Watch"]);

  await page.getByTestId("device-access-all").click();
  await card.getByRole("button", { name: "Show revoked (1)" }).click();
  await expect(card.getByTestId("phones-remove-revoked")).toBeVisible();
});
