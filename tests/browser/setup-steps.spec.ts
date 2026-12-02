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

  // Other specs share the household and finish steps (a paired app finishes "Pair the FamilyFi app"),
  // so skip whichever optional step is still left.
  const card = page.getByTestId("setup-steps");
  const skip = card.locator('[data-testid^="setup-skip-"]').first();
  const id = ((await skip.getAttribute("data-testid")) ?? "").replace("setup-skip-", "");
  expect(id).not.toBe("");
  const step = page.getByTestId(`setup-step-${id}`);
  // Its accessible name is "Skip: <the step's title>".
  const title = ((await skip.getAttribute("aria-label")) ?? "").replace(/^Skip: /, "");
  expect(title).not.toBe("");
  const before = (await card.getByText(/^\d+ of \d+ done$/).textContent()) ?? "";
  await skip.click();
  await expect(step).toHaveCount(0);
  // A skipped step isn't counted done; the fold says it was skipped.
  await expect(card.getByText(/^\d+ of \d+ done$/)).toHaveText(before);
  await expect(page.getByTestId("setup-done")).toContainText(/\d+ skipped/);
  await page.getByTestId("setup-done").click();
  await expect(page.getByTestId(`setup-finished-${id}`)).toHaveText(`${title} · Skipped`);
});
