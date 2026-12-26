import AxeBuilder from "@axe-core/playwright";

import { expect, test, type Page } from "./fixtures";

import { answerConfirm } from "./confirm-dialog";

const password = process.env.FAMILYFI_DEFAULT_PASSWORD;
const shots = process.env.SCREEN_TIME_SCREENSHOT_DIR;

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

/** Screenshots for review, when `SCREEN_TIME_SCREENSHOT_DIR` names a folder for them. */
async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}-${test.info().project.name}.png`, fullPage: true });
}

/** WCAG 2.1 A and AA with axe; only within `within` when given, as the card on a page other specs hold. */
async function expectAccessible(page: Page, what: string, within?: string) {
  const builder = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  const result = await (within ? builder.include(within) : builder).analyze();
  const problems = result.violations.flatMap((violation) => violation.nodes.map((node) => `${violation.id} at ${node.target.join(" ")}: ${violation.help}`));
  expect(problems, `${what} accessibility`).toEqual([]);
}

type Group = { id: string; name: string; kind: string };
type Rule = { id: string; name: string; groupIds?: string[]; builtIn: string | null; scope: string };

async function cassie(page: Page): Promise<Group> {
  const { groups } = (await (await page.request.get("/api/v1/groups")).json()) as { groups: Group[] };
  const group = groups.find((item) => item.kind === "family" && item.name === "Cassie");
  expect(group, "the seed household has Cassie").toBeTruthy();
  return group!;
}

/**
 * A child's phone can't pair in a browser test, so the paired devices' answer carries Cassie's
 * iPhone as FamilyFi sends it, with Screen Time allowed or not.
 */
async function withPhone(page: Page, group: Group, protection: "on" | "notAllowed", extra: Record<string, unknown> = {}) {
  await page.route(/\/api\/v1\/paired\/devices$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as { devices: unknown[] };
    body.devices.push({
      id: "me-browser",
      displayName: "Cassie's iPhone",
      clientType: "me",
      scope: "me:askOnly",
      actsAs: null,
      person: { id: group.id, name: group.name },
      protection,
      protectionAt: new Date().toISOString(),
      parentDeviceId: null,
      enrolledAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
      appVersion: "1.2.0",
      revokedAt: null,
      pairedVia: null,
      edgeTokens: [],
      sessions: [],
      ...extra,
    });
    await route.fulfill({ response, json: body });
  });
}

/** The household's Alerts on or off, for this page only: other specs share the household. */
async function withAlerts(page: Page, alertsRelay: boolean) {
  await page.route(/\/api\/v1\/settings\/household$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const { household } = (await response.json()) as { household: object };
    await route.fulfill({ response, json: { household: { ...household, alertsRelay } } });
  });
}

async function clear(page: Page, group: Group) {
  const base = `/api/v1/groups/${group.id}/screen-time`;
  const { profiles } = (await (await page.request.get(base)).json()) as { profiles: { id: string }[] };
  for (const profile of profiles) await page.request.delete(`${base}/profiles/${profile.id}`, { headers: await csrf(page) });
  await page.request.delete(`${base}/always-allowed`, { headers: await csrf(page) });
}

test("a child's page lists their Screen Time profiles, and a profile is made, changed and deleted", async ({ page }) => {
  await signIn(page);
  const group = await cassie(page);
  await clear(page, group);
  await withPhone(page, group, "on");
  const { rules } = (await (await page.request.get("/api/v1/rules")).json()) as { rules: Rule[] };
  const rule = rules.find((item) => !item.builtIn && item.scope === "group" && item.groupIds?.includes(group.id));
  expect(rule, "the seed household has a rule that covers Cassie").toBeTruthy();

  await page.goto(`/family/${group.id}`);
  const card = page.getByTestId("screen-time");
  await expect(card).toContainText("No profiles yet.");
  await expect(card.getByTestId("screen-time-always-allowed")).toContainText("No apps chosen yet");
  await shot(page, "screen-time-card-empty");
  await expectAccessible(page, "An empty Screen Time card", '[data-testid="screen-time"]');

  await card.getByTestId("screen-time-new").click();
  await expect(page).toHaveURL(new RegExp(`/family/${group.id}/screen-time/new$`));
  await expect(page.getByTestId("profile-no-apps")).toBeVisible();
  await page.getByLabel("Name").fill("Homework");
  await page.getByTestId(`profile-rule-${rule!.id}`).click();
  await shot(page, "screen-time-profile-new");
  await expectAccessible(page, "A new Screen Time profile");
  await page.getByRole("button", { name: "Create profile" }).click();

  await expect(page).toHaveURL(new RegExp(`/family/${group.id}$`));
  const row = page.getByTestId("screen-time").getByRole("button", { name: /^Homework/ });
  await expect(row).toContainText("No apps chosen yet");
  await expect(row).toContainText(`On during ${rule!.name}`);

  // The pick comes from Apple's picker on an iPhone; here the API stands in for it.
  const { profiles } = (await (await page.request.get(`/api/v1/groups/${group.id}/screen-time`)).json()) as { profiles: { id: string }[] };
  const saved = await page.request.patch(`/api/v1/groups/${group.id}/screen-time/profiles/${profiles[0].id}`, {
    headers: await csrf(page),
    data: { selection: "QXBwbGUncyBwaWNr", counts: { apps: 6, categories: 2, websites: 1 } },
  });
  expect(saved.ok()).toBe(true);
  await page.request.put(`/api/v1/groups/${group.id}/screen-time/always-allowed`, { headers: await csrf(page), data: { selection: "ZmV3ZXI=", counts: { apps: 4, categories: 0, websites: 0 } } });
  await page.reload();
  await expect(page.getByTestId("screen-time").getByRole("button", { name: /^Homework/ })).toContainText("Blocks 6 apps, 2 categories and 1 website");
  await expect(page.getByTestId("screen-time-always-allowed")).toContainText("4 apps stay on whatever is blocked");
  await shot(page, "screen-time-card");

  await page.getByTestId("screen-time-always-allowed").click();
  await expect(page.getByTestId("profile-counts")).toHaveText("4 apps");
  await shot(page, "screen-time-always-allowed");
  await expectAccessible(page, "Always allowed");
  await page.getByRole("link", { name: "← Cassie" }).click();

  await page.getByTestId("screen-time").getByRole("button", { name: /^Homework/ }).click();
  await expect(page.getByTestId("profile-counts")).toHaveText("6 apps, 2 categories and 1 website");
  await page.getByRole("button", { name: "Allow only chosen apps" }).click();
  await expect(page.getByRole("button", { name: "Allow only chosen apps" })).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(300); // the segment's fade, for the screenshot
  await shot(page, "screen-time-profile");
  await expectAccessible(page, "A Screen Time profile");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("screen-time").getByRole("button", { name: /^Homework/ })).toContainText("Allows only 6 apps, 2 categories and 1 website");

  await page.getByTestId("screen-time").getByRole("button", { name: /^Homework/ }).click();
  await page.getByTestId("profile-delete").click();
  await shot(page, "screen-time-profile-delete");
  await answerConfirm(page);
  await expect(page.getByTestId("screen-time")).toContainText("No profiles yet.");
  await clear(page, group);
});

test("the card says what is missing: no FamilyFi Me yet, or Screen Time off on the device", async ({ page }) => {
  await signIn(page);
  const group = await cassie(page);
  await page.goto(`/family/${group.id}`);
  await expect(page.getByTestId("screen-time")).toContainText("Pair FamilyFi Me on Cassie’s iPhone or iPad first.");
  await expect(page.getByTestId("screen-time-new")).toHaveCount(0);
  await shot(page, "screen-time-card-not-paired");

  await withPhone(page, group, "notAllowed");
  await page.reload();
  await expect(page.getByTestId("screen-time-off")).toContainText("Screen Time is off on Cassie’s device");
  await shot(page, "screen-time-card-off");
  await expectAccessible(page, "The Screen Time card with Screen Time off", '[data-testid="screen-time"]');
});

test("the card says what reached the child's phone: a change on its way, a rule refused, a pick that doesn't match", async ({ page }) => {
  await signIn(page);
  const group = await cassie(page);
  await clear(page, group);
  const { rules } = (await (await page.request.get("/api/v1/rules")).json()) as { rules: Rule[] };
  const rule = rules.find((item) => !item.builtIn && item.scope === "group" && item.groupIds?.includes(group.id));
  expect(rule, "the seed household has a rule that covers Cassie").toBeTruthy();
  const created = await page.request.post(`/api/v1/groups/${group.id}/screen-time/profiles`, {
    headers: await csrf(page),
    data: { name: "Homework", mode: "block", ruleIds: [rule!.id], selection: "QXBwbGUncyBwaWNr", counts: { apps: 6, categories: 0, websites: 0 } },
  });
  expect(created.ok()).toBe(true);
  const profile = (await created.json()) as { id: string };
  const sent = new Date(Date.now() - 60_000);
  await withAlerts(page, true);
  await withPhone(page, group, "on", {
    routineReport: { appliedAt: new Date(sent.getTime() - 3_600_000).toISOString(), refused: [rule!.id], unmatched: [profile.id], authorization: "child", notices: "allowed" },
    routineSentAt: sent.toISOString(),
  });

  await page.goto(`/family/${group.id}`);
  const card = page.getByTestId("screen-time");
  await expect(card.getByTestId("routine-pending-me-browser")).toContainText("Sent to Cassie's iPhone at");
  await expect(card.getByTestId("routine-pending-me-browser")).toContainText("It confirms when Cassie next opens FamilyFi Me.");
  await expect(card.getByTestId(`routine-refused-me-browser-${rule!.id}`)).toContainText(`${rule!.name} didn’t start on Cassie's iPhone`);
  await expect(card.getByRole("button", { name: /^Homework/ })).toContainText("Doesn’t match Cassie’s phone. Choose apps again.");
  await shot(page, "screen-time-card-routine");
  await expectAccessible(page, "The Screen Time card with the routine's status", '[data-testid="screen-time"]');
  await clear(page, group);
});

