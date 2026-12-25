import AxeBuilder from "@axe-core/playwright";

import { expect, test, type Page } from "./fixtures";

import { answerConfirm } from "./confirm-dialog";

const password = process.env.FAMILYFI_DEFAULT_PASSWORD;
const shots = process.env.ASKS_SCREENSHOT_DIR;

// Remote access publishes one route for the whole household, and Settings' waits are the
// household's, so these run one at a time.
test.describe.configure({ mode: "serial" });

async function signIn(page: Page) {
  test.skip(!password, "FAMILYFI_DEFAULT_PASSWORD is required for browser tests");
  const login = await page.request.post("/api/v1/auth/login", { data: { username: "admin", password, client: "browser" } });
  expect(login.ok()).toBe(true);
}

async function csrf(page: Page): Promise<Record<string, string>> {
  const value = (await page.context().cookies()).find((cookie) => cookie.name === "familyfi_csrf")?.value ?? "";
  return { "x-csrf-token": value, "content-type": "application/json" };
}

/** Screenshots for review, when `ASKS_SCREENSHOT_DIR` names a folder for them. */
async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}-${test.info().project.name}.png`, fullPage: true });
}

/**
 * WCAG 2.1 A and AA with axe, as tests/browser/accessibility.spec.ts holds every page; only within
 * `within` when it is given, such as an open sheet.
 */
async function expectAccessible(page: Page, what: string, within?: string) {
  const builder = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  const result = await (within ? builder.include(within) : builder).analyze();
  const problems = result.violations.flatMap((violation) => violation.nodes.map((node) => `${violation.id} at ${node.target.join(" ")}: ${violation.help}`));
  expect(problems, `${what} accessibility`).toEqual([]);
}

type Group = { id: string; name: string; kind: string; ask?: unknown };

async function cassie(page: Page): Promise<Group> {
  const { groups } = (await (await page.request.get("/api/v1/groups")).json()) as { groups: Group[] };
  const group = groups.find((item) => item.kind === "family" && item.name === "Cassie");
  expect(group, "the seed household has Cassie").toBeTruthy();
  return group!;
}

/**
 * Cassie's phone asked to be unblocked a few minutes ago. A child's phone can't pair in a browser
 * test, so the household's answer carries the ask as FamilyFi sends it (`Group.ask`).
 */
async function withWaitingAsk(page: Page, group: Group, about: { about: "pause" } | { about: "rule"; ruleId: string; minutes: number } = { about: "pause" }) {
  const at = new Date(Date.now() - 5 * 60_000).toISOString();
  const expiresAt = new Date(Date.now() + 55 * 60_000).toISOString();
  const ask = { id: "ask-browser", ...about, state: "waiting", at, expiresAt };
  const declined: unknown[] = [];
  await page.route(/\/api\/v1\/groups(\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as { groups: Group[] };
    const answered = declined.length > 0;
    body.groups = body.groups.map((item) => (item.id === group.id ? { ...item, ask: answered ? { ...ask, state: "no", answeredAt: new Date().toISOString() } : ask } : item));
    await route.fulfill({ response, json: body });
  });
  await page.route(`**/api/v1/groups/${group.id}/asks/${ask.id}/answer`, async (route) => {
    declined.push(route.request().postDataJSON());
    // A no answers with the group with its ask closed, as FamilyFi sends it.
    await route.fulfill({ json: { group: { ...group, ask: { ...ask, state: "no", answeredAt: new Date().toISOString() } } } });
  });
  return declined;
}

test("a child's ask shows on their card and page, and Not now answers it", async ({ page }) => {
  await signIn(page);
  const group = await cassie(page);
  // Cassie is paused, so her card's button, and the yes, is Unblock.
  expect((await page.request.post(`/api/v1/groups/${group.id}/block`, { headers: await csrf(page), data: {} })).ok()).toBe(true);
  const declined = await withWaitingAsk(page, group);

  await page.goto("/family");
  // A strip under the card's header: what was asked and when, and Answer.
  await expect(page.getByTestId(`group-ask-line-${group.id}`)).toHaveText(/^Asked to be unblocked · \d{1,2}:\d\d [AP]M$/);
  await expect(page.getByTestId(`group-ask-${group.id}`)).toHaveText("Answer");
  await shot(page, "family-ask-line");
  await expectAccessible(page, "the family card with an ask");

  await page.goto(`/family/${group.id}`);
  await page.getByTestId(`group-ask-${group.id}`).click();
  const sheet = page.getByRole("dialog", { name: "Cassie asked to be unblocked" });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText(/Asked at \d{1,2}:\d\d [AP]M\. It closes at \d{1,2}:\d\d [AP]M if no one answers\./);
  await expect(sheet.getByRole("button", { name: /^Unblock/ })).toBeVisible();
  await shot(page, "ask-sheet");
  await expectAccessible(page, "the answer sheet", "[role=dialog]");

  await sheet.getByRole("button", { name: /^Not now/ }).click();
  await expect(sheet).toHaveCount(0);
  expect(declined).toEqual([{ answer: "no" }]);
  await expect(page.getByTestId(`group-ask-${group.id}`)).toHaveCount(0);
  expect((await page.request.post(`/api/v1/groups/${group.id}/resume`, { headers: await csrf(page), data: { of: "block" } })).ok()).toBe(true);
});

test("a child's ask to unblock opens the card's own Unblock sheet when there is a time to choose", async ({ page }) => {
  await signIn(page);
  const group = await cassie(page);
  // Paused, with a rule of her own blocking her now: the card's Unblock asks how long.
  const headers = await csrf(page);
  const rule = await page.request.post("/api/v1/rules", {
    headers,
    data: { name: "Browser homework", kind: "internet", groupIds: [group.id], mode: "always" },
  });
  expect(rule.ok()).toBe(true);
  const ruleId = ((await rule.json()) as { rule: { id: string } }).rule.id;
  expect((await page.request.post(`/api/v1/groups/${group.id}/block`, { headers, data: {} })).ok()).toBe(true);
  try {
    await withWaitingAsk(page, group);
    await page.goto(`/family/${group.id}`);
    await page.getByTestId(`group-ask-${group.id}`).click();
    const ask = page.getByRole("dialog", { name: "Cassie asked to be unblocked" });
    await ask.getByRole("button", { name: /^Unblock/ }).click();
    await expect(ask).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "Unblock Cassie?" })).toBeVisible();
    await shot(page, "ask-unblock-sheet");
  } finally {
    await page.request.post(`/api/v1/groups/${group.id}/resume`, { headers, data: { of: "block" } });
    await page.request.delete(`/api/v1/rules/${ruleId}`, { headers });
  }
});

test("Pair FamilyFi Me sets how long an ask waits and how soon they can ask again", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const before = (await (await page.request.get("/api/v1/settings/household")).json()) as { household: { askTimeoutMinutes: number; askWaitMinutes: number } };
  try {
    // The waits moved from Settings to Pair FamilyFi Me, with the rest of FamilyFi Me.
    await page.goto("/settings");
    await expect(page.getByTestId("settings-alerts").first()).toBeVisible();
    await expect(page.getByTestId("settings-asks")).toHaveCount(0);
    await page.goto("/pair-me");
    const card = page.getByTestId("settings-asks");
    await expect(card).toContainText("Asking for more time");
    await card.getByLabel("An ask waits for an answer").selectOption("120");
    await expect.poll(async () => ((await (await page.request.get("/api/v1/settings/household")).json()) as typeof before).household.askTimeoutMinutes).toBe(120);
    await card.getByLabel("After Not now, they can ask again").selectOption("0");
    await expect.poll(async () => ((await (await page.request.get("/api/v1/settings/household")).json()) as typeof before).household.askWaitMinutes).toBe(0);
    await shot(page, "settings-asks");
  } finally {
    await page.request.put("/api/v1/settings/household", {
      headers: await csrf(page),
      data: { askTimeoutMinutes: before.household.askTimeoutMinutes, askWaitMinutes: before.household.askWaitMinutes },
    });
  }
});

test("pairs FamilyFi Me for a family member from their page", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const group = await cassie(page);
  const headers = await csrf(page);
  const url = `https://me-${Date.now()}.tail1234.ts.net`;
  const route = ((await (await page.request.post("/api/v1/connection/endpoints", { headers, data: { url, transport: "tailscale", trustMode: "system", priority: 0 } })).json()) as { endpoint: { id: string } }).endpoint.id;
  try {
    // With no route published there is nothing to pair through, and the card says how to get one.
    await page.goto(`/family/${group.id}`);
    const card = page.getByTestId("child-phones");
    await expect(card).toContainText("Save an In-home access address in Settings › Household, or turn on remote access under Pair Device, then pair FamilyFi Me.");
    await expect(card.getByRole("button", { name: "Pair FamilyFi Me" })).toBeDisabled();

    await page.request.put("/api/v1/connection/tunnel", { headers, data: { mode: "named", endpointId: route } });
    await page.reload();
    await expect(card).toContainText("Pair FamilyFi Me on Cassie's phone so they can see their rules and ask you for more time.");
    await shot(page, "child-phones-empty");
    await card.getByRole("button", { name: "Pair FamilyFi Me" }).click();
    const sheet = page.getByRole("dialog", { name: "Pair FamilyFi Me" });
    await expect(sheet.getByLabel("For")).toHaveValue(group.id);
    await expect(sheet.getByLabel("Phone name")).toHaveValue("Cassie's phone");
    await shot(page, "pair-me-sheet");
    // The invite is for Cassie's group, never an account.
    const invited = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith("/api/v1/paired/invites"));
    await sheet.getByRole("button", { name: "Show pairing code" }).click();
    expect((await invited).postDataJSON()).toEqual({ clientType: "me", endpointId: route, displayName: "Cassie's phone", personId: group.id });
    const code = page.getByRole("dialog", { name: "Scan with FamilyFi Me" });
    await expect(code.getByTestId("pairing-code")).not.toBeEmpty();
    await shot(page, "pair-me-code");
    await code.getByRole("button", { name: "Cancel" }).click();
  } finally {
    await page.request.put("/api/v1/connection/tunnel", { headers, data: { mode: "off" } });
    await page.request.delete(`/api/v1/connection/endpoints/${route}`, { headers });
  }
});

