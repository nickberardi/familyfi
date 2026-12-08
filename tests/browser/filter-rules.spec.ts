import { expect, test, type Page } from "./fixtures";

const username = process.env.FAMILYFI_RECOVERY_USERNAME ?? "admin";
const password = process.env.FAMILYFI_DEFAULT_PASSWORD;

async function signIn(page: Page) {
  test.skip(!password, "FAMILYFI_DEFAULT_PASSWORD is required for browser tests");
  const login = await page.request.post("/api/v1/auth/login", { data: { username, password, client: "browser" } });
  if (!login.ok()) throw new Error(`login failed (${login.status()})`);
}

async function csrf(page: Page): Promise<Record<string, string>> {
  const value = (await page.context().cookies()).find((cookie) => cookie.name === "familyfi_csrf")?.value ?? "";
  return { "x-csrf-token": value, "content-type": "application/json" };
}

async function create(page: Page, data: object): Promise<string> {
  const created = await page.request.post("/api/v1/rules", { headers: await csrf(page), data });
  expect(created.status()).toBe(201);
  return ((await created.json()) as { rule: { id: string } }).rule.id;
}

test("a v1 rule opens in the old editor, a filter rule in the catalog's sections, and a website list names what it needs", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const groups = (await (await page.request.get("/api/v1/groups")).json()) as { groups: { id: string; kind: string }[] };
  const child = groups.groups.find((group) => group.kind === "family")!;
  const ids = [
    await create(page, { name: "Browser v1 websites", kind: "domain", groupIds: [child.id], domains: ["games.example"], mode: "always" }),
    await create(page, { name: "Browser filter", kind: "filter", groupIds: [child.id], picks: ["FAMILY", "slot:video"], mode: "always" }),
    await create(page, { name: "Browser websites need", kind: "filter", groupIds: [child.id], sitesDeny: ["games.example"], mode: "always" }),
  ];
  // The web has one appearance; a tall window shows the whole editor, which scrolls inside the page.
  await page.setViewportSize({ width: 1280, height: 2000 });
  const shot = (name: string) => page.screenshot({ path: test.info().outputPath(`${name}-desktop-light.png`) });
  try {
    await page.goto(`/rules/${ids[0]}`);
    await expect(page.getByRole("button", { name: "Websites", exact: true, pressed: true })).toBeVisible();
    await expect(page.getByText("Parental controls")).toHaveCount(0);
    await shot("rule-editor-v1");

    await page.goto(`/rules/${ids[1]}`);
    await expect(page.getByText("Parental controls")).toBeVisible();
    await expect(page.getByRole("button", { name: "Filter", exact: true, pressed: true })).toBeVisible();
    await shot("rule-editor-filter");

    await page.goto(`/rules/${ids[2]}`);
    await expect(page.getByText("Websites aren’t being blocked")).toBeVisible();
    await shot("rule-editor-filter-requirement");
    await page.getByRole("button", { name: "Turn it on" }).click();
    await expect(page.getByText("Websites aren’t being blocked")).toHaveCount(0);
    await expect(page.getByText("Turned on for Websites")).toBeVisible();
  } finally {
    for (const id of ids) await page.request.delete(`/api/v1/rules/${id}`, { headers: await csrf(page) });
  }
});
