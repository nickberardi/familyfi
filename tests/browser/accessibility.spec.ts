import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "./fixtures";

/**
 * Every page, in both viewports, against WCAG 2.1 A and AA with axe. AGENTS.md sets the
 * contrast floor at 4.5:1; this is where a rendered page is held to it, with no
 * exceptions. tests/unit/mark-contrast.test.ts checks the colour tokens themselves.
 */
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const password = process.env.FAMILYFI_DEFAULT_PASSWORD;

async function signIn(page: Page) {
  const login = await page.request.post("/api/v1/auth/login", { data: { username: "admin", password, client: "browser" } });
  expect(login.ok()).toBe(true);
}

async function expectAccessible(page: Page, route: string, { navigate = true } = {}) {
  if (navigate) {
    await page.goto(route);
    await page.waitForLoadState("networkidle");
  }
  // Swagger UI on /reference is third-party markup; FamilyFi's own chrome around it is still checked.
  const result = await new AxeBuilder({ page }).withTags(WCAG).exclude(".swagger-ui").analyze();
  const problems: string[] = [];
  for (const violation of result.violations) {
    for (const node of violation.nodes) {
      const contrast = node.any.find((check) => check.id === "color-contrast")?.data as
        | { fgColor?: string; bgColor?: string; contrastRatio?: number }
        | undefined;
      const detail = contrast ? ` ${contrast.fgColor} on ${contrast.bgColor} is ${contrast.contrastRatio}:1` : "";
      problems.push(`${violation.id} (${violation.impact})${detail} at ${node.target.join(" ")}: ${violation.help}`);
    }
  }
  expect(problems, `${route} accessibility`).toEqual([]);
}

test.describe("accessibility", () => {
  test("sign-in page", async ({ page }) => {
    await expectAccessible(page, "/login");
  });

  for (const route of ["/finish-setup", "/family", "/things", "/devices", "/rules", "/rules/new", "/rules/countries", "/categories", "/checkup", "/pair", "/sync", "/settings", "/settings?tab=gateway", "/settings?tab=maintenance", "/diagnostics", "/setup", "/reference"]) {
    test(route, async ({ page }) => {
      await signIn(page);
      await expectAccessible(page, route);
    });
  }

  test("add sheets", async ({ page }) => {
    await signIn(page);
    for (const [route, title] of [["/family", "Add a family member"], ["/things", "New group"]] as const) {
      await page.goto(route);
      await page.waitForLoadState("networkidle");
      await page.getByRole("button", { name: title, exact: true }).click();
      await expect(page.getByRole("dialog", { name: title })).toBeVisible();
      await expectAccessible(page, `${route} add sheet`, { navigate: false });
    }
  });

  test("about sheet", async ({ page }) => {
    await signIn(page);
    await page.goto("/family");
    await page.waitForLoadState("networkidle");
    const opener = page.getByRole("button", { name: "Open navigation" });
    if (await opener.isVisible()) await opener.click();
    await page.getByRole("button", { name: "About FamilyFi" }).last().click();
    await expect(page.getByRole("dialog", { name: "About FamilyFi" })).toBeVisible();
    await expectAccessible(page, "/family about sheet", { navigate: false });
  });

  test("sidebar status popover", { tag: "@desktop" }, async ({ page }) => {
    await signIn(page);
    // Short enough that the rail's notices collapse into their row.
    await page.setViewportSize({ width: 1280, height: 480 });
    await page.goto("/family");
    await page.waitForLoadState("networkidle");
    await page.locator("aside button[aria-haspopup=dialog]").click();
    await expect(page.locator("aside").getByRole("dialog")).toBeVisible();
    await expectAccessible(page, "/family sidebar status popover", { navigate: false });
  });

  test("detail pages", async ({ page }) => {
    await signIn(page);
    const { groups } = (await (await page.request.get("/api/v1/groups")).json()) as { groups: { id: string; kind: string }[] };
    const { categories } = (await (await page.request.get("/api/v1/upstream/categories")).json()) as { categories: { id: string }[] };
    const family = groups.find((group) => group.kind === "family");
    const things = groups.find((group) => group.kind === "things");
    expect(family && things && categories[0], "the mock household has a person, a things group and a category").toBeTruthy();
    await expectAccessible(page, `/family/${family!.id}`);
    await expectAccessible(page, `/things/${things!.id}`);
    await expectAccessible(page, `/categories/${categories[0].id}`);
    const { rules } = (await (await page.request.get("/api/v1/rules")).json()) as { rules: { id: string; windows?: unknown[] }[] };
    const scheduled = rules.find((rule) => (rule.windows?.length ?? 0) > 1);
    expect(scheduled, "the mock household has a rule with two windows").toBeTruthy();
    await expectAccessible(page, `/rules/${scheduled!.id}`);
    const { devices } = (await (await page.request.get("/api/v1/devices")).json()) as { devices: { mac: string }[] };
    expect(devices[0], "the mock household has a device").toBeTruthy();
    await expectAccessible(page, `/devices/${encodeURIComponent(devices[0]!.mac)}`);
  });
});