test("a child's ask for time off a rule offers what they asked, the window's end, a time of your own and Not now", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const group = await cassie(page);
  const headers = await csrf(page);
  // A window from an hour ago to two hours from now in the household's time zone, so it is on, with
  // more than the asked 30 minutes left, whenever the test runs (overnight windows wrap).
  const { household } = (await (await page.request.get("/api/v1/settings/household")).json()) as { household: { timezone: string } };
  const clock = (offsetMinutes: number) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: household.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(Date.now() + offsetMinutes * 60_000));
  const created = await page.request.post("/api/v1/rules", {
    headers,
    data: { name: "Browser bedtime", kind: "internet", groupIds: [group.id], mode: "scheduled", windows: [{ name: "", days: [0, 1, 2, 3, 4, 5, 6], start: clock(-60), end: clock(120) }] },
  });
  expect(created.status()).toBe(201);
  const ruleId = ((await created.json()) as { rule: { id: string } }).rule.id;
  try {
    await withWaitingAsk(page, group, { about: "rule", ruleId, minutes: 30 });
    await page.goto(`/family/${group.id}`);
    await expect(page.getByTestId(`group-ask-line-${group.id}`)).toHaveText(/^Asked for 30 more minutes · /);
    await page.getByTestId(`group-ask-${group.id}`).click();
    const sheet = page.getByRole("dialog", { name: "Cassie asked for 30 more minutes" });
    await expect(sheet.getByRole("button", { name: /^Allow 30 minutes/ })).toBeVisible();
    await expect(sheet.getByRole("button", { name: /^Until Browser bedtime ends/ })).toBeVisible();
    await expect(sheet.getByRole("button", { name: /^Not now/ })).toBeVisible();
    await shot(page, "rule-ask-sheet");
    await sheet.getByRole("button", { name: /^For…/ }).click();
    await expect(sheet.getByRole("button", { name: "Allow", exact: true })).toBeVisible();
    await shot(page, "rule-ask-sheet-for");
    await sheet.getByRole("button", { name: "Cancel" }).click();

    // Allow as asked is a yes that names no time. The ask here is the test's, so the server gets
    // the rule lifted for 30 minutes instead.
    const allowed: unknown[] = [];
    await page.route(`**/api/v1/groups/${group.id}/asks/ask-browser/answer`, async (route) => {
      allowed.push(route.request().postDataJSON());
      await route.continue({ url: route.request().url().replace("/asks/ask-browser/answer", "/unblock"), postData: JSON.stringify({ ruleId, until: new Date(Date.now() + 30 * 60_000).toISOString() }) });
    });
    await page.getByTestId(`group-ask-${group.id}`).click();
    await page.getByRole("dialog", { name: "Cassie asked for 30 more minutes" }).getByRole("button", { name: /^Allow 30 minutes/ }).click();
    await expect.poll(() => allowed).toEqual([{ answer: "yes" }]);
    await expect(page.getByText(/^Browser bedtime is off for Cassie until/).filter({ visible: true })).toBeVisible();
  } finally {
    await page.request.delete(`/api/v1/rules/${ruleId}`, { headers });
  }
});

