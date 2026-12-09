import { pickCategoryId } from "@/lib/filter-rules";
import { expect, test, type Page } from "./fixtures";
import { seedGroupUpstreamChecks } from "@/server/dev-seed";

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
 * Removes every category rule this group has for a DPI slot, so a spec starts from a
 * known state. Nothing stops two rules targeting the same slot, and a leftover enabled
 * one would mask the DNS verdict the spec is here to check.
 */
async function clearSlotRules(page: Page, groupId: string, categoryId: number) {
  const body = (await (await page.request.get("/api/v1/rules")).json()) as {
    rules: { id: string; groupIds?: string[]; kind: string; targetIds?: number[]; picks?: string[] }[];
  };
  const csrf = (await page.context().cookies()).find((c) => c.name === "familyfi_csrf")?.value ?? "";
  for (const rule of body.rules) {
    // A v1 category rule, or a filter rule (v2) the card's sheet made, picking the category.
    const picks = (rule.picks ?? []).map(pickCategoryId);
    if (rule.groupIds?.includes(groupId) && ((rule.kind === "category" && rule.targetIds?.includes(categoryId)) || (rule.kind === "filter" && picks.includes(categoryId)))) {
      await page.request.delete(`/api/v1/rules/${rule.id}`, { headers: { "X-CSRF-Token": csrf } });
    }
  }
}

/**
 * The household's resolver blocks Adult and some of Dating, and neither is a curated
 * mark slot a card can put a FamilyFi rule beside. So the kid gets verdicts of its own for two
 * that do: Social blocked and Gaming partial. VPN stays the household's measured open,
 * and Video its one unmeasured category.
 */
const KID_VERDICTS = [
  { slug: "social", verdict: "blocked" },
  { slug: "gaming", verdict: "partial", blockedCount: 7 },
] as const;
let seededKid: string | null = null;

test.afterAll(async () => {
  if (seededKid) await seedGroupUpstreamChecks(seededKid, null);
});

async function childGroup(page: Page) {
  const body = (await (await page.request.get("/api/v1/groups")).json()) as {
    groups: { id: string; name: string; kind: string; familyRole: string | null }[];
  };
  const kid = body.groups.find((group) => group.kind === "family" && group.familyRole !== "adult");
  expect(kid, "seed must include a child or teen").toBeTruthy();
  await seedGroupUpstreamChecks(kid!.id, KID_VERDICTS);
  seededKid = kid!.id;
  return kid!;
}

/**
 * The precedence rule, end to end: a mark shows a FamilyFi policy when one is blocking,
 * and otherwise reports what the group's resolver is doing. The kid has a blocked verdict
 * for Social and a partial one for Gaming, and Video is left unmeasured.
 */
test("a mark reports DNS when no FamilyFi rule is blocking", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const kid = await childGroup(page);
  // Clear every slot this test asserts on, not just Social: a Video policy left by
  // another run would flip that mark to ours and the failure would look like a bug.
  await clearSlotRules(page, kid.id, 24);
  await clearSlotRules(page, kid.id, 8);
  await clearSlotRules(page, kid.id, 4);
  await page.goto(`/family/${kid.id}`);

  const marks = page.getByTestId(`filter-marks-${kid.id}`);
  await expect(marks).toBeVisible();

  await expect(marks.getByRole("button", { name: /Social blocked by DNS/i })).toBeVisible();
  await expect(marks.getByRole("button", { name: /Gaming partial, some sites blocked by DNS/i })).toBeVisible();
  // Unmeasured and unruled stays honest.
  await expect(marks.getByRole("button", { name: /Video not blocked/i })).toBeVisible();
});

test("the sheet explains an upstream block without claiming FamilyFi did it", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const kid = await childGroup(page);
  await clearSlotRules(page, kid.id, 24);
  await page.goto(`/family/${kid.id}`);

  const marks = page.getByTestId(`filter-marks-${kid.id}`);
  await marks.getByRole("button", { name: /Social blocked by DNS/i }).click();

  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: /^Block Social for .+\?$/ })).toBeVisible();
  // It must say FamilyFi is not the one blocking, since it cannot schedule or pause it.
  await expect(sheet.getByText(/FamilyFi is not doing it/i)).toBeVisible();
  await sheet.getByRole("button", { name: /Cancel|Close/i }).first().click();
});

