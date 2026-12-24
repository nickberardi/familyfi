import { expect, test, type Locator, type Page } from "./fixtures";
import type { UpdateCheck, UpdateRun, UpdateSettings } from "@/lib/types";

import { answerConfirm } from "./confirm-dialog";

const password = process.env.FAMILYFI_DEFAULT_PASSWORD;
const username = "admin";

test.beforeAll(async ({ request }) => {
  const health = await request.get("/api/v1/health");
  if (!health.ok()) {
    throw new Error(`FamilyFi is not reachable (${health.status()}). Start make dev or set PLAYWRIGHT_BASE_URL.`);
  }
});

async function signIn(page: Page) {
  test.skip(!password, "FAMILYFI_DEFAULT_PASSWORD is required for browser tests");
  const login = await page.request.post("/api/v1/auth/login", {
    data: { username, password, client: "browser" },
  });
  if (!login.ok()) {
    const body = (await login.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(`login failed (${login.status()}): ${body.error?.message ?? "no error body"}`);
  }
}

async function csrfHeaders(page: Page): Promise<Record<string, string>> {
  const cookies = await page.context().cookies();
  const csrf = cookies.find((c) => c.name === "familyfi_csrf")?.value;
  if (!csrf) throw new Error("missing familyfi_csrf cookie after login");
  return { "x-csrf-token": csrf, "content-type": "application/json" };
}

test("sign-in and household pages", async ({ page }) => {
  test.skip(!password, "FAMILYFI_DEFAULT_PASSWORD is required for browser tests");
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "FamilyFi" })).toBeVisible();
  await expect(page.getByText(/v\d+\.\d+\.\d+/)).toBeVisible();
  const usernameBox = page.getByLabel("Username");
  await expect(usernameBox).toHaveCSS("font-size", "16px");

  // Through the form, as a person signs in: a refused sign-in is reported, and Return submits. The
  // refusal is answered here, so no failure counts toward the sign-in throttle.
  await page.route("**/api/v1/auth/login", (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "invalid_credentials", message: "Invalid username or password." } }),
    }),
  );
  await usernameBox.fill("admin");
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByLabel("Password").press("Enter");
  await expect(page.getByTestId("sign-in-error")).toHaveText("Invalid username or password.");
  await page.unroute("**/api/v1/auth/login");
  await page.getByLabel("Password").fill(password!);
  await page.getByLabel("Password").press("Enter");
  // The seed household has Setup steps left (its Unassigned devices on a managed network, a step that can't be skipped), so FamilyFi opens on Setup.
  await expect(page).toHaveURL(/\/finish-setup/);
  await expect(page.getByRole("heading", { name: "Setup" })).toBeVisible();

  for (const path of ["/things", "/rules", "/devices", "/sync", "/settings", "/diagnostics", "/reference"]) {
    await page.goto(path);
    await expect(page.locator("body")).not.toContainText("Something went wrong");
  }
  await expect(page).toHaveURL(/\/reference/);
  await expect(page.getByRole("heading", { name: "FamilyFi API", exact: true })).toBeVisible();

  await page.goto("/rules");
  await expect(page.getByRole("heading", { name: "Rules" })).toBeVisible();
  if (test.info().project.name === "phone") {
    // The sidebar is hidden on phone; Rules is reached through the hamburger drawer.
    // The hidden sidebar carries the same link, so this scopes to the drawer itself.
    await page.getByRole("button", { name: "Open navigation" }).click();
    const drawer = page.getByRole("dialog", { name: "Navigation" });
    await expect(drawer.getByRole("link", { name: "Rules" })).toBeVisible();
    await drawer.getByRole("link", { name: "Rules" }).click();
  } else {
    await expect(page.getByRole("link", { name: "Rules" }).first()).toBeVisible();
  }

  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByText("About", { exact: true })).toHaveCount(0);
});

test("the sidebar's notices collapse into one row when the rail is short", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1280, height: 1200 });
  await page.goto("/family");
  const rail = page.locator("aside");
  const row = rail.locator("button[aria-haspopup=dialog]");
  // With room, the cards show in full.
  await expect(rail.getByTestId("sync-status")).toBeVisible();
  await expect(row).toHaveCount(0);

  await page.setViewportSize({ width: 1280, height: 480 });
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await expect(rail.getByTestId("sync-status")).toBeHidden();
  await row.click();
  const popover = rail.getByRole("dialog");
  await expect(popover.getByTestId("sync-status")).toBeVisible();
  await expect(popover).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
  await expect(row).toBeFocused();

  await row.click();
  await expect(popover).toBeVisible();
  await page.getByRole("heading", { level: 1 }).click();
  await expect(popover).toHaveCount(0);

  await page.setViewportSize({ width: 1280, height: 1200 });
  await expect(rail.getByTestId("sync-status")).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("reconciling from the collapsed notices keeps the row, and Escape returns focus to it", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  // A failed sync, so its card offers Sync now; the write that follows changes what it says.
  await page.route("**/api/v1/sync", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    body.connectionStatus = "error";
    body.lastRun = { ...(body.lastRun ?? {}), status: "failed", error: "The gateway refused the policy." };
    await route.fulfill({ response, json: body });
  });
  await page.setViewportSize({ width: 1280, height: 480 });
  await page.goto("/family");
  const rail = page.locator("aside");
  const row = rail.locator("button[aria-haspopup=dialog]");
  await row.click();
  const popover = rail.getByRole("dialog");
  await popover.getByTestId("sync-reconcile").click();
  await expect(popover.getByTestId("sync-reconcile")).toBeEnabled();
  await expect(popover).toBeVisible();
  // The button is disabled while the write runs, which drops focus; from the card, Escape returns it to the row.
  await popover.getByTestId("sync-reconcile").focus();
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);
  await expect(row).toBeFocused();
});

test("a sidebar section collapses, stays collapsed, and opens when one of its pages is visited", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.goto("/family");
  const rail = page.locator("aside");
  const network = rail.getByRole("button", { name: /^Network/ });
  const devices = rail.getByRole("link", { name: /^Devices/ });
  await expect(network).toHaveAttribute("aria-expanded", "true");
  await network.click();
  await expect(network).toHaveAttribute("aria-expanded", "false");
  await expect(devices).toBeHidden();

  await page.reload();
  await expect(network).toHaveAttribute("aria-expanded", "false");
  await expect(devices).toBeHidden();

  await page.goto("/devices");
  await expect(network).toHaveAttribute("aria-expanded", "true");
  await expect(devices).toBeVisible();
});

test("Checkup, not the sidebar, says an update is ready, and its Update opens the install card", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  // Tall enough that the rail shows its cards in full rather than collapsed into one row.
  await page.setViewportSize({ width: 1280, height: 1000 });
  const update: UpdateCheck = {
    status: "ok",
    available: true,
    currentVersion: "0.5.1",
    latestVersion: "0.6.0",
    releaseUrl: "https://github.com/nickberardi/familyfi/releases/tag/v0.6.0",
    releaseNotes: "## New\n- Pair Device page\n\n## Fixed\n- Quarantine pill wording",
    checkedAt: "2026-09-22T12:00:00.000Z",
    lastSuccessfulAt: "2026-09-22T12:00:00.000Z",
    error: null,
  };
  await page.route("**/api/v1/health", async (route) => {
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ status: "ok", db: "ok", version: "0.5.1", revision: 0, update }) });
  });
  // Answer as the server does once its update check found the newer release.
  await page.route("**/api/v1/checkup", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { checkup: { findings: Record<string, unknown>[] } };
    // The server's own update check may have found a real release by now; this one stands in for it.
    body.checkup.findings = body.checkup.findings.filter((finding) => finding.id !== "update_available");
    body.checkup.findings.unshift({
      id: "update_available",
      check: "update_available",
      kind: "problem",
      details: { currentVersion: "0.5.1", latestVersion: "0.6.0" },
      message: { key: "checkup.update_available", text: "FamilyFi v0.6.0 is ready" },
      firstSeenAt: "2026-09-22T12:00:00.000Z",
      lastSeenAt: "2026-09-22T12:00:00.000Z",
      dismissed: false,
    });
    await route.fulfill({ response, json: body });
  });
  await page.goto("/family");
  await expect(page.getByRole("heading", { name: "Family" })).toBeVisible();
  // The rail says nothing about the release; only Checkup does.
  await expect(page.locator("aside").getByText(/v0\.6\.0/)).toHaveCount(0);

  await page.goto("/checkup");
  const row = page.getByTestId("checkup-finding-update_available");
  await expect(row).toContainText("FamilyFi v0.6.0 is ready");
  await expect(row).toContainText("You’re on v0.5.1.");
  await row.getByRole("link", { name: "Update" }).click();
  await expect(page).toHaveURL(/\/settings\?tab=maintenance$/);
  const card = page.getByRole("region", { name: "Updates" });
  await expect(card.getByRole("region", { name: "Release notes" })).toContainText("Pair Device page");
  await expect(card.getByRole("link", { name: "View on GitHub" })).toHaveAttribute(
    "href",
    "https://github.com/nickberardi/familyfi/releases/tag/v0.6.0",
  );
  await expect(page.getByRole("button", { name: /Install v0\.6\.0/ })).toBeDisabled();
});

