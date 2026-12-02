import { expect, test, type Page } from "./fixtures";

const username = process.env.FAMILYFI_RECOVERY_USERNAME ?? "admin";
const password = process.env.FAMILYFI_DEFAULT_PASSWORD;

type Device = { mac: string; hostname: string | null; name?: string; groupId: string | null };
type Group = { id: string; name: string };

async function signIn(page: Page) {
  test.skip(!password, "FAMILYFI_DEFAULT_PASSWORD is required for browser tests");
  const login = await page.request.post("/api/v1/auth/login", { data: { username, password, client: "browser" } });
  expect(login.ok()).toBeTruthy();
  return (await page.context().cookies()).find((cookie) => cookie.name === "familyfi_csrf")?.value ?? "";
}

async function household(page: Page) {
  const { devices } = (await (await page.request.get("/api/v1/devices")).json()) as { devices: Device[] };
  const { groups } = (await (await page.request.get("/api/v1/groups")).json()) as { groups: Group[] };
  return { devices, groups };
}

async function assign(page: Page, csrf: string, mac: string, groupId: string | null) {
  const response = await page.request.put(`/api/v1/devices/${encodeURIComponent(mac)}/assignment`, {
    headers: { "x-csrf-token": csrf, "content-type": "application/json" },
    data: { groupId },
  });
  expect(response.ok()).toBeTruthy();
}

test("Unassigned suggests a group by name and puts several devices in a group at once", { tag: "@desktop" }, async ({ page }) => {
  const csrf = await signIn(page);
  const before = await household(page);
  const abby = before.groups.find((group) => group.name === "Abby")!;
  const betsy = before.groups.find((group) => group.name === "Betsy")!;
  const moved = before.devices.filter((device) => device.hostname === "Abby's iPhone" || device.hostname === "Abby's iPad");
  expect(moved).toHaveLength(2);
  try {
    for (const device of moved) await assign(page, csrf, device.mac, null);
    await page.goto("/devices?filter=loose");

    // The suggestion names the group, and puts only the devices still ticked in it.
    const card = page.getByTestId(`device-suggestion-${abby.id}`);
    await expect(card).toContainText("Looks like Abby’s · 2 devices");
    await card.getByTestId(`device-suggestion-device-${moved[1]!.mac}`).click();
    await card.getByTestId(`device-suggestion-put-${abby.id}`).click();
    await expect.poll(async () => (await household(page)).devices.find((device) => device.mac === moved[0]!.mac)?.groupId).toBe(abby.id);
    expect((await household(page)).devices.find((device) => device.mac === moved[1]!.mac)?.groupId).toBeNull();

    // A group's Assign devices link picks that group for the ticked ones.
    await page.goto(`/devices?assign=${betsy.id}`);
    await page.getByTestId(`device-select-${moved[1]!.mac}`).click();
    const bar = page.getByTestId("device-selection-bar");
    await expect(bar).toContainText("1 selected");
    await expect(bar.getByRole("combobox")).toHaveValue(betsy.id);
    await bar.getByTestId("device-selection-put").click();
    await expect(bar).toHaveCount(0);
    await expect.poll(async () => (await household(page)).devices.find((device) => device.mac === moved[1]!.mac)?.groupId).toBe(betsy.id);
  } finally {
    for (const device of moved) await assign(page, csrf, device.mac, device.groupId);
  }
});

test("a device's page names it in FamilyFi, and an empty name goes back to UniFi's", { tag: "@desktop" }, async ({ page }) => {
  const csrf = await signIn(page);
  const device = (await household(page)).devices.find((item) => item.hostname === "Echo Dot")!;
  try {
    await page.goto(`/devices/${encodeURIComponent(device.mac)}`);
    const card = page.getByTestId("device-name");
    await expect(card).toContainText("UniFi calls it “Echo Dot”.");
    await card.getByRole("textbox").fill("Kitchen speaker");
    await card.getByTestId("device-name-save").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kitchen speaker");
    await expect.poll(async () => (await household(page)).devices.find((item) => item.mac === device.mac)?.name).toBe("Kitchen speaker");

    await card.getByRole("textbox").fill("");
    await card.getByTestId("device-name-save").click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Echo Dot");
  } finally {
    await page.request.patch(`/api/v1/devices/${encodeURIComponent(device.mac)}`, {
      headers: { "x-csrf-token": csrf, "content-type": "application/json" },
      data: { name: null },
    });
  }
});

test("a name that fails to save stays in the field to try again", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const device = (await household(page)).devices.find((item) => item.hostname === "Echo Dot")!;
  await page.goto(`/devices/${encodeURIComponent(device.mac)}`);
  const card = page.getByTestId("device-name");
  await expect(card).toContainText("UniFi calls it “Echo Dot”.");
  await page.route(`**/api/v1/devices/${encodeURIComponent(device.mac)}`, (route) =>
    route.request().method() === "PATCH" ? route.fulfill({ status: 500, json: { error: "internal" } }) : route.fallback(),
  );
  await card.getByRole("textbox").fill("Kitchen speaker");
  await card.getByTestId("device-name-save").click();
  await expect(card.getByTestId("device-name-error")).toBeVisible();
  await expect(card.getByRole("textbox")).toHaveValue("Kitchen speaker");
  await expect(card.getByTestId("device-name-save")).toBeEnabled();
});
