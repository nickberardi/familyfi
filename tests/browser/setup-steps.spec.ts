import { expect, test, type Page } from "./fixtures";

const password = process.env.FAMILYFI_DEFAULT_PASSWORD;

async function signIn(page: Page) {
  test.skip(!password, "FAMILYFI_DEFAULT_PASSWORD is required for browser tests");
  const login = await page.request.post("/api/v1/auth/login", { data: { username: "admin", password, client: "browser" } });
  expect(login.ok()).toBe(true);
}

test("Setup leads the navigation with its steps left, and Skip folds a step away", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.goto("/finish-setup");
  await expect(page.getByRole("heading", { name: "Setup", exact: true })).toBeVisible();
  // First in Household, above Family.
  const links = page.locator("aside nav a");
  await expect(links.first()).toContainText("Setup");

  const card = page.getByTestId("setup-steps");
  const pair = page.getByTestId("setup-step-phone");
  await expect(pair).toContainText("Pair the FamilyFi app");
  const before = (await card.getByText(/^\d+ of \d+ done$/).textContent()) ?? "";
  await page.getByTestId("setup-skip-phone").click();
  await expect(pair).toHaveCount(0);
  // A skipped step isn't counted done; the fold says it was skipped.
  await expect(card.getByText(/^\d+ of \d+ done$/)).toHaveText(before);
  await expect(page.getByTestId("setup-done")).toContainText("1 skipped");
  await page.getByTestId("setup-done").click();
  await expect(page.getByTestId("setup-finished-phone")).toHaveText("Pair the FamilyFi app · Skipped");
});