test("the Update page installs through the updater and keeps its schedule", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const update: UpdateCheck = {
    status: "ok",
    available: true,
    currentVersion: "0.5.1",
    latestVersion: "0.6.0",
    releaseUrl: "https://github.com/nickberardi/familyfi/releases/tag/v0.6.0",
    releaseNotes: "## New\n- Automatic updates\n- Two\n- Three\n## Fixed\n- Four\n- Five by @nickberardi in https://github.com/nickberardi/familyfi/pull/250",
    checkedAt: "2026-09-22T12:00:00.000Z",
    lastSuccessfulAt: "2026-09-22T12:00:00.000Z",
    error: null,
  };
  let running = "0.5.1";
  await page.route("**/api/v1/health", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ status: "ok", db: "ok", version: running, revision: 0, update: { ...update, currentVersion: running } }),
    }),
  );
  let settings: UpdateSettings = {
    updater: { configured: true },
    schedule: { enabled: true, days: [0], time: "00:00" },
    nextRunAt: "2026-10-11T04:00:00.000Z",
    // An earlier release's install says nothing about the one on offer, so the card leaves it out.
    lastRun: { targetVersion: "0.5.1", status: "succeeded", requestedAt: "2026-10-01T12:00:00.000Z", error: null },
  };
  const scheduleWrites: unknown[] = [];
  await page.route("**/api/v1/settings/update", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(settings) }));
  await page.route("**/api/v1/settings/update/schedule", async (route) => {
    const body = route.request().postDataJSON() as UpdateSettings["schedule"];
    scheduleWrites.push(body);
    settings = { ...settings, schedule: body };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(settings) });
  });
  await page.route("**/api/v1/settings/update/install", async (route) => {
    const run: UpdateRun = { targetVersion: "0.6.0", status: "requested", requestedAt: "2026-10-09T12:00:00.000Z", error: null };
    settings = { ...settings, lastRun: run };
    await route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ run }) });
  });

  // The old Update page's address opens Settings' Maintenance tab.
  await page.goto("/update");
  await expect(page).toHaveURL(/\/settings\?tab=maintenance$/);
  const install = page.getByRole("button", { name: "Install v0.6.0", exact: true });
  await expect(install).toBeEnabled();
  await expect(page.getByTestId("update-run")).toHaveCount(0);
  // Long notes show their first four changes until opened; links read as short references.
  const notes = page.getByRole("region", { name: "Release notes" });
  await expect(notes.getByRole("listitem")).toHaveCount(4);
  await page.getByTestId("update-notes-toggle").click();
  await expect(notes.getByRole("listitem")).toHaveCount(5);
  // On the web each is a real anchor, so Enter and copy-link work.
  await expect(notes.getByRole("link", { name: "pull #250" })).toHaveAttribute("href", "https://github.com/nickberardi/familyfi/pull/250");
  await expect(notes.getByRole("link", { name: "@nickberardi" })).toBeVisible();
  await install.click();
  await answerConfirm(page);
  await expect(page.getByTestId("update-run").first()).toContainText("Installing v0.6.0");
  await expect(install).toBeDisabled();
  // The Install card is covered while the install runs, until health reports the new release.
  const progress = page.getByTestId("update-progress");
  await expect(progress).toContainText("Installing v0.6.0");
  await expect(progress).toContainText(/About \d:\d\d left|Taking longer than usual/);
  running = "0.6.0";
  settings = { ...settings, lastRun: { ...settings.lastRun!, status: "succeeded" } };
  await expect(progress).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId("update-run").first()).toContainText("Installed v0.6.0");

  const schedule = page.getByRole("region", { name: "Automatic updates" });
  await expect(schedule).toContainText("Sunday at 12 AM");
  await schedule.getByRole("button", { name: "Saturday" }).click();
  await expect.poll(() => scheduleWrites.at(-1)).toEqual({ enabled: true, days: [0, 6], time: "00:00" });
  await expect(schedule).toContainText("Weekends at 12 AM");
});

test("Check now asks the server again and shows its answer", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const current: UpdateCheck = {
    status: "ok",
    available: false,
    currentVersion: "0.5.1",
    latestVersion: "0.5.1",
    releaseUrl: null,
    releaseNotes: null,
    checkedAt: "2026-09-22T12:00:00.000Z",
    lastSuccessfulAt: "2026-09-22T12:00:00.000Z",
    error: null,
  };
  await page.route("**/api/v1/health", (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify({ status: "ok", db: "ok", version: "0.5.1", revision: 0, update: current }) }),
  );
  let asked = 0;
  await page.route("**/api/v1/settings/update/check", async (route) => {
    asked += 1;
    const now = new Date().toISOString();
    const update: UpdateCheck = { ...current, available: true, latestVersion: "0.6.0", releaseNotes: "## New\n- One", checkedAt: now, lastSuccessfulAt: now };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ update }) });
  });
  await page.goto("/settings?tab=maintenance");
  const card = page.getByRole("region", { name: "Updates" });
  await expect(card.getByTestId("update-latest")).toHaveText("Latest");
  await expect(card.getByTestId("update-chip")).toHaveText("Up to date");
  await card.getByRole("button", { name: "Check now" }).click();
  await expect.poll(() => asked).toBe(1);
  // The newer release replaces "Latest" at once, without waiting for the next health poll.
  await expect(card.getByTestId("update-latest")).toHaveText("v0.6.0");
  await expect(card.getByTestId("update-chip")).toHaveText("Update available");
  await expect(card.getByTestId("update-checked")).toHaveText("Checked just now");
});

test("Settings exports the household and previews an import before replacing anything", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.goto("/settings?tab=maintenance");
  const backup = page.getByRole("region", { name: "Backup" });
  await expect(backup.getByRole("link", { name: "Export household" })).toHaveAttribute("href", "/api/v1/settings/export");
  // The download goes through fetch, so it still saves the server's file under its own name.
  const download = page.waitForEvent("download");
  await backup.getByRole("link", { name: "Export household" }).click();
  expect((await download).suggestedFilename()).toMatch(/^familyfi-.*\.tar\.gz$/);
  await expect(backup.getByTestId("backup-export-error")).toHaveCount(0);
  await backup.getByLabel("Import an export").setInputFiles({ name: "not-an-export.tar.gz", mimeType: "application/gzip", buffer: Buffer.from("nope") });
  await expect(backup.getByRole("alert")).toContainText("not a FamilyFi export");
  await expect(backup.getByRole("button", { name: "Replace the household" })).toHaveCount(0);
});

test("Settings shows a refused export's message and link instead of saving the error", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const link = { label: "Set up your own", url: "https://github.com/nickberardi/familyfi#install" };
  await page.route("**/api/v1/settings/export", (route) =>
    route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { code: "demo_locked", message: "Settings and setup are locked in this shared demo.", link } }) }),
  );
  let downloads = 0;
  page.on("download", () => downloads++);
  await page.goto("/settings?tab=maintenance");
  const backup = page.getByRole("region", { name: "Backup" });
  await backup.getByRole("link", { name: "Export household" }).click();
  await expect(backup.getByTestId("backup-export-error")).toContainText("locked in this shared demo");
  await expect(backup.getByTestId("backup-export-error-link")).toHaveAttribute("href", link.url);
  expect(downloads).toBe(0);
});

test("Settings opens on Household and keeps the chosen tab in its address", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.goto("/settings");
  const tabs = page.getByRole("group", { name: "Settings sections" });
  // The page itself: while the first load settles, a hidden copy of it can sit outside the shell.
  await expect(page.getByRole("region", { name: "Page content" }).getByTestId("settings-household")).toBeVisible();
  await expect(page.getByTestId("settings-gateway")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Backup" })).toHaveCount(0);

  await tabs.getByRole("button", { name: "Gateway" }).click();
  await expect(page).toHaveURL(/\/settings\?tab=gateway$/);
  await expect(page.getByTestId("settings-gateway")).toContainText("Timezone");
  await expect(page.getByTestId("settings-key")).toBeVisible();
  await expect(page.getByTestId("settings-household")).toHaveCount(0);

  await tabs.getByRole("button", { name: "Maintenance" }).click();
  await expect(page).toHaveURL(/\/settings\?tab=maintenance$/);
  await expect(page.getByRole("region", { name: "Backup" })).toBeVisible();
  await expect(page.getByTestId("diagnostics-gateway")).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("region", { name: "Backup" })).toBeVisible();
  await tabs.getByRole("button", { name: "Household" }).click();
  await expect(page).toHaveURL(/\/settings$/);
});

test("Diagnostics leads with the gateway, listed in System after Settings", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.goto("/family");
  const system = page.getByRole("navigation").getByRole("link");
  const labels = await system.allTextContents();
  const settings = labels.findIndex((label) => label.includes("Settings"));
  expect(labels[settings + 1]).toContain("Diagnostics");
  expect(labels[settings + 2]).toContain("API");

  await page.getByRole("navigation").getByRole("link", { name: "Diagnostics" }).click();
  await expect(page).toHaveURL(/\/diagnostics$/);
  await expect(page.getByRole("heading", { name: "Diagnostics" })).toBeVisible();
  // The gateway leads in its own panel; the access points are listed under it.
  const panel = page.getByTestId("diagnostics-gateway");
  await expect(panel).toContainText("Dream Machine");
  await expect(panel).toContainText("Your gateway");
  await expect(page.getByTestId("diagnostics-others").getByTestId("diagnostics-device")).not.toHaveCount(0);
  await expect(page.getByTestId("diagnostics-others")).not.toContainText("Dream Machine");
  await expect(page.getByTestId("diagnostics-requests")).toBeVisible();
  await page.getByTestId("diagnostics-check").click();
  await expect(page.getByTestId("diagnostics-check")).toHaveText("Check now");
});

