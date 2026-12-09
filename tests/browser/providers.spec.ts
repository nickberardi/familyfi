/**
 * Settings › Gateway's provider cards (issue 620, PR14): one card per capability. In tests the mock
 * is a choice in every card, with a profile picker; each profile's "can't do" lines and the rules a
 * switch removes show before saving.
 */
import { answerConfirm } from "./confirm-dialog";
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

test("each capability has a card; the mock and its profiles show what the setup can't do and what a switch removes", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1280, height: 2400 });
  const shot = (name: string) => page.screenshot({ path: test.info().outputPath(`${name}-desktop-light.png`), fullPage: true });
  // A switch keeps only Block workarounds in Household protections: put its picks back after.
  const { rule: protections } = (await (await page.request.get("/api/v1/rules/protections")).json()) as { rule: { picks: string[] } };
  try {
    await page.goto("/settings?tab=gateway");
    for (const card of ["provider-discovery", "provider-network_blocking", "settings-content-filtering", "provider-health"]) await expect(page.getByTestId(card)).toBeVisible();
    const health = page.getByTestId("provider-health");
    await expect(health.getByRole("radio", { name: "Mock (development)" })).toBeVisible();
    await shot("settings-providers");

    // The mock under a profile without content filtering: the setup can't filter content.
    await health.getByRole("radio", { name: "Mock (development)" }).click();
    await health.getByRole("radio", { name: "network-only" }).click();
    await expect(health.getByText("No content filtering.")).toBeVisible();
    await health.getByRole("button", { name: "Switch provider" }).click();
    expect(await answerConfirm(page)).toContain("Switch provider?");
    await expect(page.getByTestId("provider-discovery").getByText("Mock (development)", { exact: true }).first()).toBeVisible();
    await expect(page.getByTestId("cannot-do-content_filtering")).toContainText("Nothing in your setup can block categories.");
    await shot("settings-providers-network-only");

    // The mock content filter can't be chosen under it.
    const content = page.getByTestId("settings-content-filtering");
    await content.getByRole("radio", { name: "Mock (development)" }).click();
    await content.getByRole("button", { name: "Switch service" }).click();
    await answerConfirm(page);
    await expect(content.getByText("This profile has no content filter.")).toBeVisible();
  } finally {
    await page.request.put("/api/v1/settings/providers/health", { headers: await csrf(page), data: { providerId: "familyfi.unifi", confirmSwitch: true } });
    await page.request.patch("/api/v1/rules/protections", { headers: await csrf(page), data: { picks: protections.picks } });
  }
});