test("a family member's FamilyFi Me phone is listed on their page and can be revoked", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const group = await cassie(page);
  const phone = {
    id: "me-browser",
    displayName: "Cassie's phone",
    clientType: "me",
    scope: "me:askOnly",
    actsAs: null,
    person: { id: group.id, name: group.name },
    parentDeviceId: null,
    enrolledAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    lastSeenAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    revokedAt: null,
    pairedVia: null,
    edgeTokens: [],
    sessions: [{ id: "s1", username: "device:me-browser", expiresAt: new Date(Date.now() + 80 * 86_400_000).toISOString(), createdAt: new Date().toISOString() }],
  };
  // A child's phone can't pair in a browser test, so the list carries one as FamilyFi sends it.
  const revoked: string[] = [];
  await page.route(/\/api\/v1\/paired\/devices(\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as { devices: unknown[] };
    await route.fulfill({ response, json: { devices: revoked.length ? body.devices : [phone, ...body.devices] } });
  });
  let refuse = true;
  await page.route(`**/api/v1/paired/devices/${phone.id}`, async (route) => {
    // The first revoke fails, and its message stays after the list reloads.
    if (refuse) {
      refuse = false;
      return route.fulfill({ status: 409, json: { error: { code: "conflict", message: "That phone couldn't be revoked." } } });
    }
    revoked.push(route.request().method());
    await route.fulfill({ json: {} });
  });
  await page.goto(`/family/${group.id}`);
  const card = page.getByTestId("child-phones");
  await expect(card).toContainText("Cassie's phone");
  await expect(card).toContainText("Asks only");
  await expect(card).toContainText("For Cassie");
  // With remote access off, the card says why Pair FamilyFi Me is off, phones listed or not.
  await expect(card.getByRole("button", { name: "Pair FamilyFi Me" })).toBeDisabled();
  await expect(card).toContainText("turn on remote access");
  await card.scrollIntoViewIfNeeded();
  await shot(page, "child-phones-listed");
  await expectAccessible(page, "a family member's FamilyFi Me phones");
  await card.getByRole("button", { name: "Revoke" }).click();
  const reloaded = page.waitForResponse((response) => /\/api\/v1\/paired\/devices(\?.*)?$/.test(response.url()) && response.request().method() === "GET");
  await answerConfirm(page);
  await reloaded;
  await expect(page.getByRole("alert").filter({ hasText: "That phone couldn't be revoked." })).toBeVisible();
  await card.getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByTestId("confirm-dialog")).toBeVisible();
  await shot(page, "child-phone-revoke");
  expect(await answerConfirm(page)).toBe("Revoke Cassie's phone? FamilyFi Me on it signs out now and can't show Cassie's rules or ask for more time until it is paired again. Its Watch, if it has one, signs out too.");
  expect(revoked).toEqual(["DELETE"]);
  await expect(card).not.toContainText("Cassie's phone");
});