/** Opens a group's Edit sheet from its page header. */
async function openEdit(page: Page, name: string) {
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: `Edit ${name}` });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Adds a group through the Add sheet on its grid, which stays put, and returns the new id. */
async function addGroup(page: Page, kind: "family" | "things", fill: (dialog: Locator) => Promise<void>, name: string) {
  await page.goto(`/${kind}`);
  await expect(page.getByText("Loading household…")).toHaveCount(0);
  // The header button says what it makes, and its sheet has the same title.
  const sheetTitle = kind === "family" ? "New person" : "New group";
  await page.getByRole("button", { name: sheetTitle, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: sheetTitle });
  await expect(dialog).toBeVisible();
  await fill(dialog);
  const created = page.waitForResponse(
    (response) => response.url().endsWith("/api/v1/groups") && response.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: kind === "family" ? "Add person" : "Create group" }).click();
  const response = await created;
  expect(response.ok()).toBeTruthy();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/${kind}$`));
  await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  return ((await response.json()) as { group: { id: string } }).group.id;
}

test("removing an adult's admin access asks first, and declining changes nothing", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const writes: string[] = [];
  await page.route("**/api/v1/accounts/**", (route) => {
    if (route.request().method() === "GET") return route.continue();
    writes.push(route.request().method());
    return route.abort();
  });
  await page.goto("/settings");
  const admin = page.getByTestId("settings-household").locator("[data-testid^='settings-admin-'][aria-pressed='true']").first();
  await expect(admin).toBeVisible();
  await admin.click();
  expect(await answerConfirm(page, false)).toMatch(/admin/i);
  // The confirm hands focus back to the control that asked.
  await expect(admin).toBeFocused();
  await expect(admin).toHaveAttribute("aria-pressed", "true");
  expect(writes).toEqual([]);
});

test("a new key the old gateway can't be cleaned up for offers to forget it and switch", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const sent: Record<string, unknown>[] = [];
  // The settings are held back until the key is typed: until they load, the console's address
  // isn't in the form, so Save and test waits for them rather than say the address is missing.
  let loadSettings = () => {};
  const settingsHeld = new Promise<void>((resolve) => (loadSettings = resolve));
  await page.route("**/api/v1/settings/unifi", async (route) => {
    if (route.request().method() === "GET") {
      await settingsHeld;
      return route.continue();
    }
    if (route.request().method() !== "PUT") return route.continue();
    sent.push(route.request().postDataJSON() as Record<string, unknown>);
    const message =
      sent.length === 1
        ? { status: 409, code: "previous_gateway_unreachable", message: "FamilyFi couldn't reach the old gateway to remove its rules from it." }
        : { status: 400, code: "unifi_invalid", message: "Stopped here by the test." };
    await route.fulfill({ status: message.status, contentType: "application/json", body: JSON.stringify({ error: { code: message.code, message: message.message } }) });
  });
  await page.goto("/settings?tab=gateway");
  await page.getByRole("button", { name: "Replace key" }).click();
  await page.getByPlaceholder("Paste the key from your UniFi console").fill("a-new-unifi-key");
  const forget = page.getByRole("button", { name: "Forget it and switch" });
  await expect(forget).toHaveCount(0);
  const save = page.getByRole("button", { name: "Save and test" });
  await expect(save).toBeDisabled();
  loadSettings();
  await save.click();
  await expect(page.getByText("couldn't reach the old gateway", { exact: false }).filter({ visible: true }).first()).toBeVisible();
  await expect(forget).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("forget-old-gateway.png") });
  await forget.click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[0]?.forgetPrevious).toBeUndefined();
  expect(sent[1]?.forgetPrevious).toBe(true);
});

test("add person opens a sheet over Family, and the new person can be edited", async ({ page }) => {
  await signIn(page);

  const name = `QA ${test.info().project.name} ${Date.now()}`;
  const id = await addGroup(page, "family", (dialog) => dialog.getByLabel("Name").fill(name), name);
  await page.goto(`/family/${id}`);
  await expect(page.getByText("Group not found", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  // A new person has nothing scheduled, and the page says so rather than implying a rule.
  await expect(page.getByRole("heading", { name: "Today’s schedule" })).toBeVisible();
  await expect(page.getByText(/^Nothing scheduled\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Block", exact: true })).toBeVisible();
  // A child is offered one-tap schedules.
  await expect(page.getByRole("button", { name: "Bedtime 9 PM–7 AM" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Homework 3–6 PM" })).toBeVisible();
  // Anything else starts from Add a rule, the schedule's one way into the rule editor.
  await expect(page.getByRole("link", { name: "+ Add a rule" })).toBeVisible();
  await expect(page.getByText("Custom schedule")).toHaveCount(0);

  // Edit opens the design's "Edit <name>" sheet over the page; Save closes it with a notice.
  const renamed = `${name} Jr`;
  const edit = await openEdit(page, name);
  await edit.getByLabel("Name").fill(renamed);
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toHaveCount(0);
  await expect(page.getByRole("heading", { name: renamed, exact: true })).toBeVisible();
  await expect(page.locator('[aria-live="polite"] .pointer-events-auto')).toContainText(`${renamed} saved`);
  // Focus goes back to the Edit button that opened it.
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeFocused();

  // Groups can no longer be protected from FamilyFi.
  await expect(page.getByLabel(/Protected/)).toHaveCount(0);

  // An adult has no one-tap schedules, only Add a rule.
  const role = await openEdit(page, renamed);
  await role.getByRole("group", { name: "Role" }).getByRole("button", { name: "Adult" }).click();
  await role.getByRole("button", { name: "Save" }).click();
  await expect(role).toHaveCount(0);
  await expect(page.getByRole("link", { name: "+ Add a rule" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Bedtime 9 PM–7 AM" })).toHaveCount(0);
  // Role never limits a control: an adult can be blocked too. Only the suggested schedules differ.
  await expect(page.getByRole("button", { name: "Block", exact: true })).toBeVisible();

  await page.goto("/family/does-not-exist");
  await expect(page.getByText("Loading household…")).toHaveCount(0);
  await expect(page.getByText("Group not found", { exact: true })).toBeVisible();
});

test("add things group opens a sheet over Things, and the new group can be edited", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);

  const name = `Things ${test.info().project.name} ${Date.now()}`;
  const id = await addGroup(
    page,
    "things",
    async (dialog) => {
      await dialog.getByLabel("Name").fill(name);
      await dialog.getByLabel("Monogram").fill("qa");
      await expect(dialog.getByLabel("Monogram")).toHaveValue("QA");
    },
    name,
  );
  await page.goto(`/things/${id}`);
  await expect(page.getByText("Loading household…")).toHaveCount(0);
  await expect(page.getByText("Group not found", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();

  const edit = await openEdit(page, name);
  await expect(edit.getByRole("group", { name: "Role" })).toHaveCount(0);
  // A monogram is capitals, in Edit as in New group.
  await edit.getByLabel("Monogram").fill("tv");
  await expect(edit.getByLabel("Monogram")).toHaveValue("TV");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toHaveCount(0);
  await expect((await openEdit(page, name)).getByLabel("Monogram")).toHaveValue("TV");
});

test("a group's Edit sheet checks its fields, closes on Escape, and asks before deleting", async ({ page }) => {
  await signIn(page);
  const name = `Delete me ${test.info().project.name} ${Date.now()}`;
  const id = await addGroup(page, "family", (dialog) => dialog.getByLabel("Name").fill(name), name);
  await page.goto(`/family/${id}`);
  await expect(page.getByRole("link", { name: "← Family" })).toBeVisible();
  // The edit form, the resolver card and the delete link live in the sheet, not on the page.
  await expect(page.getByRole("heading", { name: "DNS resolver" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Delete group/ })).toHaveCount(0);

  let edit = await openEdit(page, name);
  await edit.getByLabel("Name").fill(" ");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit.getByRole("alert")).toHaveText("Give it a name.");
  await page.keyboard.press("Escape");
  await expect(edit).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeFocused();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();

  edit = await openEdit(page, name);
  await edit.getByRole("button", { name: "Delete…" }).click();
  const confirm = page.getByRole("dialog", { name: `Delete ${name}?` });
  await expect(confirm).toContainText("Its devices become Unassigned");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog", { name: `Edit ${name}` })).toBeVisible();
  await page.getByRole("button", { name: "Delete…" }).click();
  await page.getByRole("dialog", { name: `Delete ${name}?` }).getByRole("button", { name: "Delete group" }).click();
  await expect(page).toHaveURL(/\/family$/);
  await expect(page.getByText(name)).toHaveCount(0);
});

test("desktop Sync summary keeps four cards on one row", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/sync");
  const cards = page.getByText("App-owned policies", { exact: true }).locator("..").locator("..");
  await expect(cards.locator(":scope > div")).toHaveCount(4);
  const tops = await cards.locator(":scope > div").evaluateAll((items) =>
    items.map((item) => Math.round(item.getBoundingClientRect().top)),
  );
  expect(new Set(tops).size).toBe(1);
});

test("Sync summary cards keep equal columns when a row breaks", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  // Three columns fit beside the sidebar here and four do not, so the last card starts a row alone.
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto("/sync");
  const cards = page.getByText("App-owned policies", { exact: true }).locator("..").locator("..");
  await expect(cards.locator(":scope > div")).toHaveCount(4);
  const widths = await cards.locator(":scope > div").evaluateAll((items) =>
    items.map((item) => Math.round(item.getBoundingClientRect().width)),
  );
  expect(new Set(widths).size).toBe(1);
});

test("a device opened from its group returns to that group", async ({ page }) => {
  await signIn(page);
  const { groups } = (await (await page.request.get("/api/v1/groups")).json()) as {
    groups: { id: string; kind: string; name: string }[];
  };
  const { devices } = (await (await page.request.get("/api/v1/devices")).json()) as {
    devices: { mac: string; groupId: string | null }[];
  };
  const device = devices.find((item) => groups.some((group) => group.id === item.groupId));
  expect(device, "the mock household has an assigned device").toBeTruthy();
  const group = groups.find((item) => item.id === device!.groupId)!;
  const groupPath = `/${group.kind}/${group.id}`;
  const mac = encodeURIComponent(device!.mac);

  await page.goto(groupPath);
  await page.locator(`a[href^="/devices/${mac}?from="]`).click();
  if (test.info().project.name === "phone") {
    // A phone opens the device's page, whose way back is the group.
    await expect(page.getByRole("link", { name: `← ${group.name}` })).toHaveAttribute("href", groupPath);
    // A modal link shared from a wide screen opens the page on a phone.
    await page.goto(`${groupPath}?device=${mac}`);
    await expect(page).toHaveURL(new RegExp(`/devices/${mac}$`));
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } else {
    // A wide screen opens it over the group, and Back closes it there.
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(groupPath);
    await page.goBack();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${groupPath}$`));
  }

  await page.goto(`/devices/${mac}`);
  await expect(page.getByRole("link", { name: "← All devices" })).toHaveAttribute("href", "/devices");
});

test("a device's modal keeps its place on refresh and Done closes it", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.goto("/devices");
  const link = page.locator('a[href^="/devices/"]').first();
  await link.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/\/devices\?device=/);

  await page.reload();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("region", { name: "Device" })).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/devices$/);

  // The link itself is still the device's page, for a new tab or a phone.
  await expect(link).toHaveAttribute("href", /^\/devices\/[^/?]+$/);

  // Escape closes it too, and focus returns to the row that opened it.
  await link.click();
  await expect(dialog).toBeVisible();
  // A MAC address stays on one line beside its label at 14px, which is why the modal is 544px wide.
  const mac = dialog.getByText(/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/);
  await expect(mac).toHaveCSS("font-size", "14px");
  expect((await mac.boundingBox())!.height).toBeLessThan(30);
  // The keyboard stays in the modal: Tab past its last control comes back to its first.
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(link).toBeFocused();
});

test("a device with a private address folds how to fix it in its modal", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.goto("/devices");
  const row = page.locator('a[href^="/devices/"]').filter({ has: page.getByTestId("private-address-mark") }).first();
  await expect(row, "the mock household has a device with a private address").toHaveCount(1);
  await row.click();
  const dialog = page.getByRole("dialog");
  const toggle = dialog.getByTestId("private-address-toggle");
  await expect(toggle).toHaveText("How to fix");
  await expect(dialog.getByText("iPhone and iPad:")).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveText("Hide");
  await expect(dialog.getByText("iPhone and iPad:")).toBeVisible();
});

test("device assignment updates immediately", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);

  await page.goto("/devices");
  await expect(page.getByRole("heading", { name: "Devices" })).toBeVisible();
  await expect(page.getByText("Loading household…")).toHaveCount(0);
  const select = page.locator("select").first();
  await expect(select, "The mock household must seed devices in CI").toHaveCount(1);
  const deleteButton = page.getByRole("button", { name: /^Delete .+ \([0-9A-F:]+\)$/ }).first();
  await expect(deleteButton).toBeVisible();
  const bounds = await deleteButton.boundingBox();
  const viewport = page.viewportSize();
  expect(bounds && viewport && bounds.x >= 0 && bounds.x + bounds.width <= viewport.width).toBe(true);
  const current = await select.inputValue();
  const groups = await page.request.get("/api/v1/groups");
  expect(groups.ok()).toBeTruthy();
  const body = (await groups.json()) as { groups: { id: string; name: string }[] };
  const target = body.groups.find((group) => group.id !== current) ?? body.groups[0];
  expect(target, "The mock household must seed groups in CI").toBeTruthy();
  await select.selectOption(target!.id);
  await expect(select).toHaveValue(target!.id);
  await expect(page.locator('[aria-live="polite"] .pointer-events-auto')).toContainText("Saved.");
});