for (const { title, alerts, notices, line, words } of [
  { title: "its notifications are off", alerts: true, notices: "denied", line: "no-notices", words: /^Notifications from FamilyFi Me are off on Cassie's iPhone\. It last got the rules .*at \d+:\d\d [AP]M, and gets changes when Cassie opens the app\.$/ },
  { title: "the household's Alerts are off", alerts: false, notices: "allowed", line: "alerts-off", words: /^Alerts are off in Settings\. Cassie's iPhone last got the rules .*at \d+:\d\d [AP]M, and gets changes when Cassie opens FamilyFi Me\.$/ },
]) {
  test(`the Screen Time card never says a rule is on when ${title}`, async ({ page }) => {
    await signIn(page);
    const group = await cassie(page);
    await clear(page, group);
    await withAlerts(page, alerts);
    const got = new Date(Date.now() - 3_600_000).toISOString();
    await withPhone(page, group, "on", { routineReport: { appliedAt: got, refused: [], unmatched: [], authorization: "child", notices }, routineSentAt: null });

    await page.goto(`/family/${group.id}`);
    const card = page.getByTestId("screen-time");
    await expect(card.getByTestId(`routine-${line}-me-browser`)).toHaveText(words);
    await expect(card.getByTestId("routine-applied-me-browser")).toHaveCount(0);
    await shot(page, `screen-time-card-${line}`);
    await expectAccessible(page, "The Screen Time card for a phone FamilyFi can't tell", '[data-testid="screen-time"]');
  });
}

test("a profile's settings and websites: switched while it's on, only these websites with their own list", async ({ page }) => {
  await signIn(page);
  const group = await cassie(page);
  await clear(page, group);
  await withPhone(page, group, "on");
  const created = await page.request.post(`/api/v1/groups/${group.id}/screen-time/profiles`, { headers: await csrf(page), data: { name: "School", mode: "allowOnly" } });
  expect(created.ok()).toBe(true);
  const profile = (await created.json()) as { id: string };

  await page.goto(`/family/${group.id}/screen-time/${profile.id}`);
  await expect(page.getByText("These also change on Cassie's iPhone while School is on, and go back when it ends.")).toBeVisible();
  const installing = page.getByRole("switch", { name: "Installing apps" });
  await expect(installing).toHaveAttribute("aria-checked", "false");
  await expect(installing).toContainText("Allowed");
  await installing.click();
  await expect(installing).toHaveAttribute("aria-checked", "true");
  await expect(installing).toContainText("Blocked");
  await page.getByRole("switch", { name: "Siri" }).click();

  await expect(page.getByRole("textbox", { name: "Add a website" })).toHaveCount(0);
  await page.getByRole("button", { name: "Only these" }).click();
  await expect(page.getByText("Only the websites below open. Everything else is off.")).toBeVisible();
  // "Only these" with no websites is not saved.
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("profile-error")).toHaveText("Add at least one website.");

  const field = page.getByRole("textbox", { name: "Add a website" });
  await field.fill("not a site");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByTestId("profile-website-error")).toHaveText("“not a site” is not a website domain.");
  await field.fill("https://www.KhanAcademy.org/math");
  await field.press("Enter");
  await field.fill("docs.google.com");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await field.fill("example.com");
  await field.press("Enter");
  await expect(page.getByTestId("profile-websites").getByRole("listitem")).toHaveText(["www.khanacademy.org", "docs.google.com", "example.com"]);
  await page.getByRole("button", { name: "Remove example.com" }).click();
  await expect(page.getByTestId("profile-website-example.com")).toHaveCount(0);
  await shot(page, "screen-time-profile-settings");
  await expectAccessible(page, "A Screen Time profile's settings and websites");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(new RegExp(`/family/${group.id}$`));

  const read = (await (await page.request.get(`/api/v1/groups/${group.id}/screen-time`)).json()) as { profiles: { id: string; settings: unknown }[] };
  expect(read.profiles.find((item) => item.id === profile.id)!.settings).toEqual({
    denyAppInstallation: true,
    denySiri: true,
    webFilter: { kind: "only", domains: ["docs.google.com", "www.khanacademy.org"] },
  });

  // Switching away from only these drops its websites.
  await page.goto(`/family/${group.id}/screen-time/${profile.id}`);
  await expect(page.getByTestId("profile-website-docs.google.com")).toBeVisible();
  await page.getByRole("button", { name: "Limit adult sites" }).click();
  await page.getByRole("switch", { name: "Siri" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(new RegExp(`/family/${group.id}$`));
  const after = (await (await page.request.get(`/api/v1/groups/${group.id}/screen-time`)).json()) as { profiles: { id: string; settings: unknown }[] };
  expect(after.profiles.find((item) => item.id === profile.id)!.settings).toEqual({ denyAppInstallation: true, webFilter: { kind: "adult" } });
  await clear(page, group);
});