test("Pair FamilyFi Me and its pairing sheet fit a phone", { tag: "@phone" }, async ({ page }) => {
  await signIn(page);
  const headers = await csrf(page);
  const url = `https://me-phone-${Date.now()}.tail1234.ts.net`;
  const route = ((await (await page.request.post("/api/v1/connection/endpoints", { headers, data: { url, transport: "tailscale", trustMode: "system", priority: 0 } })).json()) as { endpoint: { id: string } }).endpoint.id;
  await page.request.put("/api/v1/connection/tunnel", { headers, data: { mode: "named", endpointId: route } });
  try {
    await page.goto("/pair-me");
    await expect(page.getByTestId("pair-me-header")).toBeEnabled();
    await expect(page.getByTestId("me-app-stores")).toContainText("Get FamilyFi Me");
    await shot(page, "pair-me-page");
    await expectAccessible(page, "Pair FamilyFi Me");
    await page.getByTestId("pair-me-header").click();
    const sheet = page.getByRole("dialog", { name: "Pair FamilyFi Me" });
    // Children first: the phone is most likely for one of them.
    await expect(sheet.getByLabel("Phone name")).toHaveValue("Cassie's phone");
    await shot(page, "pair-me-sheet");
    await expectAccessible(page, "the Pair FamilyFi Me sheet", "[role=dialog]");
    await sheet.getByRole("button", { name: "Cancel" }).click();
  } finally {
    await page.request.put("/api/v1/connection/tunnel", { headers, data: { mode: "off" } });
    await page.request.delete(`/api/v1/connection/endpoints/${route}`, { headers });
  }
});