test("device identity opens readable connection details", async ({ page }) => {
  await signIn(page);
  await page.goto("/devices");
  const link = page.locator('a[href^="/devices/"]').first();
  await expect(link).toBeVisible();
  await link.click();
  const phone = test.info().project.name === "phone";
  // A phone opens the device's page; a wide screen opens its modal over the list.
  await expect(page).toHaveURL(phone ? /\/devices\/[^/]+$/ : /\/devices\?device=[^&]+$/);
  const scope = phone ? page.locator("body") : page.getByRole("dialog");
  const identity = scope.getByRole("region", { name: "Device" });
  const connection = scope.getByRole("region", { name: "Connection" });
  await expect(identity).toBeVisible();
  await expect(connection).toBeVisible();
  await expect(scope.getByText("MAC address")).toBeVisible();
  await expect(scope.getByText("Checked", { exact: true })).toBeVisible();
  const first = await identity.boundingBox();
  const second = await connection.boundingBox();
  expect(first && second).toBeTruthy();
  if (phone) {
    expect(second!.y).toBeGreaterThan(first!.y + first!.height - 2);
  } else {
    expect(Math.abs(second!.y - first!.y)).toBeLessThan(2);
  }
});

test("Rules: a two-window internet rule across midnight, named in UniFi, on the card", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);

  const groupsRes = await page.request.get("/api/v1/groups");
  expect(groupsRes.ok()).toBeTruthy();
  const body = (await groupsRes.json()) as {
    groups: { id: string; name: string; kind: string; familyRole: string | null }[];
  };
  const adult = body.groups.find((group) => group.familyRole === "adult");
  expect(adult, "The mock seed must include an adult with no rules").toBeTruthy();
  const preferredName = "Betsy";
  const child = body.groups.find((group) => group.kind === "family" && group.name === preferredName);
  expect(child, "The mock seed must include Betsy").toBeTruthy();
  const ruleName = `QA lights out ${test.info().project.name} ${Date.now() % 100000}`;

  await page.goto("/rules");
  await expect(page.getByRole("heading", { name: "Rules" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Schedules" })).toHaveCount(0);
  // Seeded household rules, with the kind stated in words.
  await expect(page.getByText("All internet · every device").first()).toBeVisible();
  // A group with no rules is not something to filter by; it is named as unfiltered.
  await expect(page.getByRole("navigation", { name: "Show rules for" }).getByRole("link", { name: adult!.name })).toHaveCount(0);
  await expect(page.getByText(new RegExp(`No rules: .*${adult!.name}`))).toBeVisible();

  await page.goto(`/rules/new?group=${child!.id}`);
  await expect(page.getByRole("heading", { name: "New rule" })).toBeVisible();
  // All internet can be always on for chosen groups, but never for a whole network.
  await expect(page.getByRole("group", { name: "When" }).getByRole("button", { name: "Always" })).toBeEnabled();
  await expect(page.getByText(/All internet can’t be blocked for a whole network/)).toBeVisible();
  const scope = page.getByRole("group", { name: "Applies to" });
  if (await scope.count()) await expect(scope.getByRole("button", { name: "Whole networks" })).toBeDisabled();
  await page.getByLabel("Rule name").fill(ruleName);
  await page.getByLabel("Window 1 name").fill("Bed");
  await page.getByRole("button", { name: "+ Add window" }).click();
  await page.getByLabel("Window 2 name").fill("Study");
  // "+ Add window" starts on weekdays; every day here, so the window is on today's bar on any day.
  const studyDaysOff = page.getByRole("group", { name: "Days" }).nth(1).locator('button[aria-pressed="false"]');
  for (let left = await studyDaysOff.count(); left > 0; left -= 1) await studyDaysOff.first().click();
  await expect(studyDaysOff).toHaveCount(0);
  // Two windows: each policy is named after the rule, then its window.
  await expect(page.getByText("Names on the gateway · one per window")).toBeVisible();
  await expect(page.getByText(`${ruleName} – Bed`)).toHaveCount(2);
  await expect(page.getByText(`${ruleName} – Study`)).toHaveCount(2);
  // The first window already crosses midnight (9 PM–7 AM); the second overlaps nothing.
  await expect(page.getByText(/overlap\./)).toHaveCount(0);

  const created = page.waitForResponse(
    (response) => response.request().method() === "POST" && response.url().endsWith("/api/v1/rules"),
  );
  await page.getByRole("button", { name: "Create rule" }).last().click();
  const createdRes = await created;
  expect(createdRes.ok()).toBeTruthy();
  const { rule } = (await createdRes.json()) as { rule: { id: string; policyNames: string[]; windows: { start: string; end: string }[] } };
  expect(rule.policyNames).toEqual([`FamilyFi ${ruleName} – Bed`, `FamilyFi ${ruleName} – Study`]);
  expect(rule.windows.map((window) => [window.start, window.end])).toEqual([
    ["21:00", "07:00"],
    ["15:00", "18:00"],
  ]);

  try {
    // Scoped to the child, the new rule is listed with both windows.
    await expect(page).toHaveURL(new RegExp(`/rules\\?group=${child!.id}`));
    await expect(page.getByRole("heading", { name: ruleName })).toBeVisible();

    // The card's schedule shows both windows on today's bar, by name.
    await page.goto("/family");
    const card = page.locator("article").filter({ has: page.getByText(child!.name, { exact: true }) }).first();
    // Cards start closed: the header opens the schedule.
    const bar = card.getByRole("group", { name: `${child!.name}’s schedule today` });
    await expect(bar).toHaveCount(0);
    await card.locator("button[aria-expanded=false]").first().click();
    await expect(bar.getByRole("button", { name: /^Bed, / }).first()).toBeVisible();
    await bar.getByRole("button", { name: /^Study, / }).click();
    await expect(card.getByText(new RegExp(`· ${ruleName} rule$`))).toBeVisible();
  } finally {
    await page.request.delete(`/api/v1/rules/${rule.id}`, { headers: await csrfHeaders(page) });
  }
});

test("Rules: a filter rule turns on Safe Search, and basic filtering with it, shown before Save", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const groupsRes = await page.request.get("/api/v1/groups");
  expect(groupsRes.ok()).toBeTruthy();
  const { groups } = (await groupsRes.json()) as { groups: { id: string; kind: string }[] };
  const child = groups.find((group) => group.kind === "family");
  expect(child, "The mock seed must include a family group").toBeTruthy();

  await page.goto(`/rules/new?group=${child!.id}`);
  await expect(page.getByRole("heading", { name: "New rule" })).toBeVisible();
  await page.getByLabel("Rule name").fill(`QA filter ${Date.now() % 100000}`);
  await page.getByRole("group", { name: "What it blocks" }).getByRole("button", { name: "Filter" }).click();
  await page.getByRole("switch", { name: "Safe Search" }).click();
  await expect(page.getByRole("switch", { name: "Basic filtering" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText("Turned on for Safe Search")).toBeVisible();
  await expect(page.getByRole("heading", { name: "What FamilyFi will set up" })).toBeVisible();
  const setUp = page.getByTestId("rule-writes");
  await expect(setUp.getByRole("listitem")).toHaveCount(1);
  await expect(setUp.getByText("NEW", { exact: true })).toBeVisible();

  const created = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith("/api/v1/rules"));
  await page.getByRole("button", { name: "Create rule" }).last().click();
  const createdRes = await created;
  expect(createdRes.ok()).toBeTruthy();
  const { rule } = (await createdRes.json()) as { rule: { id: string; filterValues?: Record<string, unknown> } };
  try {
    expect(rule.filterValues).toEqual({ FAMILY: true, SAFE_SEARCH: true });
  } finally {
    await page.request.delete(`/api/v1/rules/${rule.id}`, { headers: await csrfHeaders(page) });
  }
});

test("Rules: Block ads can stand in for basic filtering beside Safe Search, shown before Save", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const groupsRes = await page.request.get("/api/v1/groups");
  expect(groupsRes.ok()).toBeTruthy();
  const { groups } = (await groupsRes.json()) as { groups: { id: string; kind: string }[] };
  const child = groups.find((group) => group.kind === "family");
  expect(child, "The mock seed must include a family group").toBeTruthy();

  await page.goto(`/rules/new?group=${child!.id}`);
  await expect(page.getByRole("heading", { name: "New rule" })).toBeVisible();
  await page.getByLabel("Rule name").fill(`QA ads ${Date.now() % 100000}`);
  await page.getByRole("group", { name: "What it blocks" }).getByRole("button", { name: "Filter" }).click();
  const privacy = page.getByTestId("rule-filter-privacy");
  await expect(privacy.getByText("Privacy", { exact: true })).toBeVisible();
  await expect(privacy.getByText("What follows your family around the internet.")).toBeVisible();
  await expect(privacy.getByText("Ads on websites and in apps.")).toBeVisible();
  await page.getByRole("switch", { name: "Safe Search" }).click();
  const basic = page.getByRole("switch", { name: "Basic filtering" });
  await expect(basic).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText("Turned on for Safe Search")).toBeVisible();
  await expect(page.getByText(/You can use Block ads instead\./)).toBeVisible();
  await page.getByRole("switch", { name: "Block ads" }).click();
  await basic.click();
  await expect(basic).toHaveAttribute("aria-checked", "false");
  await expect(page.getByRole("switch", { name: "Block ads" })).toHaveAttribute("aria-checked", "true");
  const setUp = page.getByTestId("rule-writes");
  await expect(setUp.getByRole("listitem")).toHaveCount(1);
  await expect(setUp.getByText("NEW", { exact: true })).toBeVisible();

  const created = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith("/api/v1/rules"));
  await page.getByRole("button", { name: "Create rule" }).last().click();
  const createdRes = await created;
  expect(createdRes.ok()).toBeTruthy();
  const { rule } = (await createdRes.json()) as { rule: { id: string; filterValues?: Record<string, unknown> } };
  try {
    expect(rule.filterValues).toEqual({ ADVERTISEMENT: true, SAFE_SEARCH: true });
  } finally {
    await page.request.delete(`/api/v1/rules/${rule.id}`, { headers: await csrfHeaders(page) });
  }
});

test("Rules: websites in the content filter turn on basic filtering for Websites", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const groupsRes = await page.request.get("/api/v1/groups");
  expect(groupsRes.ok()).toBeTruthy();
  const { groups } = (await groupsRes.json()) as { groups: { id: string; kind: string }[] };
  const child = groups.find((group) => group.kind === "family");
  expect(child, "The mock seed must include a family group").toBeTruthy();

  await page.goto(`/rules/new?group=${child!.id}`);
  await expect(page.getByRole("heading", { name: "New rule" })).toBeVisible();
  await page.getByLabel("Rule name").fill(`QA sites ${Date.now() % 100000}`);
  await page.getByRole("group", { name: "What it blocks" }).getByRole("button", { name: "Filter" }).click();
  const websites = page.getByTestId("rule-filter-websites");
  await websites.getByRole("switch", { name: "Use content filtering" }).click();
  await websites.getByPlaceholder("Add a domain, then Enter").fill("answers.example");
  await websites.getByPlaceholder("Add a domain, then Enter").press("Enter");
  await expect(page.getByRole("switch", { name: "Basic filtering" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText("Turned on for Websites")).toBeVisible();
  await expect(page.getByText(/UniFi Network needs basic filtering on to block websites\. You can use Block ads instead\./)).toBeVisible();
  const setUp = page.getByTestId("rule-writes");
  await expect(setUp.getByRole("listitem")).toHaveCount(1);
  await expect(setUp.getByText(/Website filter/)).toBeVisible();

  const created = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith("/api/v1/rules"));
  await page.getByRole("button", { name: "Create rule" }).last().click();
  const createdRes = await created;
  expect(createdRes.ok()).toBeTruthy();
  const { rule } = (await createdRes.json()) as { rule: { id: string; filterValues?: Record<string, unknown> } };
  try {
    expect(rule.filterValues).toEqual({ FAMILY: true, BLOCKED_WEBSITES: ["answers.example"], WEBSITES_CONTENT_FILTER: true });
  } finally {
    await page.request.delete(`/api/v1/rules/${rule.id}`, { headers: await csrfHeaders(page) });
  }
});

