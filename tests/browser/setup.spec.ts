import { expect, test, type Page } from "./fixtures";

const username = process.env.FAMILYFI_RECOVERY_USERNAME ?? "admin";
const password = process.env.FAMILYFI_DEFAULT_PASSWORD;

async function signIn(page: Page) {
  test.skip(!password, "FAMILYFI_DEFAULT_PASSWORD is required for browser tests");
  const login = await page.request.post("/api/v1/auth/login", {
    data: { username, password, client: "browser" },
  });
  if (!login.ok()) throw new Error(`login failed (${login.status()})`);
}

/**
 * Setup's login step on the seed household, as a new install sees it: no adult has a login yet. The
 * accounts list, the new login and its sign-in are answered here, so the shared household keeps its
 * own logins and the browser stays the recovery admin for the specs after this one.
 */
test("setup makes the parent's own login and signs in with it, or skips it for someone else", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const recovery = { id: "a-recovery", username, displayName: "Admin", kind: "recovery", isAdmin: true, groupId: null, recovery: true };
  await page.route("**/api/v1/accounts", (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: { accounts: [recovery] } }) : route.fallback(),
  );
  const created: unknown[] = [];
  await page.route("**/api/v1/accounts", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    created.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { account: { ...recovery, id: "a-new", kind: "personal", recovery: false, username: "parent" } } });
  });
  const signIns: unknown[] = [];
  await page.route("**/api/v1/auth/login", (route) => {
    signIns.push(route.request().postDataJSON());
    // The first sign-in with the new login fails, as a dropped connection would.
    return signIns.length === 1
      ? route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "FamilyFi didn’t answer. Try again." } } })
      : route.fulfill({ json: {} });
  });
  // Saving the gateway again changes nothing; keep the shared household's settings as they are.
  await page.route("**/api/v1/settings/unifi", (route) => (route.request().method() === "PUT" ? route.fulfill({ json: {} }) : route.fallback()));

  await page.goto("/setup");
  const step = page.getByRole("region", { name: /./ });
  await page.getByLabel("I’ve saved this password").check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Test connection" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Pick networks to watch" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Add your household" })).toBeVisible();
  await expect(page.getByText("You make your own login next.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { name: "Create your login" })).toBeVisible();
  await expect(page.getByText("Step 5 of 6")).toBeVisible();
  const who = page.getByLabel("Which one is you?");
  const first = await who.locator("option").first().textContent();
  await expect(who).toHaveValue(/.+/);
  await expect(page.getByLabel("Username")).not.toHaveValue("");

  // Setting it up for someone else skips the login and says where one is made later.
  await who.selectOption({ label: "I’m setting this up for them" });
  await expect(page.getByLabel("Password", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Each adult can get a login later in Settings › Household. A device needs one to pair.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Skip for now" })).toBeVisible();

  await who.selectOption({ label: first ?? "" });
  await page.getByLabel("Password", { exact: true }).fill("short");
  await page.getByLabel("Confirm password").fill("short");
  await page.getByRole("button", { name: "Create login" }).click();
  await expect(step.getByRole("alert")).toHaveText("Use at least 8 characters for the password.");
  expect(created).toEqual([]);

  await page.getByLabel("Username").fill("parent");
  await page.getByLabel("Password", { exact: true }).fill("long-enough");
  await page.getByLabel("Confirm password").fill("long-enough");
  await page.getByRole("button", { name: "Create login" }).click();
  // Made, but not signed in: setup says so, claims nothing, and trying again only signs in.
  await expect(step.getByRole("alert")).toHaveText("FamilyFi didn’t answer. Try again.");
  await expect(page.getByRole("status")).toHaveCount(0);
  await expect(page.getByLabel("Which one is you?")).toBeDisabled();
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Suggested schedules" })).toBeVisible();
  expect(created).toEqual([expect.objectContaining({ username: "parent", displayName: first, password: "long-enough", isAdmin: true })]);
  const parentSignIn = { username: "parent", password: "long-enough", client: "browser" };
  expect(signIns).toEqual([parentSignIn, parentSignIn]);

  // Going back shows the login made, and never makes it again.
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("status")).toHaveText(`Signed in as ${first} (parent)`);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Suggested schedules" })).toBeVisible();
  expect(created).toHaveLength(1);
});

test("setup run again leaves the login step out once an adult has an admin login", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.route("**/api/v1/settings/unifi", (route) => (route.request().method() === "PUT" ? route.fulfill({ json: {} }) : route.fallback()));
  await page.goto("/setup");
  await page.getByLabel("I’ve saved this password").check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Test connection" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Add your household" })).toBeVisible();
  await expect(page.getByText("Step 4 of 5")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Suggested schedules" })).toBeVisible();
  await expect(page.getByText("Step 5 of 5")).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: "Add your household" })).toBeVisible();
});

test("on a new household, the login step starts on the first adult just added", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const recovery = { id: "a-recovery", username, displayName: "Admin", kind: "recovery", isAdmin: true, groupId: null, recovery: true };
  await page.route("**/api/v1/accounts", (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: { accounts: [recovery] } }) : route.fallback(),
  );
  // Nobody lives here yet; the people added on the household step are answered here.
  await page.route("**/api/v1/groups", async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON() as { name: string };
      return route.fulfill({ status: 201, json: { group: { id: `g-${body.name.toLowerCase()}` } } });
    }
    const response = await route.fetch();
    const { groups } = (await response.json()) as { groups: { kind: string }[] };
    return route.fulfill({ response, json: { groups: groups.filter((group) => group.kind !== "family") } });
  });
  await page.route("**/api/v1/groups/*", (route) => (route.request().method() === "PUT" ? route.fulfill({ json: {} }) : route.fallback()));
  await page.route("**/api/v1/settings/unifi", (route) => (route.request().method() === "PUT" ? route.fulfill({ json: {} }) : route.fallback()));

  await page.goto("/setup");
  await page.getByLabel("I’ve saved this password").check();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Test connection" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  for (const name of ["Robin", "Kit"]) {
    await page.getByLabel("Name").fill(name);
    await page.getByRole("button", { name: "Add", exact: true }).click();
  }
  await page.getByRole("radiogroup", { name: "Robin role" }).getByRole("radio", { name: "adult" }).click();
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { name: "Create your login" })).toBeVisible();
  await expect(page.getByLabel("Which one is you?")).toHaveValue("g-robin");
  await expect(page.getByLabel("Username")).toHaveValue("robin");
  await expect(page.getByRole("button", { name: "Create login" })).toBeVisible();
});
