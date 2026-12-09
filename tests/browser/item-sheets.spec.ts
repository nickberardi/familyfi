import { expect, test, type Page } from "./fixtures";

const password = process.env.FAMILYFI_DEFAULT_PASSWORD;
const shots = process.env.ASKS_SCREENSHOT_DIR;

// The household's answers are faked per page; one at a time keeps them apart.
test.describe.configure({ mode: "serial" });

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

async function signIn(page: Page) {
  test.skip(!password, "FAMILYFI_DEFAULT_PASSWORD is required for browser tests");
  const login = await page.request.post("/api/v1/auth/login", { data: { username: "admin", password, client: "browser" } });
  expect(login.ok()).toBe(true);
}

async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}-${test.info().project.name}.png`, fullPage: true });
}

type Group = { id: string; name: string; kind: string };

/**
 * Cassie with a filter rule of her own (issue 616): Gaming and Gambling blocked, roblox.com lifted for
 * her for an hour, and, when `asked`, her phone's ask for 30 minutes of Gambling waiting. The
 * filter's catalog says Gambling shares websites with Gaming. Every write is answered as FamilyFi
 * would, and recorded.
 */
async function withFilterRule(page: Page, asked: boolean) {
  const { groups } = (await (await page.request.get("/api/v1/groups")).json()) as { groups: Group[] };
  const group = groups.find((item) => item.kind === "family" && item.name === "Cassie")!;
  expect(group, "the seed household has Cassie").toBeTruthy();
  const now = Date.now();
  const rule = {
    id: "browser-filter",
    name: "School nights",
    kind: "filter",
    scope: "group",
    groupIds: [group.id],
    picks: ["slot:gaming", "GAMBLING"],
    sitesDeny: ["roblox.com"],
    sitesAllow: [],
    askable: ["slot:gaming", "GAMBLING", "site:roblox.com"],
    enabled: true,
    mode: "always",
    windows: [],
    pause: { active: false, until: null, kind: "pause", by: null },
    useGeneratedName: false,
    policyNames: [],
    builtIn: null,
    itemLifts: [{ groupId: group.id, item: "site:roblox.com", until: new Date(now + 60 * 60_000).toISOString(), appliesAt: new Date(now + 60_000).toISOString(), by: null }],
    itemAsks: asked ? [{ askId: "ask-item", groupId: group.id, item: "GAMBLING" }] : [],
  };
  const ask = { id: "ask-item", about: "rule", ruleId: rule.id, minutes: 30, state: "waiting", at: new Date(now - 5 * 60_000).toISOString(), expiresAt: new Date(now + 55 * 60_000).toISOString() };
  const writes: { path: string; body: unknown }[] = [];
  await page.route(/\/api\/v1\/rules(\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    if (route.request().url().includes("catalog=true")) {
      return route.fulfill({
        json: { rules: [], catalog: [{ key: "GAMBLING", area: "parental", name: "Gambling", overlaps: ["slot:gaming"] }, { key: "slot:gaming", area: "more", name: "Gaming" }] },
      });
    }
    const response = await route.fetch();
    const body = (await response.json()) as { rules: unknown[] };
    await route.fulfill({ response, json: { ...body, rules: [...body.rules, rule] } });
  });
  await page.route(/\/api\/v1\/groups(\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET" || !asked) return route.fallback();
    const response = await route.fetch();
    const body = (await response.json()) as { groups: Group[] };
    await route.fulfill({ response, json: { ...body, groups: body.groups.map((item) => (item.id === group.id ? { ...item, ask } : item)) } });
  });
  await page.route(`**/api/v1/groups/${group.id}/rules/${rule.id}/*`, async (route) => {
    const body = route.request().postDataJSON() as { askId?: string };
    writes.push({ path: new URL(route.request().url()).pathname, body });
    // Another parent answered first: the first answer stands, and FamilyFi says whose it was.
    if (body.askId && writes.length > 1) {
      return route.fulfill({ status: 409, json: { error: { code: "ask_closed", message: "Nick already answered yes." } } });
    }
    await route.fulfill({ json: { rule } });
  });
  return { group, writes };
}

test("unblocks one item for one group, asking first when it shares websites, and ends a lift", async ({ page }) => {
  await signIn(page);
  const { group, writes } = await withFilterRule(page, false);
  await page.goto("/family");
  await page.getByTestId(`group-header-${group.id}`).click();

  // The lift's line in the schedule, with when it ends and the countdown until the filter has it.
  const lift = page.getByTestId(`item-lift-site:roblox.com-${group.id}`);
  await lift.scrollIntoViewIfNeeded();
  await expect(lift).toContainText(/roblox.com allowed · until \d{1,2}:\d\d [AP]M/);
  await expect(lift).toContainText("UniFi Network has it in about 1 minute.");
  await shot(page, "item-lift-card");

  await page.getByTestId(`item-unblock-GAMBLING-${group.id}`).click();
  const sheet = page.getByRole("dialog", { name: "Unblock Gambling for Cassie?" });
  await expect(sheet).toContainText("Everything else in School nights, and the rule for everyone else, stays as it is.");
  await shot(page, "item-unblock-sheet");
  await sheet.getByRole("button", { name: /^For 30 minutes/ }).click();
  const overlap = page.getByRole("dialog", { name: "These share some websites" });
  await expect(overlap).toBeVisible();
  await shot(page, "item-overlap-sheet");
  await overlap.getByRole("button", { name: /^Just this one/ }).click();
  await expect(overlap).toHaveCount(0);

  await lift.getByRole("button", { name: "End now" }).click();
  await expect.poll(() => writes.map((write) => [write.path.split("/").at(-1), (write.body as { item?: string; overlaps?: string }).item, (write.body as { overlaps?: string }).overlaps])).toEqual([
    ["allow", "GAMBLING", "keep"],
    ["disallow", "site:roblox.com", undefined],
  ]);
});

test("answers an ask for one item, and a second answer shows the first", async ({ page }) => {
  await signIn(page);
  const { group, writes } = await withFilterRule(page, true);
  await page.goto("/family");
  await expect(page.getByTestId(`group-ask-line-${group.id}`)).toHaveText(/^Asked for 30 minutes of Gambling · /);
  await page.getByTestId(`group-ask-${group.id}`).click();
  const sheet = page.getByRole("dialog", { name: "Cassie asked for 30 minutes of Gambling" });
  await expect(sheet).toBeVisible();
  await shot(page, "item-ask-sheet");
  await sheet.getByRole("button", { name: /^Allow 30 minutes/ }).click();
  const overlap = page.getByRole("dialog", { name: "These share some websites" });
  await overlap.getByRole("button", { name: /^Lift both/ }).click();
  await expect.poll(() => writes.at(-1)?.body).toEqual({ askId: "ask-item", overlaps: "lift" });

  // The same ask answered again: FamilyFi refuses with the first answer, which the page shows.
  await page.getByTestId(`group-ask-${group.id}`).click();
  await sheet.getByRole("button", { name: /^Allow 30 minutes/ }).click();
  await page.getByRole("dialog", { name: "These share some websites" }).getByRole("button", { name: /^Just this one/ }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Nick already answered yes." })).toBeVisible();
  await shot(page, "item-ask-closed");
});