test("Rules: pause a rule from its card and resume it", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const groupsRes = await page.request.get("/api/v1/groups");
  const body = (await groupsRes.json()) as { groups: { id: string; name: string; kind: string }[] };
  const preferredName = "Betsy";
  const child = body.groups.find((group) => group.kind === "family" && group.name === preferredName);
  expect(child, "The mock seed must include Betsy").toBeTruthy();
  const ruleName = `QA pause ${test.info().project.name} ${Date.now() % 100000}`;
  const created = await page.request.post("/api/v1/rules", {
    headers: await csrfHeaders(page),
    data: { name: ruleName, kind: "category", groupIds: [child!.id], targetIds: [4], mode: "always" },
  });
  expect(created.ok()).toBeTruthy();
  const { rule } = (await created.json()) as { rule: { id: string } };

  try {
    await page.goto(`/rules?group=${child!.id}`);
    const card = page.locator("article").filter({ has: page.getByRole("heading", { name: ruleName }) });
    await card.getByRole("button", { name: "Pause for everyone" }).click();
    await page.getByRole("button", { name: /For 30 minutes/ }).click();
    await expect(card.getByText(/^Paused until .* by /)).toBeVisible();
    // The toggle still reads On: pausing is not turning the rule off.
    await expect(card.getByRole("switch", { name: ruleName })).toBeChecked();

    await card.getByRole("button", { name: "Resume", exact: true }).click();
    await expect(card.getByText(/^Paused until/)).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Pause for everyone" })).toBeVisible();

    // Edit opens the rule's page, and stays on the card while the rule is off.
    await card.getByRole("switch", { name: ruleName }).click();
    await expect(card.getByRole("switch", { name: ruleName })).not.toBeChecked();
    await expect(card.getByRole("button", { name: "Pause for everyone" })).toHaveCount(0);
    await card.getByRole("link", { name: `Edit ${ruleName}` }).click();
    await expect(page).toHaveURL(new RegExp(`/rules/${rule.id}$`));
  } finally {
    await page.request.delete(`/api/v1/rules/${rule.id}`, { headers: await csrfHeaders(page) });
  }
});

test("Rules: quarantine is a built-in rule that pauses from its card and resumes on Devices", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  try {
    await page.goto("/rules");
    const card = page.locator("article").filter({ has: page.getByRole("heading", { name: "Quarantine" }) });
    await expect(card.getByText("All internet · every unassigned device")).toBeVisible();
    await expect(card.getByText("Unassigned devices")).toBeVisible();
    // Quarantine is never edited, so its card has no Edit.
    await expect(card.getByRole("link", { name: /^Edit / })).toHaveCount(0);
    // The mock household enforces quarantine; it is paused, never allowed.
    const toggle = card.getByRole("switch", { name: "Quarantine" });
    await expect(toggle).toBeChecked();
    // Its switch is the household's quarantine setting, the one Devices shows.
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(card.getByRole("button", { name: "Pause for everyone" })).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toBeChecked();
    await card.getByRole("button", { name: "Pause for everyone" }).click();
    await page.getByRole("button", { name: /For 30 minutes/ }).click();
    await expect(card.getByText(/^Paused until .* by /)).toBeVisible();

    await page.goto("/devices");
    const quarantine = page.getByTestId("quarantine-card");
    await expect(quarantine.getByTestId("quarantine-paused")).toHaveText(/^Paused until .* by /);
    await quarantine.getByRole("button", { name: "Resume" }).click();
    await expect(quarantine.getByTestId("quarantine-paused")).toHaveCount(0);
  } finally {
    await page.request.post("/api/v1/rules/quarantine/resume", { headers: await csrfHeaders(page) });
    await page.request.post("/api/v1/rules/quarantine/on", { headers: await csrfHeaders(page) });
  }
});

test("Rules: Lock DNS is a built-in rule whose page changes only what it applies to", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const { groups } = (await (await page.request.get("/api/v1/groups")).json()) as { groups: { id: string; name: string }[] };
  const nick = groups.find((group) => group.name === "Nick");
  expect(nick, "The mock seed must include Nick").toBeTruthy();
  const { rule: seeded } = (await (await page.request.get("/api/v1/rules/dns")).json()) as { rule: { groupIds: string[] } };
  const { unifi } = (await (await page.request.get("/api/v1/settings/unifi")).json()) as { unifi: { networks: { id: string; name: string }[] } };
  const network = unifi.networks[0];
  expect(network, "The mock gateway must have a network").toBeTruthy();
  try {
    await page.goto("/rules");
    const card = page.getByTestId("rule-card-dns");
    await expect(card.getByText("Other DNS servers · everything else stays on")).toBeVisible();
    // The mock household has it on for the teens and the child.
    await expect(card.getByRole("switch", { name: "Lock DNS" })).toBeChecked();
    await card.getByRole("link", { name: /^Lock DNS/ }).click();
    await expect(page).toHaveURL(/\/rules\/dns$/);

    await expect(page.getByRole("heading", { name: "What it blocks" })).toBeVisible();
    await expect(page.getByTestId("lock-dns-caution")).toBeVisible();
    await expect(page.getByText("Unsaved changes")).toHaveCount(0);
    await page.getByTestId(`lock-dns-group-${nick!.id}`).click();
    await expect(page.getByText("Unsaved changes")).toBeVisible();
    await expect(page.getByText("Applies to changed").first()).toBeVisible();
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page).toHaveURL(/\/rules$/);
    const { rule } = (await (await page.request.get("/api/v1/rules/dns")).json()) as { rule: { groupIds: string[] } };
    expect(rule.groupIds).toContain(nick!.id);

    // Whole networks, as for any rule.
    await page.goto("/rules/dns");
    await page.getByText("Whole networks", { exact: true }).click();
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page.getByTestId("lock-dns-error")).toHaveText("Pick at least one network.");
    await page.getByTestId(`lock-dns-network-${network!.id}`).click();
    await page.getByRole("button", { name: "Save" }).first().click();
    await expect(page).toHaveURL(/\/rules$/);
    await expect(page.getByTestId("rule-card-dns").getByText(network!.name, { exact: true })).toBeVisible();
    const { rule: onNetworks } = (await (await page.request.get("/api/v1/rules/dns")).json()) as { rule: { scope: string; networkIds: string[] } };
    expect(onNetworks).toMatchObject({ scope: "network", networkIds: [network!.id] });
  } finally {
    await page.request.patch("/api/v1/rules/dns", { headers: await csrfHeaders(page), data: { scope: "group", groupIds: seeded.groupIds } });
  }
});

test("Rules: the built-in rule pages go back where they were opened from and preview their writes", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const { groups } = (await (await page.request.get("/api/v1/groups")).json()) as { groups: { id: string; name: string }[] };
  const nick = groups.find((group) => group.name === "Nick");
  expect(nick, "The mock seed must include Nick").toBeTruthy();
  for (const id of ["dns", "countries"]) {
    await page.goto(`/rules/${id}?group=${nick!.id}`);
    const back = page.getByRole("link", { name: "Rules for Nick" });
    await expect(back).toHaveAttribute("href", `/rules?group=${nick!.id}`);
    await expect(page.getByRole("heading", { name: "What FamilyFi will write" })).toBeVisible();
  }
  // Block countries is one entry on the gateway: switching it previews a change to that entry, or adds it.
  const writes = page.getByTestId("rule-writes");
  await expect(writes.getByRole("listitem")).toHaveCount(1);
  await page.getByRole("switch", { name: "Block countries" }).click();
  await expect(writes.getByText(/Turned (on|off)|^Blocks /).first()).toBeVisible();
});

test("Block for a custom time, then offer it first next time", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const { groups } = (await (await page.request.get("/api/v1/groups")).json()) as { groups: { id: string; name: string }[] };
  const tv = groups.find((group) => group.name === "TV");
  expect(tv, "The mock seed must include the TV things group").toBeTruthy();
  // As below: with the TV rules off, the page offers Block whatever the time of day.
  const { rules } = (await (await page.request.get("/api/v1/rules")).json()) as {
    rules: { id: string; enabled: boolean; groupIds?: string[]; builtIn: string | null }[];
  };
  const tvRules = rules.filter((rule) => !rule.builtIn && rule.enabled && rule.groupIds?.includes(tv!.id));
  const setEnabled = async (enabled: boolean) => {
    for (const rule of tvRules) {
      const response = await page.request.patch(`/api/v1/rules/${rule.id}`, { headers: await csrfHeaders(page), data: { enabled } });
      expect(response.ok()).toBeTruthy();
    }
  };
  await setEnabled(false);
  try {
    await page.goto(`/things/${tv!.id}`);
    // The group's own button: each of its devices has one too.
    await page.getByRole("button", { name: "Block", exact: true }).and(page.locator('[data-testid^="group-action-"]')).click();
    const sheet = page.getByRole("dialog", { name: `Block all internet for ${tv!.name}?` });
    await sheet.getByRole("button", { name: /^For…/ }).click();
    await sheet.getByRole("spinbutton").first().fill("3");
    await sheet.getByRole("spinbutton").nth(1).fill("0");
    const paused = page.waitForResponse((response) => response.url().endsWith(`/groups/${tv!.id}/rules/internet/pause`));
    await sheet.getByRole("button", { name: "Block", exact: true }).click();
    const response = await paused;
    expect(response.ok()).toBeTruthy();
    const { until } = response.request().postDataJSON() as { until: string };
    // Three hours from the tap, give or take the time the test took.
    expect(Math.abs(Date.parse(until) - Date.now() - 3 * 3_600_000)).toBeLessThan(60_000);

    await page.request.post(`/api/v1/groups/${tv!.id}/rules/internet/resume`, { headers: await csrfHeaders(page) });
    await page.reload();
    await page.getByRole("button", { name: "Block", exact: true }).and(page.locator('[data-testid^="group-action-"]')).click();
    await expect(page.getByRole("dialog").getByRole("button").first()).toHaveText(/^For 3 hours/);
  } finally {
    await page.request.post(`/api/v1/groups/${tv!.id}/rules/internet/resume`, { headers: await csrfHeaders(page) });
    await setEnabled(true);
  }
});