test("Pair a TV takes the TV's code, refuses a mistyped one and waits for the TV to pair", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  // The lookup service the server asks for the TV's key is outside the test, so the invite and its
  // status are answered here; the server's side has its own integration tests.
  const sent: unknown[] = [];
  await page.route("**/api/v1/paired/invites", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status: 201, json: { invite: { id: "tv-invite", expiresAt: new Date(Date.now() + 600_000).toISOString() } } });
  });
  // The check step reads the TV's number, and a No cancels the code.
  const cancelled: string[] = [];
  let cancelFails = 0;
  await page.route("**/api/v1/paired/codes/*", async (route) => {
    const code = route.request().url().split("/").at(-1)!;
    if (route.request().method() === "DELETE" && cancelFails > 0) {
      cancelFails -= 1;
      return route.fulfill({ status: 502, json: { error: { code: "tv_unreachable", message: "Couldn't reach FamilyFi's lookup service to find the TV. Check FamilyFi is online, then try again." } } });
    }
    if (route.request().method() === "DELETE") {
      cancelled.push(code);
      return route.fulfill({ status: 204 });
    }
    await route.fulfill({ json: { check: code === "K7M2XP" ? "4821" : "1730" }, headers: { "cache-control": "no-store" } });
  });
  let claimed = false;
  await page.route("**/api/v1/paired/invites/tv-invite", (route) =>
    route.fulfill({ json: { invite: claimed ? { status: "claimed", device: { displayName: "Den TV" } } : { status: "pending" } } }),
  );

  // With no remote access published, a TV pairs over In-home access, as a phone does: the household's home route is answered here.
  let home = false;
  await page.route("**/api/v1/connection/tunnel", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as { tunnel?: { homeEndpointId?: string | null } };
    if (body.tunnel) body.tunnel.homeEndpointId = home ? "home-route" : null;
    await route.fulfill({ response, json: body });
  });
  await page.route("**/api/v1/connection/endpoints", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as { endpoints: Record<string, unknown>[] };
    const own = body.endpoints.filter((endpoint) => endpoint.id !== "home-route");
    const homeRoute = { ...(own[0] ?? {}), id: "home-route", url: "https://192.168.1.20:7003", transport: "lan", enabled: true };
    await route.fulfill({ response, json: { ...body, endpoints: home ? [...own, homeRoute] : own } });
  });

  await page.goto("/pair-me");
  const openSheet = async () => {
    await page.getByRole("button", { name: "More ways to connect" }).click();
    await page.getByTestId("pair-tv").click();
  };
  const sheet = page.getByRole("dialog", { name: "Pair a TV" });
  // With no route the sheet says so, as the page does, before anything is typed, and can't pair.
  await openSheet();
  await expect(sheet.getByTestId("pair-tv-no-route")).toBeVisible();
  await expect(sheet.getByTestId("pair-tv-no-route")).toContainText("Devices can’t reach FamilyFi yet");
  await expect(sheet.getByRole("button", { name: "Pair TV" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Cancel" }).click();

  home = true;
  await page.reload();
  await openSheet();
  await expect(sheet).toContainText("The TV can ask to be unblocked");
  await expect(sheet.getByTestId("pair-tv-no-route")).toHaveCount(0);
  // The route it pairs over, with the phone pairing sheet's note.
  await expect(sheet.getByTestId("pair-tv-route")).toContainText("https://192.168.1.20:7003");
  await expect(sheet.getByTestId("pair-tv-route")).toContainText("The TV must be on home Wi-Fi while it pairs.");

  // A 0 or an O is never in a TV's code, so it is refused before anything is sent.
  await sheet.getByLabel("Code on the TV").fill("K7M-20P");
  await sheet.getByRole("button", { name: "Pair TV" }).click();
  await expect(sheet.getByRole("alert")).toContainText("Enter the 6 letters and numbers the TV shows.");
  expect(sent).toEqual([]);

  // Changing the code clears what was wrong with the last one.
  await sheet.getByLabel("Code on the TV").fill("k7m-2xp");
  await expect(sheet.getByRole("alert")).toHaveCount(0);
  await sheet.getByLabel("Name").fill("Den TV");
  await expectAccessible(page, "the Pair a TV sheet", "[role=dialog]");
  await shot(page, "pair-tv");
  await sheet.getByRole("button", { name: "Pair TV" }).click();

  // The check step: the TV's number on the brand card, and nothing is sent until Yes.
  const check = page.getByRole("dialog", { name: "Does the TV show 4821?" });
  await expect(check).toContainText("Look for this number beside the code on the TV.");
  await expect(check.getByTestId("pair-tv-check-code")).toHaveText("Code K7M-2XP · Den TV");
  await expect(check.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  expect(sent).toEqual([]);
  await expectAccessible(page, "the Pair a TV check step", "[role=dialog]");
  await shot(page, "pair-tv-check");

  // A No whose cancel fails stays on the check step with the error, never saying the TV has a new code.
  cancelFails = 1;
  await check.getByRole("button", { name: "No, it’s different" }).click();
  await expect(check.getByRole("alert")).toContainText("Couldn't reach FamilyFi's lookup service");
  await expect(sheet.getByTestId("pair-tv-status")).toHaveCount(0);
  expect(cancelled).toEqual([]);

  // No again tries again: it sends nothing to the TV and cancels its code; the TV shows a new one.
  await check.getByRole("button", { name: "No, it’s different" }).click();
  await expect(sheet.getByTestId("pair-tv-status")).toHaveText("Nothing was sent to the TV. It shows a new code now. Enter it to try again.");
  expect(cancelled).toEqual(["K7M2XP"]);
  expect(sent).toEqual([]);
  await shot(page, "pair-tv-after-no");
  await sheet.getByRole("button", { name: "Enter new code" }).click();

  // Closing the check step is a No too.
  await sheet.getByLabel("Code on the TV").fill("r4t-9wn");
  await expect(sheet.getByLabel("Name")).toHaveValue("Den TV");
  // Escape the moment the step appears, before anything else can run, still closes this step and not the sheet.
  await page.evaluate(() => {
    const appears = new MutationObserver(() => {
      if (!document.querySelector("[role=dialog]")?.textContent?.includes("Does the TV show 1730?")) return;
      appears.disconnect();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    appears.observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await sheet.getByRole("button", { name: "Pair TV" }).click();
  await expect(sheet.getByTestId("pair-tv-status")).toContainText("Nothing was sent to the TV.");
  expect(cancelled).toEqual(["K7M2XP", "R4T9WN"]);
  await sheet.getByRole("button", { name: "Enter new code" }).click();

  // Closing after a failed cancel closes the sheet; the TV's code runs out on its own.
  await sheet.getByLabel("Code on the TV").fill("r4t-9wn");
  await sheet.getByRole("button", { name: "Pair TV" }).click();
  const again = page.getByRole("dialog", { name: "Does the TV show 1730?" });
  await expect(again).toBeVisible();
  cancelFails = 1;
  await page.keyboard.press("Escape");
  await expect(again.getByRole("alert")).toContainText("Couldn't reach FamilyFi's lookup service");
  await page.keyboard.press("Escape");
  await expect(again).toHaveCount(0);
  expect(cancelled).toEqual(["K7M2XP", "R4T9WN"]);
  await openSheet();
  await sheet.getByLabel("Name").fill("Den TV");

  // Yes pairs, with the number the parent saw.
  await sheet.getByLabel("Code on the TV").fill("k7m-2xp");
  await sheet.getByRole("button", { name: "Pair TV" }).click();
  await page.getByRole("dialog", { name: "Does the TV show 4821?" }).getByRole("button", { name: "Yes, pair Den TV" }).click();
  await expect(sheet.getByTestId("pair-tv-status")).toContainText("Waiting");
  expect(sent).toEqual([expect.objectContaining({ clientType: "me-tv", tvCode: "K7M2XP", check: "4821", displayName: "Den TV", endpointId: "home-route" })]);
  claimed = true;
  await expect(sheet.getByTestId("pair-tv-status")).toContainText("Den TV");
  // Once paired, the sheet ends on one Done.
  await expect(sheet.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Done" }).click();
});

test("Checkup's Choose it on Devices asks in a sheet over Devices, offers devices that are off, and links FamilyFi Me to the one chosen", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const group = await cassie(page);
  const phone = { id: "me-unmatched", displayName: "Cassie's iPad", clientType: "me", scope: "me:askOnly", person: { id: group.id, name: group.name }, networkMac: null, revokedAt: null };
  // A child's phone can't pair in a browser test, so FamilyFi Me's record is answered as FamilyFi sends it.
  const chosen: unknown[] = [];
  let networkMac: string | null = null;
  let failRead = true;
  await page.route(`**/api/v1/paired/devices/${phone.id}`, async (route) => {
    // The first read fails, and Try again reads it again.
    if (failRead && route.request().method() === "GET") {
      failRead = false;
      return route.fulfill({ status: 500, json: { error: { code: "internal", message: "FamilyFi had a problem." } } });
    }
    if (route.request().method() === "PATCH") {
      chosen.push(route.request().postDataJSON());
      networkMac = (route.request().postDataJSON() as { networkMac: string }).networkMac;
    }
    return route.fulfill({ json: { device: { ...phone, networkMac, ...(networkMac ? { networkMacSource: "chosen" } : {}) } } });
  });
  let checkupRan = false;
  await page.route("**/api/v1/checkup/run", async (route) => {
    checkupRan = true;
    await route.fulfill({ json: { findings: [], passed: [], skipped: [] } });
  });
  await page.goto(`/devices?me=${phone.id}`);
  await expect(page.getByTestId("me-device-load-failed")).toContainText("FamilyFi had a problem.");
  await page.getByTestId("me-device-retry").click();
  const sheet = page.getByRole("dialog", { name: "Which device is Cassie's iPad?" });
  await expect(sheet).toBeVisible();
  await expectAccessible(page, "Choosing FamilyFi Me's device", '[data-testid="me-device-dialog"]');
  // The seed household has Cassie's Kindle off and in Cassie's group: it is offered, saying when it was last seen.
  const group1 = sheet.getByRole("radiogroup", { name: "In Cassie’s group" });
  const kindle = group1.getByRole("radio", { name: /^Cassie's Kindle, Offline/ });
  await expect(kindle).toBeVisible();
  // Its address is on the row too: two devices can share a name and a state.
  await expect(kindle).toHaveAccessibleName(/^Cassie's Kindle, Offline.* · \d+\.\d+\.\d+\.\d+$/);
  await expect(sheet.getByRole("radiogroup", { name: "In no group" })).toBeVisible();
  // Nothing is chosen until a row is tapped.
  await expect(sheet.getByRole("button", { name: "Put it in Cassie" })).toBeDisabled();
  await shot(page, "me-device-choose");
  await kindle.click();
  await expect(kindle).toHaveAttribute("aria-checked", "true");
  const mac = (await kindle.getAttribute("data-testid"))!.replace("me-device-option-", "");
  await sheet.getByRole("button", { name: "This is Cassie's iPad" }).click();
  await expect(page.getByTestId("me-device-linked")).toContainText("in Cassie’s group now");
  expect(chosen).toEqual([{ networkMac: mac }]);
  await expect.poll(() => checkupRan).toBe(true);
  await shot(page, "me-device-linked");
  // Done closes the sheet and drops the link, so Devices doesn't ask again when it is opened later.
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/devices$/);
  await page.goto("/checkup");
  await page.goto("/devices");
  await expect(page.getByTestId("me-device-dialog")).toHaveCount(0);
});

test("Choose it on Devices closes on Cancel and doesn't come back", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const group = await cassie(page);
  const phone = { id: "me-cancel", displayName: "Cassie's iPad", clientType: "me", scope: "me:askOnly", person: { id: group.id, name: group.name }, networkMac: null, revokedAt: null };
  await page.route(`**/api/v1/paired/devices/${phone.id}`, (route) => route.fulfill({ json: { device: phone } }));
  await page.goto(`/devices?me=${phone.id}&filter=loose`);
  const sheet = page.getByRole("dialog", { name: "Which device is Cassie's iPad?" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toHaveCount(0);
  // Only the sheet's own parameter goes.
  await expect(page).toHaveURL(/\/devices\?filter=loose$/);
});

test("Choose it on Devices says there's nothing to choose for FamilyFi Me that was removed since", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const group = await cassie(page);
  const phone = { id: "me-revoked", displayName: "Cassie's iPad", clientType: "me", scope: "me:askOnly", person: { id: group.id, name: group.name }, networkMac: null, revokedAt: "2026-12-04T10:00:00Z" };
  await page.route(`**/api/v1/paired/devices/${phone.id}`, (route) => route.fulfill({ json: { device: phone } }));
  await page.goto(`/devices?me=${phone.id}`);
  const sheet = page.getByRole("dialog", { name: "Which device is it?" });
  await expect(sheet.getByTestId("me-device-nothing")).toContainText("nothing to choose");
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/devices$/);
});

test("Choose it on Devices still offers a choice when FamilyFi Me's device was forgotten", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const group = await cassie(page);
  // Matched once to a device FamilyFi has since forgotten: Checkup counts it as unmatched, so it is chosen again.
  const phone = { id: "me-forgotten", displayName: "Cassie's iPad", clientType: "me", scope: "me:askOnly", person: { id: group.id, name: group.name }, networkMac: "02:00:00:00:99:99", networkMacSource: "seen", revokedAt: null };
  await page.route(`**/api/v1/paired/devices/${phone.id}`, (route) => route.fulfill({ json: { device: phone } }));
  await page.goto(`/devices?me=${phone.id}`);
  await expect(page.getByRole("dialog", { name: "Which device is Cassie's iPad?" }).getByRole("radio").first()).toBeVisible();
});

test("Choose it on Devices says it's done once FamilyFi matches FamilyFi Me itself", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const group = await cassie(page);
  // The paired record was read before FamilyFi matched it; the household's devices already mark the match.
  const phone = { id: "me-matched", displayName: "Cassie's iPad", clientType: "me", scope: "me:askOnly", person: { id: group.id, name: group.name }, networkMac: null, revokedAt: null };
  await page.route(`**/api/v1/paired/devices/${phone.id}`, (route) => route.fulfill({ json: { device: phone } }));
  await page.route(/\/api\/v1\/devices(\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as { devices: { mac: string; hostname: string | null; groupId: string | null; pairedApp?: unknown }[] };
    const devices = body.devices.map((device) =>
      device.hostname === "Cassie's iPad" && device.groupId === group.id ? { ...device, pairedApp: { id: phone.id, clientType: "me", displayName: phone.displayName, groupId: group.id, person: group.name } } : device,
    );
    expect(devices.some((device) => device.pairedApp)).toBe(true);
    await route.fulfill({ response, json: { ...body, devices } });
  });
  await page.goto(`/devices?me=${phone.id}`);
  await expect(page.getByTestId("me-device-linked")).toContainText("in Cassie’s group now");
  await expect(page.getByRole("radio")).toHaveCount(0);
});

test("Pair FamilyFi Me lists only its paired phones and pairs one for a person; Pair Device leaves them out", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const group = await cassie(page);
  const headers = await csrf(page);
  const phone = {
    id: "me-listed",
    displayName: "Cassie's iPad",
    clientType: "me",
    scope: "me:askOnly",
    actsAs: null,
    person: { id: group.id, name: group.name },
    protection: "on",
    parentDeviceId: null,
    enrolledAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    lastSeenAt: new Date(Date.now() - 10 * 60_000).toISOString(),
    revokedAt: null,
    pairedVia: null,
    edgeTokens: [],
    sessions: [{ id: "s1", username: "device:me-listed", expiresAt: new Date(Date.now() + 80 * 86_400_000).toISOString(), createdAt: new Date().toISOString() }],
  };
  // FamilyFi Me can't pair in a browser test, so the list carries one as FamilyFi sends it.
  await page.route(/\/api\/v1\/paired\/devices(\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as { devices: unknown[] };
    await route.fulfill({ response, json: { devices: [phone, ...body.devices] } });
  });
  const url = `https://me-page-${Date.now()}.tail1234.ts.net`;
  const route = ((await (await page.request.post("/api/v1/connection/endpoints", { headers, data: { url, transport: "tailscale", trustMode: "system", priority: 0 } })).json()) as { endpoint: { id: string } }).endpoint.id;
  await page.request.put("/api/v1/connection/tunnel", { headers, data: { mode: "named", endpointId: route } });
  try {
    await page.goto("/pair-me");
    // Paired devices lists FamilyFi Me phones only, each saying whom it is for; no row per person.
    const phones = page.getByTestId("me-phones");
    await expect(phones).toContainText("Cassie's iPad");
    await expect(phones).toContainText("Screen Time on");
    await expect(phones).toContainText("For Cassie");
    await expect(phones).not.toContainText(/\bchild(ren)?\b/i);
    await shot(page, "pair-me-page");
    await expectAccessible(page, "Pair FamilyFi Me");
    // The header's Pair FamilyFi Me asks which person.
    await page.getByTestId("pair-me-header").click();
    const sheet = page.getByRole("dialog", { name: "Pair FamilyFi Me" });
    await expect(sheet.getByLabel("For")).toBeVisible();
    await sheet.getByRole("button", { name: "Cancel" }).click();

    // Pair Device lists the household's own devices and agents, not FamilyFi Me phones.
    await page.goto("/pair");
    await expect(page.getByTestId("paired-devices")).toBeVisible();
    await expect(page.getByTestId("paired-devices")).not.toContainText("Cassie's iPad");
    await expect(page.getByTestId("paired-devices")).toContainText("FamilyFi Me phones are on Pair FamilyFi Me.");
    await expect(page.getByTestId("pair-me")).toHaveCount(0);

    // The Family page's Pair FamilyFi Me opens the same sheet, which asks which person.
    await page.goto("/family");
    await page.getByTestId("family-pair-me").click();
    await expect(page.getByRole("dialog", { name: "Pair FamilyFi Me" }).getByLabel("For")).toBeVisible();
    await shot(page, "family-pair-me");
  } finally {
    await page.request.put("/api/v1/connection/tunnel", { headers, data: { mode: "off" } });
    await page.request.delete(`/api/v1/connection/endpoints/${route}`, { headers });
  }
});

test("the Family page's Pair FamilyFi Me says remote access comes first while none is published", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.goto("/family");
  await page.getByTestId("family-pair-me").click();
  const sheet = page.getByRole("dialog", { name: "Pair FamilyFi Me" });
  await expect(sheet).toContainText("Save an In-home access address in Settings › Household, or turn on remote access under Pair Device, then pair FamilyFi Me.");
  await sheet.getByRole("link", { name: "Open Pair Device" }).click();
  await expect(page).toHaveURL(/\/pair$/);
});

test("the Family page's Pair FamilyFi Me says so when remote access can't be read, and tries again", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  let fail = true;
  await page.route("**/api/v1/connection/tunnel", async (route) => {
    if (fail) return route.fulfill({ status: 500, json: { error: { code: "internal", message: "Could not load remote access." } } });
    return route.fallback();
  });
  await page.goto("/family");
  await page.getByTestId("family-pair-me").click();
  const sheet = page.getByRole("dialog", { name: "Pair FamilyFi Me" });
  const alert = sheet.getByRole("alert");
  await expect(alert).toContainText("Could not load remote access.");
  fail = false;
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(sheet).toContainText("Save an In-home access address in Settings › Household, or turn on remote access under Pair Device, then pair FamilyFi Me.");
});

test("Pair FamilyFi Me says why it can't pair yet, and opens In-home access", { tag: "@phone" }, async ({ page }) => {
  await signIn(page);
  const headers = await csrf(page);
  const url = `https://me-none-${Date.now()}.tail1234.ts.net`;
  const route = ((await (await page.request.post("/api/v1/connection/endpoints", { headers, data: { url, transport: "tailscale", trustMode: "system", priority: 0 } })).json()) as { endpoint: { id: string } }).endpoint.id;
  try {
    // No route yet: the button is off, and the notice under the header says why, on a touch screen too.
    await page.goto("/pair-me");
    const notice = page.getByTestId("pair-me-no-route");
    await expect(notice).toContainText("Devices can’t reach FamilyFi yet");
    await expect(notice).toContainText("Save FamilyFi’s address on your home network under In-home access, or turn on remote access on Pair Device. Then you can pair FamilyFi Me.");
    await expect(page.getByTestId("pair-me-header")).toBeDisabled();
    await expect(page.getByTestId("me-phones")).not.toContainText("Save an In-home access address");
    await shot(page, "pair-me-no-route");
    await expectAccessible(page, "Pair FamilyFi Me with no route");
    await notice.getByRole("button", { name: "Open In-home access" }).click();
    await expect(page).toHaveURL(/\/settings#in-home-access$/);
    await expect(page.locator("#in-home-access")).toBeInViewport();

    // Once a route is published the notice goes and the button works.
    await page.request.put("/api/v1/connection/tunnel", { headers, data: { mode: "named", endpointId: route } });
    await page.goto("/pair-me");
    await expect(page.getByTestId("pair-me-header")).toBeEnabled();
    await expect(page.getByTestId("pair-me-no-route")).toHaveCount(0);
  } finally {
    await page.request.put("/api/v1/connection/tunnel", { headers, data: { mode: "off" } });
    await page.request.delete(`/api/v1/connection/endpoints/${route}`, { headers });
  }
});

test("Pair FamilyFi Me's Shared Things switch shows a Thing in FamilyFi Me", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const headers = await csrf(page);
  const { groups } = (await (await page.request.get("/api/v1/groups")).json()) as { groups: (Group & { kidsCanAsk?: boolean })[] };
  const thing = groups.find((item) => item.kind === "things" && !item.kidsCanAsk);
  expect(thing, "the seed household has a Thing not shown in FamilyFi Me").toBeTruthy();
  try {
    await page.goto("/pair-me");
    const toggle = page.getByRole("switch", { name: `Show ${thing!.name} in FamilyFi Me` });
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await expect
      .poll(async () => ((await (await page.request.get(`/api/v1/groups/${thing!.id}`)).json()) as { group: { kidsCanAsk?: boolean } }).group.kidsCanAsk)
      .toBe(true);
  } finally {
    await page.request.put(`/api/v1/groups/${thing!.id}`, { headers, data: { kidsCanAsk: false } });
  }
});