test("a FamilyFi rule outranks the DNS verdict on the same mark", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const kid = await childGroup(page);
  await clearSlotRules(page, kid.id, 24);
  await page.goto(`/family/${kid.id}`);

  const marks = page.getByTestId(`filter-marks-${kid.id}`);
  await expect(marks.getByRole("button", { name: /Social blocked by DNS/i })).toBeVisible();

  // Creating our own policy for a category DNS already blocks must flip the mark to
  // ours — an enabled rule is the state shown, whatever the resolver reports.
  await marks.getByRole("button", { name: /Social blocked by DNS/i }).click();
  const sheet = page.getByRole("dialog");
  const created = page.waitForResponse(
    (response) =>
      ["POST", "PATCH"].includes(response.request().method()) && response.url().includes("/api/v1/rules"),
  );
  await sheet.getByRole("button", { name: /^(All day, every day|Turn on)$/ }).first().click();
  expect((await created).ok()).toBeTruthy();

  await expect(marks.getByRole("button", { name: /Social blocked by FamilyFi/i })).toBeVisible();

  // Take our policy away entirely and the mark falls back to the resolver, rather than
  // to "nothing is blocking this".
  await clearSlotRules(page, kid.id, 24);
  await page.reload();
  await expect(marks.getByRole("button", { name: /Social blocked by DNS/i })).toBeVisible();
});

/**
 * "We looked and nothing is blocking it" and "we never looked" both mean no block, and
 * before this they were one grey mark reading "Off". Now one is green and the other
 * stays neutral, because green is an assurance and we can only give it for a category
 * we actually measured. The mock seeds VPN open and leaves Video unmeasured.
 */
test("a measured all-clear is not the same mark as an unmeasured category", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const kid = await childGroup(page);
  await clearSlotRules(page, kid.id, 11);
  await clearSlotRules(page, kid.id, 4);
  await page.goto(`/family/${kid.id}`);

  const marks = page.getByTestId(`filter-marks-${kid.id}`);
  const open = marks.getByRole("button", { name: /^VPN open, not blocked$/ });
  const unknown = marks.getByRole("button", { name: /^Video not blocked by FamilyFi$/ });
  await expect(open).toBeVisible();
  await expect(unknown).toBeVisible();

  const circleFill = (button: typeof open) =>
    // The mark's circle: its first element, a react-native-web View (`src/ui/CategoryMarks.tsx`).
    button.locator("div").first().evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(await circleFill(open)).not.toBe(await circleFill(unknown));
});

/**
 * The word names the state, and the colour says who is doing it: a FamilyFi rule
 * blocking now and the resolver blocking both read "Blocked". The old vocabulary's
 * On, DNS and Part are gone.
 */
test("a mark's word names its state, and says nothing when nothing was measured", { tag: "@desktop" }, async ({
  page,
}) => {
  await signIn(page);
  const kid = await childGroup(page);
  await clearSlotRules(page, kid.id, 24);
  await clearSlotRules(page, kid.id, 8);
  await clearSlotRules(page, kid.id, 11);
  await clearSlotRules(page, kid.id, 4);
  await page.goto(`/family/${kid.id}`);

  const marks = page.getByTestId(`filter-marks-${kid.id}`);
  await expect(marks.getByRole("button", { name: /Social blocked by DNS/i })).toContainText(
    "Blocked",
  );
  await expect(marks.getByRole("button", { name: /Gaming partial, some sites blocked by DNS/i })).toContainText(
    "Partial",
  );
  await expect(marks.getByRole("button", { name: /^VPN open, not blocked$/ })).toContainText("Open");
  // Unmeasured is the one wordless state: we did not look, and no word says that.
  await expect(marks.getByRole("button", { name: /^Video not blocked by FamilyFi$/ })).toHaveText(
    /^Video\s*$/,
  );
  await expect(marks.getByText(/^(On|DNS|Part)$/)).toHaveCount(0);
});