test("Block names its scope and can be undone", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const groupsRes = await page.request.get("/api/v1/groups");
  const body = (await groupsRes.json()) as { groups: { id: string; name: string; kind: string; deviceCount: number }[] };
  // The TV group, so the family cards other tests use are left alone.
  const tv = body.groups.find((group) => group.name === "TV");
  expect(tv, "The mock seed must include the TV things group").toBeTruthy();

  // A rule blocking TV now (its no-internet window, or the 4–6 PM and 9–11 PM video evenings) offers
  // Unblock instead of Block, so turn the seeded TV rules off while this runs: the test must not
  // depend on the time of day.
  const rulesRes = await page.request.get("/api/v1/rules");
  const { rules } = (await rulesRes.json()) as { rules: { id: string; enabled: boolean; groupIds?: string[]; builtIn: string | null }[] };
  const tvRules = rules.filter((rule) => !rule.builtIn && rule.enabled && rule.groupIds?.includes(tv!.id));
  const setEnabled = async (enabled: boolean) => {
    for (const rule of tvRules) {
      const response = await page.request.patch(`/api/v1/rules/${rule.id}`, { headers: await csrfHeaders(page), data: { enabled } });
      expect(response.ok()).toBeTruthy();
    }
  };
  await setEnabled(false);
  try {
    await page.goto(`/things/${tv!.id}`);
    await expect(page.getByRole("heading", { name: "Today’s schedule" })).toBeVisible();
    await page.getByRole("button", { name: "Block", exact: true }).and(page.locator('[data-testid^="group-action-"]')).click();
    const sheet = page.getByRole("dialog", { name: `Block all internet for ${tv!.name}?` });
    await expect(sheet).toBeVisible();
    // The confirmation names a device and says the other rules keep applying.
    const devicesRes = await page.request.get("/api/v1/devices");
    const { devices } = (await devicesRes.json()) as { devices: { groupId: string | null; hostname: string | null }[] };
    const named = devices.find((device) => device.groupId === tv!.id && device.hostname?.trim());
    expect(named, "The mock seed must name a TV device").toBeTruthy();
    await expect(sheet.getByText(named!.hostname!.trim(), { exact: false })).toBeVisible();
    await expect(sheet.getByText(/Category, app and website rules stay as they are/)).toBeVisible();
    const paused = page.waitForResponse((response) => response.url().endsWith(`/groups/${tv!.id}/rules/internet/pause`));
    await sheet.getByRole("button", { name: /For 30 minutes/ }).click();
    expect((await paused).ok()).toBeTruthy();
    // The badge, then the line saying who blocked it until when.
    await expect(page.getByRole("heading", { name: /^Blocked, Until / })).toBeVisible();
    await expect(page.getByRole("button", { name: "Unblock", exact: true }).and(page.locator('[data-testid^="group-action-"]'))).toBeVisible();

    const resumed = page.waitForResponse((response) => response.url().endsWith(`/groups/${tv!.id}/rules/internet/resume`));
    await page.locator('[aria-live="polite"]').getByRole("button", { name: "Undo" }).click();
    expect((await resumed).ok()).toBeTruthy();
    await expect(page.getByRole("button", { name: "Block", exact: true }).and(page.locator('[data-testid^="group-action-"]'))).toBeVisible();
  } finally {
    // Leave the group as the seed had it, even when a step above failed.
    await page.request.post(`/api/v1/groups/${tv!.id}/rules/internet/resume`, { headers: await csrfHeaders(page) });
    await setEnabled(true);
  }
});

test("a group card's one button and its rule dropdown, its schedule link, Show less, and a rule paused on the details page", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const name = `QA card ${test.info().project.name} ${Date.now() % 100000}`;
  const made = await page.request.post("/api/v1/groups", { headers: await csrfHeaders(page), data: { name, kind: "family", familyRole: "child" } });
  expect(made.ok()).toBeTruthy();
  const { group } = (await made.json()) as { group: { id: string } };
  const created = await page.request.post("/api/v1/rules", {
    headers: await csrfHeaders(page),
    data: { name: `${name} video`, kind: "category", groupIds: [group.id], targetIds: [4], mode: "always" },
  });
  expect(created.ok()).toBeTruthy();
  const { rule } = (await created.json()) as { rule: { id: string } };

  try {
    await page.goto("/family");
    const card = page.locator("article").filter({ has: page.getByTestId(`filter-marks-${group.id}`) });
    // Closed, the card shows no button. Open, an always-on Video rule is how the group is set up, not
    // a block on it, so its one button is Block, with Unblock for that rule in the dropdown beside it.
    await expect(card.getByTestId(`group-action-block-${group.id}`)).toHaveCount(0);
    await card.locator("button[aria-expanded=false]").first().click();
    await expect(card.getByTestId(`group-action-block-${group.id}`)).toBeVisible();
    await expect(card.getByTestId(`group-action-unblock-${group.id}`)).toHaveCount(0);
    await expect(card.getByRole("heading", { name: "Today’s schedule" })).toBeVisible();
    await card.getByRole("button", { name: `More choices for ${name}` }).click();
    await page.keyboard.press("Escape");
    const choice = card.getByTestId(`group-menu-pause-${rule.id}-${group.id}`);
    await expect(choice).toHaveCount(0);
    // Escape hands focus back to the caret.
    await expect(card.getByRole("button", { name: `More choices for ${name}` })).toBeFocused();
    await card.getByRole("button", { name: `More choices for ${name}` }).click();
    await expect(choice).toHaveText(`Unblock ${name} video`);
    await choice.click();
    // The dropdown's choice opens the rule's own sheet, for this group alone, worded as an unblock.
    const fromCard = page.getByRole("dialog", { name: `Unblock ${name} video for ${name}?` });
    const pausedFromCard = page.waitForResponse((response) => response.url().endsWith(`/groups/${group.id}/rules/${rule.id}/pause`));
    await fromCard.getByRole("button", { name: /For 30 minutes/ }).click();
    expect((await pausedFromCard).ok()).toBeTruthy();
    // The paused rule can be blocked again from the same dropdown, at once.
    await card.getByRole("button", { name: `More choices for ${name}` }).click();
    const again = card.getByTestId(`group-menu-resume-${rule.id}-${group.id}`);
    await expect(again).toHaveText(`Block ${name} video again`);
    const resumedFromCard = page.waitForResponse((response) => response.url().endsWith(`/groups/${group.id}/rules/${rule.id}/resume`));
    await again.click();
    expect((await resumedFromCard).ok()).toBeTruthy();
    await expect(card.getByTestId(`group-action-block-${group.id}`)).toBeVisible();
    await card.getByRole("button", { name: `More choices for ${name}` }).click();
    await expect(card.getByTestId(`group-menu-pause-${rule.id}-${group.id}`)).toBeVisible();
    await card.getByTestId(`group-menu-pause-${rule.id}-${group.id}`).click();
    const pausedAgain = page.waitForResponse((response) => response.url().endsWith(`/groups/${group.id}/rules/${rule.id}/pause`));
    await page.getByRole("dialog", { name: `Unblock ${name} video for ${name}?` }).getByRole("button", { name: /For 30 minutes/ }).click();
    expect((await pausedAgain).ok()).toBeTruthy();
    await card.getByTestId(`group-show-less-${group.id}`).click();
    await expect(card.getByTestId(`group-action-block-${group.id}`)).toHaveCount(0);

    await card.locator("button[aria-expanded=false]").first().click();
    await card.getByRole("link", { name: "Pause or change rules →" }).click();
    await expect(page).toHaveURL(new RegExp(`/family/${group.id}$`));

    // On the details page the rule resumes for this group alone, and pauses again.
    await expect(page.getByTestId(`schedule-${group.id}`).getByText(/Paused until /)).toBeVisible();
    await page.getByTestId(`schedule-resume-${rule.id}-${group.id}`).click();
    await page.getByTestId(`schedule-pause-${rule.id}-${group.id}`).click();
    const sheet = page.getByRole("dialog", { name: new RegExp(`^Pause .* for ${name}\\?$`) });
    const paused = page.waitForResponse((response) => response.url().endsWith(`/groups/${group.id}/rules/${rule.id}/pause`));
    await sheet.getByRole("button", { name: /For 30 minutes/ }).click();
    expect((await paused).ok()).toBeTruthy();
    await expect(page.getByTestId(`schedule-${group.id}`).getByText(/Paused until /)).toBeVisible();
    await page.getByTestId(`schedule-resume-${rule.id}-${group.id}`).click();
    await expect(page.getByTestId(`schedule-pause-${rule.id}-${group.id}`)).toBeVisible();
  } finally {
    await page.request.delete(`/api/v1/rules/${rule.id}`, { headers: await csrfHeaders(page) });
    await page.request.delete(`/api/v1/groups/${group.id}`, { headers: await csrfHeaders(page) });
  }
});

test("a scheduled category rule on now makes the card's button Unblock, with Block internet in its dropdown", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const name = `QA unblock ${test.info().project.name} ${Date.now() % 100000}`;
  const made = await page.request.post("/api/v1/groups", { headers: await csrfHeaders(page), data: { name, kind: "family", familyRole: "child" } });
  expect(made.ok()).toBeTruthy();
  const { group } = (await made.json()) as { group: { id: string } };
  // Two windows that meet, so the rule is blocking whenever the test runs, the day's last minute included.
  const created = await page.request.post("/api/v1/rules", {
    headers: await csrfHeaders(page),
    data: { name: `${name} video`, kind: "category", groupIds: [group.id], targetIds: [4], mode: "scheduled", windows: [{ name: "Morning", days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "12:00" }, { name: "Afternoon", days: [0, 1, 2, 3, 4, 5, 6], start: "12:00", end: "00:00" }] },
  });
  expect(created.ok()).toBeTruthy();
  const { rule } = (await created.json()) as { rule: { id: string } };

  try {
    await page.goto("/family");
    const card = page.locator("article").filter({ has: page.getByTestId(`filter-marks-${group.id}`) });
    await card.locator("button[aria-expanded=false]").first().click();
    // The group still has the internet, but Video is blocked on its schedule: Unblock lifts it.
    await expect(card.getByTestId(`group-action-unblock-${group.id}`)).toBeVisible();
    await expect(card.getByTestId(`group-action-block-${group.id}`)).toHaveCount(0);
    await card.getByRole("button", { name: `More choices for ${name}` }).click();
    // The only rule is the one Unblock lifts, so the dropdown offers just Block internet.
    await expect(card.getByTestId(`group-menu-pause-${rule.id}-${group.id}`)).toHaveCount(0);
    await expect(card.getByTestId(`group-menu-block-${group.id}`)).toBeVisible();
    await page.keyboard.press("Escape");
    // The group's page has the same button and dropdown, so it can block the internet too.
    await page.goto(`/family/${group.id}`);
    await expect(page.getByTestId(`group-action-unblock-${group.id}`)).toBeVisible();
    await page.getByRole("button", { name: `More choices for ${name}` }).click();
    await expect(page.getByTestId(`group-menu-block-${group.id}`)).toBeVisible();
    await page.goto("/family");
    await card.locator("button[aria-expanded=false]").first().click();
    await card.getByRole("button", { name: `More choices for ${name}` }).click();
    await card.getByTestId(`group-menu-block-${group.id}`).click();
    const sheet = page.getByRole("dialog", { name: new RegExp(`^Block .*${name}`) });
    const blocked = page.waitForResponse((response) => response.url().endsWith(`/groups/${group.id}/rules/internet/pause`));
    await sheet.getByRole("button", { name: /For 30 minutes/ }).click();
    expect((await blocked).ok()).toBeTruthy();
    await expect(card.getByTestId(`group-action-unblock-${group.id}`)).toBeVisible();
  } finally {
    await page.request.delete(`/api/v1/rules/${rule.id}`, { headers: await csrfHeaders(page) });
    await page.request.delete(`/api/v1/groups/${group.id}`, { headers: await csrfHeaders(page) });
  }
});

test("Websites rule blocks named domains, with the encrypted DNS caveat", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const groupsRes = await page.request.get("/api/v1/groups");
  const body = (await groupsRes.json()) as { groups: { id: string; name: string }[] };
  const child = body.groups.find((group) => group.name === "Betsy");
  const ruleName = `QA sites ${test.info().project.name} ${Date.now() % 100000}`;

  await page.goto(`/rules/new?group=${child!.id}`);
  await page.getByRole("group", { name: "What it blocks" }).getByRole("button", { name: "Filter" }).click();
  await expect(page.getByText(/a device using its own DNS can get around this unless Lock DNS covers its group/)).toBeVisible();
  await page.getByRole("button", { name: "Always", exact: true }).click();
  await page.getByLabel("Rule name").fill(ruleName);
  await page.getByLabel("Add a website").fill("https://www.Example.com/watch");
  await page.getByLabel("Add a website").press("Enter");
  await expect(page.getByRole("button", { name: "Remove www.example.com" })).toBeVisible();
  const created = page.waitForResponse(
    (response) => response.request().method() === "POST" && response.url().endsWith("/api/v1/rules"),
  );
  await page.getByRole("button", { name: "Create rule" }).last().click();
  const res = await created;
  expect(res.ok()).toBeTruthy();
  const { rule } = (await res.json()) as { rule: { id: string; domains: string[]; mode: string } };
  expect([rule.domains, rule.mode]).toEqual([["www.example.com"], "always"]);
  await page.request.delete(`/api/v1/rules/${rule.id}`, { headers: await csrfHeaders(page) });
});

test("cards show every household category; one UniFi cannot block offers a Websites rule", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const body = (await (await page.request.get("/api/v1/groups")).json()) as { groups: { id: string; name: string; kind: string }[] };
  const kid = body.groups.find((group) => group.kind === "family" && group.name === "Betsy");
  expect(kid, "The mock seed must include Betsy").toBeTruthy();

  await page.goto("/family");
  const marks = page.getByTestId(`filter-marks-${kid!.id}`);
  const card = page.locator("article").filter({ has: marks });
  // Not just the five UniFi categories: AI, Dating, Gambling and Adult are there too.
  await marks.getByRole("button", { name: /^\d+ more, show all \d+ categories$/ }).click();
  for (const name of ["AI", "Dating", "Gambling", "Adult", "Video"]) {
    await expect(marks.getByRole("button", { name: new RegExp(`^${name} `) })).toBeVisible();
  }

  // On a closed card a mark opens the card; open, it opens the mark's sheet.
  await marks.getByRole("button", { name: /^AI / }).click();
  await expect(card.locator("button[aria-expanded=true]")).toBeVisible();
  await marks.getByRole("button", { name: /^AI / }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText(/Your gateway has no AI category/)).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Block AI" })).toHaveCount(0);
  await sheet.getByRole("link", { name: "Block its websites" }).click();
  await expect(page).toHaveURL(/\/rules\/new\?kind=domain/);
  // A named draft titles the page with its name.
  await expect(page.getByRole("heading", { name: `AI for ${kid!.name}`, level: 1 })).toBeVisible();
  await expect(page.getByLabel("Rule name")).toHaveValue(`AI for ${kid!.name}`);
  await expect(page.getByRole("button", { name: "Remove openai.com" })).toBeVisible();

  // One Filter rule holds a category chip, an app and a category found by search, and a website.
  await page.goto(`/rules/new?kind=category&group=${kid!.id}`);
  const filterName = `QA filter picks ${test.info().project.name} ${Date.now() % 100000}`;
  await page.getByLabel("Rule name").fill(filterName);
  const categories = page.getByRole("group", { name: "Categories" });
  await categories.getByRole("button", { name: "Video" }).click();
  await expect(categories.getByRole("button", { name: "Video" })).toHaveAttribute("aria-pressed", "true");
  const more = page.getByTestId("rule-filter-more");
  const search = page.getByLabel("Search apps and categories");
  // Nothing is listed until you search the gateway's list.
  await expect(more.getByRole("button")).toHaveCount(0);
  for (const [text, name] of [["one", "Fixture App One"], ["alpha", "Fixture Category Alpha"]] as const) {
    const searched = page.waitForResponse((response) => response.url().endsWith("/api/v1/rules/plan") && (response.request().postData() ?? "").includes(`"search":"${text}"`));
    await search.fill(text);
    await searched;
    await more.getByRole("button", { name }).click();
    await expect(more.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
  }
  await search.fill("zzzz no such thing");
  await expect(more.getByText("UniFi Network has nothing by that name.")).toBeVisible();
  await search.fill("");
  await page.getByLabel("Add a website").fill("blocked.example");
  await page.getByLabel("Add a website").press("Enter");
  await expect(page.getByTestId("rule-writes").getByText("NEW", { exact: true }).first()).toBeVisible();
  const created = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith("/api/v1/rules"));
  await page.getByRole("button", { name: "Create rule" }).last().click();
  const res = await created;
  expect(res.ok()).toBeTruthy();
  const { rule } = (await res.json()) as { rule: { id: string; kind: string; filterValues: Record<string, unknown> } };
  try {
    expect(rule.kind).toBe("filter");
    expect(rule.filterValues).toMatchObject({ DPI_CATEGORY_4: true, DPI_CATEGORY_9001: true, BLOCKED_WEBSITES: ["blocked.example"] });
    expect(Object.keys(rule.filterValues).filter((key) => key.startsWith("DPI_APP_"))).toHaveLength(1);
    // Opened again, it shows everything it blocks.
    await page.goto(`/rules/${rule.id}`);
    await expect(page.getByRole("group", { name: "Categories" }).getByRole("button", { name: "Video" })).toHaveAttribute("aria-pressed", "true");
    for (const name of ["Fixture App One", "Fixture Category Alpha"]) {
      await expect(page.getByTestId("rule-filter-more").getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
    }
    await expect(page.getByRole("button", { name: "Remove blocked.example" })).toBeVisible();
  } finally {
    await page.request.delete(`/api/v1/rules/${rule.id}`, { headers: await csrfHeaders(page) });
  }

  // A category rule from an older app opens as a Filter rule with its category picked, and nothing to set up.
  const old = await page.request.post("/api/v1/rules", {
    headers: await csrfHeaders(page),
    data: { name: `QA old kind ${test.info().project.name} ${Date.now() % 100000}`, kind: "category", groupIds: [kid!.id], targetIds: [8], mode: "always" },
  });
  expect(old.ok()).toBeTruthy();
  const { rule: oldRule } = (await old.json()) as { rule: { id: string; kind: string; targetIds: number[] } };
  try {
    expect([oldRule.kind, oldRule.targetIds]).toEqual(["category", [8]]);
    await page.goto(`/rules/${oldRule.id}`);
    await expect(page.getByRole("group", { name: "Categories" }).getByRole("button", { name: "Gaming" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Nothing changes in UniFi Network.")).toBeVisible();
    await expect(page.getByText("Unsaved changes")).toHaveCount(0);
    // Saved as it is, it still reads as the category rule it was.
    const saved = page.waitForResponse((response) => response.request().method() === "PATCH" && response.url().endsWith(`/api/v1/rules/${oldRule.id}`));
    await page.getByRole("button", { name: "Save" }).last().click();
    const { rule: again } = (await (await saved).json()) as { rule: { kind: string; targetIds: number[] } };
    expect([again.kind, again.targetIds]).toEqual(["category", [8]]);
  } finally {
    await page.request.delete(`/api/v1/rules/${oldRule.id}`, { headers: await csrfHeaders(page) });
  }
});

test("Phase 4: card marks, filter sheets, soft polish, no upstream claim without a resolver", async ({ page }) => {
  await signIn(page);

  const groupsRes = await page.request.get("/api/v1/groups");
  expect(groupsRes.ok()).toBeTruthy();
  const body = (await groupsRes.json()) as {
    groups: { id: string; name: string; kind: string; familyRole: string | null }[];
  };
  // Prefer distinct seeded kids per project to reduce desktop/phone races (same as Rules shell).
  const preferredName = test.info().project.name === "phone" ? "Abby" : "Betsy";
  const child =
    body.groups.find((group) => group.kind === "family" && group.name === preferredName) ??
    body.groups.find((group) => group.kind === "family" && (group.familyRole === "child" || group.familyRole === "teen"));
  expect(child, "The mock seed must include a family child").toBeTruthy();
  const adult = body.groups.find((group) => group.familyRole === "adult");
  expect(adult).toBeTruthy();

  await page.goto("/family");
  await expect(page.getByRole("heading", { name: "Family" })).toBeVisible();
  const marks = page.getByTestId(`filter-marks-${child!.id}`);
  await expect(marks).toBeVisible();

  // Ensure Video starts Off (turn off a rule a prior run left on).
  const rulesRes = await page.request.get("/api/v1/rules");
  expect(rulesRes.ok()).toBeTruthy();
  const { rules } = (await rulesRes.json()) as {
    rules: { id: string; kind: string; enabled: boolean; groupIds?: string[]; targetIds?: number[] }[];
  };
  for (const rule of rules) {
    if (rule.kind === "category" && rule.enabled && rule.groupIds?.includes(child!.id) && rule.targetIds?.includes(4)) {
      const off = await page.request.post(`/api/v1/rules/${rule.id}/off`, { headers: await csrfHeaders(page) });
      expect(off.ok()).toBeTruthy();
    }
  }
  await page.reload();
  // Video is left unmeasured by the mock seed, so with no rule it must read "not
  // blocked" — a mark with no verdict must never imply one. The DNS-derived states are
  // asserted in upstream-marks.spec.
  await expect(marks.getByRole("button", { name: /Video not blocked/i })).toBeVisible();
  await expect(page.getByText(/Porn/i)).toHaveCount(0);
  // No App + on list cards
  await expect(marks.getByRole("button", { name: "Block an app" })).toHaveCount(0);
  // No group is exempt: an adult's card shows its marks too.
  await expect(page.getByTestId(`filter-marks-${adult!.id}`)).toBeVisible();

  // A mark opens the card, and then its sheet. With no rule and nothing measured, the
  // sheet must not claim anything about DNS either way.
  const card = page.locator("article").filter({ has: marks });
  await marks.getByRole("button", { name: /Video not blocked/i }).click();
  await expect(card.locator("button[aria-expanded=true]")).toBeVisible();
  await marks.getByRole("button", { name: /Video not blocked/i }).click();
  const offSheet = page.getByRole("dialog");
  await expect(offSheet.getByRole("heading", { name: /^(Block Video for .+\?|Turn on .+\?)$/ })).toBeVisible();
  await expect(offSheet.getByText(/DNS/i)).toHaveCount(0);
  // A choice sheet, as Block and Pause are: rows, then Cancel alone at the right.
  const choice = offSheet.getByTestId("filter-sheet-action");
  await expect(choice).toHaveAccessibleName(/^(All day, every day|Turn on)$/);
  const cancel = await offSheet.getByTestId("choice-sheet-cancel").boundingBox();
  const row = await choice.boundingBox();
  expect(cancel && row).toBeTruthy();
  expect(cancel!.y).toBeGreaterThan(row!.y + row!.height - 1);
  expect(cancel!.x + cancel!.width).toBeGreaterThan(row!.x + row!.width - 40);
  // The dialog sits on the page's body, so the cards after the one that opened it never paint over it.
  expect(await offSheet.evaluate((dialog) => dialog.parentElement?.parentElement === document.body)).toBe(true);
  expect(
    await choice.evaluate((button) => {
      const box = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(box.x + box.width - 4, box.y + box.height / 2));
    }),
  ).toBe(true);
  // Off may POST create (no rule) or PATCH enable (existing disabled rule).
  const create = page.waitForResponse((response) => {
    const method = response.request().method();
    const url = response.url();
    return (
      (method === "POST" && url.includes("/api/v1/rules") && !url.includes("/off")) ||
      (method === "PATCH" && /\/api\/v1\/rules\/[^/]+$/.test(url))
    );
  });
  // The store reloads once the change lands; the sheet asks for nothing of its own.
  let fullReads = 0;
  let catalogReads = 0;
  page.on("request", (sent) => {
    const path = new URL(sent.url()).pathname;
    if (path === "/api/v1/accounts") fullReads += 1;
    if (path === "/api/v1/dpi/applications") catalogReads += 1;
  });
  const settled = page.waitForResponse(
    async (response) => /\/api\/v1\/changes\//.test(response.url()) && ((await response.json()) as { change?: { status?: string } }).change?.status !== "pending",
  );
  await choice.click();
  const created = await create;
  expect(created.ok()).toBeTruthy();
  // The sheet names the rule by its own name, never the category inside it.
  const ruleName = ((await created.json()) as { rule: { name: string } }).rule.name;

  // The mark now stands for the rule.
  await expect(marks.getByRole("button", { name: /Video blocked by FamilyFi/i })).toBeVisible();
  await settled;
  await page.waitForLoadState("networkidle");
  expect(fullReads).toBe(1);

  // The group's page, reached from the card, reuses the app catalog this page read.
  await card.getByRole("link", { name: /^Details/ }).click();
  await expect(page).toHaveURL(new RegExp(`/family/${child!.id}$`));
  await expect(page.getByTestId(`filter-marks-${child!.id}`)).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(catalogReads).toBe(0);

  // On the group's page, the mark opens the sheet: On → Turn off
  await page.goto(`/family/${child!.id}`);
  const detailMarks = page.getByTestId(`filter-marks-${child!.id}`);
  await detailMarks.getByRole("button", { name: /Video blocked by FamilyFi/i }).click();
  const onSheet = page.getByRole("dialog");
  await expect(onSheet.getByRole("heading", { name: `Turn off ${ruleName}?` })).toBeVisible();
  await expect(onSheet.getByRole("button", { name: `Turn off ${ruleName}` })).toBeVisible();
  // A change the server refuses leaves the sheet open, saying why.
  await page.route("**/api/v1/rules/*/off", (route) =>
    route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "conflict", message: "The rule changed elsewhere." } }),
    }),
  );
  await onSheet.getByRole("button", { name: `Turn off ${ruleName}` }).click();
  await expect(onSheet.getByText("The rule changed elsewhere.")).toBeVisible();
  await expect(onSheet.getByRole("button", { name: `Turn off ${ruleName}` })).toBeEnabled();
  await page.unroute("**/api/v1/rules/*/off");
  const off = page.waitForResponse(
    (response) => response.request().method() === "POST" && /\/api\/v1\/rules\/[^/]+\/off/.test(response.url()),
  );
  await onSheet.getByRole("button", { name: `Turn off ${ruleName}` }).click();
  expect((await off).ok()).toBeTruthy();
  await expect(detailMarks.getByRole("button", { name: /Video not blocked/i })).toBeVisible();

  // GroupDetail: App + present
  await expect(page.getByRole("button", { name: "Block an app" })).toBeVisible();
  // Adding an app the server refuses keeps the form open, saying so.
  await page.getByRole("button", { name: "Block an app" }).click();
  const picker = page.getByLabel("App", { exact: true });
  await expect(picker.locator("option")).not.toHaveCount(1);
  await picker.selectOption({ index: 1 });
  await page.route("**/api/v1/rules", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "conflict", message: "The rule changed elsewhere." } }),
        })
      : route.fallback(),
  );
  await page.getByTestId("add-app-create").click();
  await expect(page.getByTestId("add-app-form").getByText("Could not block the app.")).toBeVisible();
  await page.unroute("**/api/v1/rules");
  await page.getByTestId("add-app-cancel").click();
  await expect(page.getByTestId("add-app-form")).toHaveCount(0);
  // No Category +
  await expect(page.getByRole("button", { name: "Add category filter" })).toHaveCount(0);

  // The rule editor names categories, never raw DPI ids: Video, though the gateway calls it "Media streaming".
  await page.goto("/rules/new?kind=category");
  const curated = page.getByRole("group", { name: "Categories" });
  await expect(curated.getByRole("button", { name: /Video/i })).toBeVisible();
  await expect(curated.getByText(/\(\s*4\s*\)/)).toHaveCount(0);
  await expect(page.getByText(/permanent block/i)).toHaveCount(0);

  // Network scope needs managed networks (desktop only — avoids settings races).
  if (test.info().project.name === "desktop") {
    const unifiGet = await page.request.get("/api/v1/settings/unifi");
    expect(unifiGet.ok()).toBeTruthy();
    const prev = (await unifiGet.json()) as {
      unifi: { manageAllNetworks: boolean; managedNetworkIds: string[] };
    };
    try {
      const headers = await csrfHeaders(page);
      const put = await page.request.put("/api/v1/settings/unifi", {
        headers,
        data: { manageAllNetworks: false, managedNetworkIds: [] },
      });
      expect(put.ok()).toBeTruthy();
      // With no managed networks, a rule can only cover people and things.
      await page.goto("/rules/new?kind=category");
      await expect(page.getByRole("button", { name: "Whole networks" })).toHaveCount(0);
    } finally {
      await page.request.put("/api/v1/settings/unifi", {
        headers: await csrfHeaders(page),
        data: {
          manageAllNetworks: prev.unifi.manageAllNetworks,
          managedNetworkIds: prev.unifi.managedNetworkIds,
        },
      });
    }
  }
});

test("Settings turns alerts on for the household", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.goto("/settings");
  const card = page.getByRole("region", { name: "Page content" }).getByTestId("settings-alerts");
  await expect(card).toContainText("What leaves your home");
  const toggle = card.getByRole("switch", { name: "Send alerts to the FamilyFi app" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  const saved = page.waitForRequest((request) => request.url().endsWith("/api/v1/settings/household") && request.method() === "PUT");
  await toggle.click();
  expect((await saved).postDataJSON()).toEqual({ alertsRelay: true });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await page.reload();
  const reloaded = page.getByRole("region", { name: "Page content" }).getByRole("switch", { name: "Send alerts to the FamilyFi app" });
  await expect(reloaded).toHaveAttribute("aria-checked", "true");

  // Back off, so the shared household is as the other tests expect.
  await reloaded.click();
  await expect(reloaded).toHaveAttribute("aria-checked", "false");
});

test("Settings sets and clears the house area", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  // A retry starts from no area, even when the last attempt stopped before clearing it.
  expect((await page.request.put("/api/v1/settings/household", { headers: await csrfHeaders(page), data: { area: null } })).ok()).toBeTruthy();
  await page.goto("/settings");
  const card = page.getByRole("region", { name: "Page content" }).getByTestId("settings-house-area");
  await expect(card).toContainText("Not set");
  await expect(card.getByTestId("settings-house-wifi")).toContainText("Wi-Fi here");
  const place = card.getByRole("textbox", { name: "Location" });
  // While the console's place is offered, nothing more is said; once it isn't, a local key's card
  // says a cloud key fills it in, or to type it.
  await expect(card.getByTestId("settings-house-cloud-key")).toHaveCount(0);
  await place.fill("38.8977");
  await expect(card).toContainText("Enter latitude and longitude");
  await expect(card.getByTestId("settings-house-cloud-key")).toContainText("Cloud console ID");
  await expect(card.getByTestId("settings-house-save")).toHaveAttribute("aria-disabled", "true");
  await place.fill("38.8977° N, 77.0365° W");
  await card.getByRole("combobox", { name: "How far it reaches" }).selectOption("500");
  // The reload waits for the save to land, so it reads the saved area.
  const saved = page.waitForResponse((response) => response.url().endsWith("/api/v1/settings/household") && response.request().method() === "PUT");
  await card.getByTestId("settings-house-save").click();
  const response = await saved;
  expect(response.ok()).toBeTruthy();
  expect(response.request().postDataJSON()).toEqual({ area: { latitude: 38.8977, longitude: -77.0365, radiusMeters: 500 } });
  await page.reload();
  const reloaded = page.getByRole("region", { name: "Page content" }).getByTestId("settings-house-area");
  await expect(reloaded.getByRole("textbox", { name: "Location" })).toHaveValue("38.8977, -77.0365");
  // Nothing changed since the save, so there is nothing to save.
  await expect(reloaded.getByTestId("settings-house-save")).toHaveAttribute("aria-disabled", "true");

  // Cleared, so the shared household is as the other tests expect.
  await expect(reloaded.getByRole("combobox", { name: "How far it reaches" })).toHaveValue("500");
  await reloaded.getByTestId("settings-house-clear").click();
  await page.getByTestId("confirm-dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(reloaded.getByRole("textbox", { name: "Location" })).toHaveValue("38.8977, -77.0365");
  await reloaded.getByTestId("settings-house-clear").click();
  const cleared = page.waitForRequest((request) => request.url().endsWith("/api/v1/settings/household") && request.method() === "PUT");
  await page.getByTestId("confirm-dialog").getByRole("button", { name: "Clear area" }).click();
  expect((await cleared).postDataJSON()).toEqual({ area: null });
  await expect(reloaded).toContainText("Not set");
});
