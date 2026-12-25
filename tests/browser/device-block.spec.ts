import AxeBuilder from "@axe-core/playwright";

import { expect, test, type Locator, type Page } from "./fixtures";

test.use({ actionTimeout: 10_000 });

const password = process.env.FAMILYFI_DEFAULT_PASSWORD;

type Lift = { groupId: string; pause: { active: boolean; until: string | null; kind: "pause" | "allow"; by: { accountId: string; name: string } | null } };
type Group = { id: string; name: string; kind: "family" | "things"; deviceCount: number; suspension: { active: boolean; until: string | null; by: unknown }; ask?: unknown };
type Device = { mac: string; name?: string; hostname: string | null; groupId: string | null; runsFamilyFi?: true; overrides?: { ruleId: string; kind: string; until: string; by: unknown }[] };
type Rule = { id: string; name: string; enabled: boolean; groupIds?: string[]; mode: string; groupPauses?: Lift[] };

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

/** The approved sizes: 1280 wide on a desktop, 390 on a phone. */
test.beforeEach(async ({ page }) => {
  test.skip(!password, "FAMILYFI_DEFAULT_PASSWORD is required for browser tests");
  await page.setViewportSize(phone() ? { width: 390, height: 844 } : { width: 1280, height: 900 });
  const login = await page.request.post("/api/v1/auth/login", { data: { username: "admin", password, client: "browser" } });
  expect(login.ok()).toBe(true);
});

const phone = () => test.info().project.name === "phone";

async function csrf(page: Page): Promise<Record<string, string>> {
  const value = (await page.context().cookies()).find((cookie) => cookie.name === "familyfi_csrf")?.value ?? "";
  return { "x-csrf-token": value, "content-type": "application/json" };
}

async function send(page: Page, path: string, data: object = {}) {
  const response = await page.request.post(`/api/v1/${path}`, { headers: await csrf(page), data });
  expect(response.ok(), `POST ${path} answered ${response.status()}`).toBe(true);
}

async function read(page: Page) {
  const get = async <T,>(path: string) => (await (await page.request.get(`/api/v1/${path}`)).json()) as T;
  const { groups } = await get<{ groups: Group[] }>("groups");
  const { devices } = await get<{ devices: Device[] }>("devices");
  const { rules } = await get<{ rules: Rule[] }>("rules");
  return {
    groups,
    devices,
    rules,
    group: (name: string) => groups.find((item) => item.name === name)!,
    device: (name: string) => devices.find((item) => (item.name ?? item.hostname) === name)!,
  };
}

const row = (page: Page, device: Device) => page.getByTestId(`device-row-${device.mac}`);
/** Opens a page and lets it settle: the marks above the devices load late and move them, which can lose a click. */
async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}
/** The device's button and dropdown, named by the device. */
const control = (scope: Page | Locator, name: string) => scope.getByRole("group", { name, exact: true });
const more = (scope: Page | Locator, name: string) => scope.getByRole("button", { name: `More choices for ${name}`, exact: true });
const toast = (page: Page) => page.getByTestId("toast-message");

async function expectNoSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

async function expectAccessible(page: Page, what: string, within = "body") {
  const { violations } = await new AxeBuilder({ page }).include(within).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(violations.flatMap((item) => item.nodes.map((node) => `${item.id} at ${node.target.join(" ")}: ${item.help}`)), `${what} accessibility`).toEqual([]);
}

for (const { groupName, name, other, body } of [
  { groupName: "Cassie", name: "Cassie's iPad", other: "Cassie's Kindle", body: "Only this device loses all internet. The rest of Cassie’s devices stay as they are. Cellular data is not affected." },
  { groupName: "TV", name: "Bedroom Roku", other: "Bedroom Sonos One", body: "Only this device loses all internet. The rest of TV’s devices stay as they are. The local network still works." },
]) {
  test(`one of ${groupName}'s devices is blocked and unblocked on its own`, async ({ page }) => {
    test.setTimeout(90_000);
    const before = await read(page);
    const group = before.group(groupName);
    const device = before.device(name);
    const neighbour = before.device(other);
    const mac = encodeURIComponent(device.mac);
    const path = `/${group.kind}/${group.id}`;
    // The seed's own rules block at some hours, so they are off here: only this test's blocks show.
    const seeded = before.rules.filter((rule) => rule.enabled && rule.groupIds?.includes(group.id));
    for (const rule of seeded) await send(page, `rules/${rule.id}/enable`, { enabled: false });
    await send(page, `groups/${group.id}/resume`, { of: "block" });
    try {
      await open(page, path);
      const mine = row(page, device);
      const blocked = mine.getByText("Blocked", { exact: true });
      await expect(blocked).toHaveCount(0);

      // Block, from the row by keyboard: its sheet, and focus back on its button, which is another by then.
      await control(mine, name).getByRole("button", { name: "Block", exact: true }).focus();
      await page.keyboard.press("Enter");
      const sheet = page.getByRole("dialog", { name: `Block all internet for ${name}?` });
      await expect(sheet).toContainText(body);
      // Every choice has an end, as its group's own sheet need not.
      await expect(sheet.getByRole("button")).toHaveText([/^For 30 minutes/, /^For an hour/, /^For…/, /^Until…/, "Cancel"]);
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
      await expect(control(mine, name).getByRole("button", { name: "Block", exact: true })).toBeFocused();
      await page.keyboard.press("Enter");
      await sheet.getByRole("button", { name: /^For an hour/ }).click();
      await expect(blocked).toBeVisible();
      await expect(mine).toContainText(/Until \d{1,2}:\d\d [AP]M by /);
      await expect(toast(page)).toHaveText(new RegExp(`^All internet blocked for ${name} until \\d{1,2}:\\d\\d [AP]M\\.$`));
      await expect(control(mine, name).getByRole("button", { name: "Unblock", exact: true })).toBeFocused();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      // Its neighbour and its group are as they were.
      await expect(row(page, neighbour).getByText("Blocked", { exact: true })).toHaveCount(0);
      expect((await read(page)).group(groupName).suspension.active).toBe(false);

      await page.reload();
      await page.waitForLoadState("networkidle");
      await expect(blocked).toBeVisible();
      await expectNoSidewaysScroll(page);

      // Its dropdown, without leaving the page. Cancel hands focus back to the caret.
      await more(mine, name).click();
      await mine.getByRole("button", { name: "More time" }).click();
      const longer = page.getByRole("dialog", { name: `Keep ${name} blocked longer?` });
      await expect(longer).toContainText("This device stays offline for longer. Unblock brings internet back sooner.");
      await longer.getByRole("button", { name: "Cancel" }).click();
      await expect(more(mine, name)).toBeFocused();
      await expect(page).toHaveURL(new RegExp(`${path}$`));

      // The same badge and line on its page and, on a wide screen, in its pop-up.
      const line = (await mine.getByText(/^Until /).textContent())!;
      const note = `Only this device. The rest of ${groupName}’s devices aren’t blocked`;
      await open(page, `/devices/${mac}`);
      const internet = page.getByRole("region", { name: "Internet" });
      for (const text of ["Blocked", line, note]) await expect(internet.getByText(text, { exact: true })).toBeVisible();
      await expectNoSidewaysScroll(page);
      await open(page, path);
      await mine.getByRole("link").click();
      if (phone()) await expect(page).toHaveURL(new RegExp(`/devices/${mac}`));
      else await expect(page.getByRole("dialog", { name })).toBeVisible();
      for (const text of ["Blocked", line, note]) await expect(internet.getByText(text, { exact: true })).toBeVisible();

      // Unblock by keyboard, at once: nothing else blocks it.
      await open(page, path);
      await control(mine, name).getByRole("button", { name: "Unblock", exact: true }).focus();
      await page.keyboard.press("Enter");
      await expect(blocked).toHaveCount(0);
      await expect(control(mine, name).getByRole("button", { name: "Block", exact: true })).toBeFocused();

      // The group card counts it, and its dropdown unblocks it.
      await send(page, `devices/${mac}/block`, { until: new Date(Date.now() + 60 * 60_000).toISOString() });
      await open(page, `/${group.kind}`);
      const card = page.getByRole("article").filter({ has: page.getByTestId(`group-badge-${group.id}`) });
      await expect(card).toContainText(`${group.deviceCount} devices, 1 blocked`);
      await card.getByRole("button", { expanded: false }).first().click();
      await more(card, groupName).click();
      await card.getByRole("button", { name: `Unblock ${name}`, exact: true }).click();
      await expect(card).not.toContainText("1 blocked");
      await expect(card.getByRole("button", { name: "Block", exact: true })).toBeFocused();
      expect((await read(page)).device(name).overrides).toBeUndefined();

      // Blocking the group replaces what the device did on its own.
      await send(page, `devices/${mac}/block`, { until: new Date(Date.now() + 30 * 60_000).toISOString() });
      await open(page, path);
      await expect(mine.getByText(/^Until \d/)).toBeVisible();
      await page.getByTestId(`group-action-block-${group.id}`).click();
      await page.getByRole("dialog", { name: `Block all internet for ${groupName}?` }).getByRole("button", { name: /^Until I unblock/ }).click();
      for (const item of [device, neighbour]) await expect(row(page, item).getByText(/^Until you unblock, by /)).toBeVisible();
      expect((await read(page)).device(name).overrides).toBeUndefined();
      await open(page, `/devices/${mac}`);
      await expect(internet).toContainText(`Blocked with the rest of ${groupName}’s devices`);
    } finally {
      await send(page, `devices/${mac}/resume`, { of: "block" });
      await send(page, `groups/${group.id}/resume`, { of: "block" });
      for (const rule of seeded) await send(page, `rules/${rule.id}/enable`, { enabled: true });
    }
  });
}

/** A Thursday at 2:00 PM in the mock household, as the approved pictures are. */
const at = (clock: string) => new Date(`2026-12-24T${clock}:00-05:00`).toISOString();
const by = { accountId: "nick", name: "Nick" };

/** The household's own answers with `change` made to them, at 2:00 PM: states a browser test cannot reach by itself. */
async function show(page: Page, change: (household: { groups: Group[]; devices: Device[]; rules: Rule[] }) => void) {
  const { groups, devices, rules } = await read(page);
  for (const group of groups) group.suspension = { active: false, until: null, by: null };
  for (const rule of rules) rule.groupPauses = [];
  change({ groups, devices, rules });
  await page.route(/\/api\/v1\/(groups|devices|rules)$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const list = new URL(route.request().url()).pathname.split("/").pop()!;
    await route.fulfill({ json: { [list]: { groups, devices, rules }[list] } });
  });
  await page.route(/\/api\/v1\/settings\/household$/, async (route) => {
    const response = await route.fetch();
    const answer = (await response.json()) as { household: object };
    await route.fulfill({ response, json: { ...answer, household: { ...answer.household, timezone: "America/New_York" } } });
  });
  await page.clock.setFixedTime(new Date(at("14:00")));
  const find = { group: (name: string) => groups.find((item) => item.name === name)!, device: (name: string) => devices.find((item) => (item.name ?? item.hostname) === name)! };
  return find;
}

test("a device that is not blocked shows no badge or line on its row, and its next window on its page", async ({ page }) => {
  const { group, device } = await show(page, () => undefined);
  const iphone = device("Abby's iPhone");
  await open(page, `/family/${group("Abby").id}`);
  await expect(row(page, iphone)).toBeVisible();
  const address = iphone.mac.toUpperCase();
  const text = phone() ? `^Abby's iPhone\\s+Phone · ${address}\\s+Block$` : `^Abby's iPhone\\s+Phone\\s+[\\d.]+\\s+${address}\\s+Block$`;
  await expect(row(page, iphone)).toHaveText(new RegExp(text), { useInnerText: true });
  await expect(row(page, iphone)).not.toContainText("School nights");
  await open(page, `/devices/${encodeURIComponent(iphone.mac)}`);
  await expect(page.getByRole("region", { name: "Internet" })).toHaveText("School nights at 10:30 PMNot blocked. Follows Abby’s rulesBlock");
});

test("an open dropdown is over the rows below it, and a choice there leaves the page as it is", async ({ page }) => {
  const { group, device } = await show(page, () => undefined);
  const kindle = device("Cassie's Kindle");
  const ipad = device("Cassie's iPad");
  const path = `/family/${group("Cassie").id}`;
  await open(page, path);
  const rows = page.locator('[data-testid^="device-row-"]');
  const first = (await rows.first().getAttribute("data-testid"))!.endsWith(kindle.mac) ? kindle : ipad;
  const second = first === kindle ? ipad : kindle;
  const name = (first.name ?? first.hostname)!;
  await more(row(page, first), name).click();
  const item = row(page, first).getByRole("button", { name: "Unblock Kid apps", exact: true });
  await expectAccessible(page, "the devices with a dropdown open", '[data-testid^="device-row-"]');
  await item.scrollIntoViewIfNeeded();
  const spot = (await item.boundingBox())!;
  const below = (await row(page, second).boundingBox())!;
  // The choice hangs over the next row, and is what a click there reaches.
  const x = spot.x + spot.width / 2;
  const y = Math.max(spot.y + spot.height / 2, below.y + 2);
  expect(y).toBeLessThan(spot.y + spot.height);
  await page.mouse.click(x, y);
  const sheet = page.getByRole("dialog", { name: `Unblock Kid apps for ${name}?` });
  await expect(sheet).toContainText("Kid apps stops blocking this device only. The rest of Cassie’s devices stay as they are.");
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await expectAccessible(page, "a device's sheet", "[role=dialog]");
  await page.keyboard.press("Escape");
  await expect(more(row(page, first), name)).toBeFocused();
  // Escape closes the dropdown too, and hands focus back to its caret.
  await page.keyboard.press("Enter");
  await expect(item).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(item).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(item).toHaveCount(0);
  await expect(more(row(page, first), name)).toBeFocused();
});

// Below 1152 a row stacks as on a phone; from there its columns leave the name, badge and line room side by side.
for (const width of [768, 820, 1023, 1024, 1151, 1152]) {
  test(`at ${width} wide every device's name, badge, line and button fit its row`, { tag: "@desktop" }, async ({ page }) => {
    await page.setViewportSize({ width, height: 1024 });
    const { group, device } = await show(page, ({ groups, devices }) => {
      for (const [groupName, name] of [["Cassie", "Cassie's iPad"], ["TV", "Living Room Apple TV"]]) {
        groups.find((item) => item.name === groupName)!.suspension = { active: true, until: at("15:00"), by };
        devices.find((item) => (item.name ?? item.hostname) === name)!.overrides = [{ ruleId: "internet", kind: "allow", until: at("15:00"), by }];
      }
    });
    for (const [groupName, unblocked, names] of [
      ["Cassie", "Cassie's iPad", ["Cassie's iPad", "Cassie's Kindle"]],
      ["TV", "Living Room Apple TV", ["Living Room Apple TV", "Bedroom Roku", "Living Room Sonos Arc", "Kitchen Sonos Era 100", "Bedroom Sonos One"]],
    ] as const) {
      const owner = group(groupName);
      await open(page, `/${owner.kind}/${owner.id}`);
      const card = page.locator("section", { has: page.locator('[data-testid^="device-row-"]') });
      for (const name of names) {
        const mine = row(page, device(name));
        const edge = (await mine.boundingBox())!;
        const parts = {
          name: mine.getByText(name, { exact: true }),
          badge: mine.getByText(name === unblocked ? "Unblocked" : "Blocked", { exact: true }),
          line: mine.getByText(name === unblocked ? "Unblocked until 3:00 PM by Nick" : "Until 3:00 PM by Nick", { exact: true }),
          button: control(mine, name),
        };
        for (const [part, locator] of Object.entries(parts)) {
          await expect(locator, `${name}: its ${part}`).toBeVisible();
          const cut = await locator.evaluate((node) => node.scrollWidth - node.clientWidth);
          expect(cut, `${name}: its ${part} is not cut off`).toBeLessThanOrEqual(0);
          const box = (await locator.boundingBox())!;
          expect(box.x >= edge.x && box.x + box.width <= edge.x + edge.width, `${name}: its ${part} is inside its row`).toBe(true);
        }
        // As drawn: the badge beside the name, the line on one line, and the button under them or in its column, never half of each.
        const [title, badge, line, button] = await Promise.all(Object.values(parts).map(async (locator) => (await locator.boundingBox())!));
        expect(badge!.x, `${name}: its badge is beside its name`).toBeGreaterThan(title!.x + title!.width);
        expect(line!.height, `${name}: its line does not wrap`).toBeLessThan(30);
        if (width < 1152) {
          expect(button!.y, `${name}: its button is under its line`).toBeGreaterThan(line!.y + line!.height);
          expect(Math.abs(button!.x - title!.x), `${name}: its button lines up with its name`).toBeLessThanOrEqual(1);
        } else {
          expect(button!.x, `${name}: its button is in its own column`).toBeGreaterThan(line!.x + line!.width + 300);
        }
        expect(await mine.evaluate((node) => node.scrollWidth - node.clientWidth), `${name}: nothing runs past its row`).toBeLessThanOrEqual(0);
      }
      expect(await card.evaluate((node) => node.scrollWidth - node.clientWidth), `nothing runs past ${groupName}'s card`).toBeLessThanOrEqual(0);
      expect(await page.locator(".ff-main").evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
      await expectNoSidewaysScroll(page);

      await more(row(page, device(unblocked)), unblocked).click();
      const choice = row(page, device(unblocked)).getByRole("button", { name: "More time" });
      const [menu, edge] = [(await choice.boundingBox())!, (await card.boundingBox())!];
      expect(menu.x >= edge.x && menu.x + menu.width <= edge.x + edge.width, "the dropdown is inside the card's sides").toBe(true);
      await choice.click();
      await expect(page.getByRole("dialog", { name: `Keep ${unblocked} unblocked longer?` })).toBeVisible();
    }
  });
}

test("no button for a device with no group, or for the computer FamilyFi runs on", async ({ page }) => {
  const { group, device } = await show(page, ({ devices }) => {
    devices.find((item) => item.hostname === "Synology NAS")!.runsFamilyFi = true;
  });
  await open(page, `/things/${group("Servers").id}`);
  await expect(control(row(page, device("Raspberry Pi")), "Raspberry Pi")).toBeVisible();
  await expect(row(page, device("Synology NAS"))).toBeVisible();
  await expect(row(page, device("Synology NAS")).getByRole("button")).toHaveCount(0);
  for (const name of ["Echo Dot", "Synology NAS"]) {
    await open(page, `/devices/${encodeURIComponent(device(name).mac)}`);
    await expect(page.getByRole("region", { name: "Connection" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Internet" })).toHaveCount(0);
  }
});

test("a device's button waits while a write for its group is under way, and putting a rule back can be undone", async ({ page }) => {
  const { group, device } = await show(page, ({ devices, rules }) => {
    const rule = rules.find((item) => item.name === "Kid apps")!;
    devices.find((item) => item.hostname === "Cassie's iPad")!.overrides = [{ ruleId: rule.id, kind: "pause", until: at("15:30"), by }];
  });
  const ipad = device("Cassie's iPad");
  const sent: { path: string; body: unknown }[] = [];
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(/\/api\/v1\/devices\/[^/]+\/(resume|unblock)$/, async (route) => {
    sent.push({ path: decodeURIComponent(new URL(route.request().url()).pathname), body: route.request().postDataJSON() });
    if (sent.length === 1) await held;
    if (sent.length === 1) delete ipad.overrides;
    await route.fulfill({ json: { device: ipad } });
  });
  await open(page, `/family/${group("Cassie").id}`);
  const mine = row(page, ipad);
  await more(mine, "Cassie's iPad").click();
  await mine.getByRole("button", { name: "Block Kid apps again" }).click();
  for (const item of [ipad, device("Cassie's Kindle")]) await expect(row(page, item).getByRole("button", { name: "Block", exact: true })).toBeDisabled();
  answer();
  await expect(mine.getByRole("button", { name: "Block", exact: true })).toBeEnabled();
  await expect(more(mine, "Cassie's iPad")).toBeVisible();
  // Focus is never left on nothing, which would send the keyboard back to the top of the page.
  await expect(control(mine, "Cassie's iPad").locator(":focus")).toHaveCount(1);
  await expect(toast(page)).toHaveText("Kid apps blocked again for Cassie's iPad.");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => sent.length).toBe(2);
  const kidApps = expect.any(String);
  expect(sent[0]).toMatchObject({ path: expect.stringMatching(/\/resume$/), body: { ruleId: kidApps } });
  expect(sent[1]).toMatchObject({ path: expect.stringMatching(/\/unblock$/), body: { ruleId: (sent[0]!.body as { ruleId: string }).ruleId, until: at("15:30") } });
});

test("Unblock from a group's block names the end it showed", { tag: "@desktop" }, async ({ page }) => {
  const { group, device } = await show(page, ({ groups }) => {
    groups.find((item) => item.name === "Cassie")!.suspension = { active: true, until: at("15:00"), by };
  });
  const bodies: unknown[] = [];
  await page.route(/\/api\/v1\/devices\/[^/]+\/unblock$/, async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ json: { device: device("Cassie's iPad") } });
  });
  await open(page, `/family/${group("Cassie").id}`);
  await control(row(page, device("Cassie's iPad")), "Cassie's iPad").getByRole("button", { name: "Unblock", exact: true }).click();
  await page.getByRole("dialog", { name: "Unblock Cassie's iPad?" }).getByRole("button", { name: /^Until 3:00 PM/ }).click();
  await expect(toast(page)).toHaveText("Cassie's iPad unblocked until 3:00 PM.");
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  expect(bodies).toEqual([{}]);
});

test("Unblock from a group's block with no end asks for how long, and sends it", { tag: "@desktop" }, async ({ page }) => {
  const { group, device } = await show(page, ({ groups }) => {
    groups.find((item) => item.name === "Cassie")!.suspension = { active: true, until: null, by };
  });
  const bodies: unknown[] = [];
  await page.route(/\/api\/v1\/devices\/[^/]+\/unblock$/, async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ json: { device: device("Cassie's iPad") } });
  });
  await open(page, `/family/${group("Cassie").id}`);
  await control(row(page, device("Cassie's iPad")), "Cassie's iPad").getByRole("button", { name: "Unblock", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Unblock Cassie's iPad?" });
  await expect(sheet.getByRole("button")).toHaveText([/^For 30 minutes.*blocks again at 2:30 PM$/, /^For an hour.*blocks again at 3:00 PM$/, /^For…/, /^Until…/, "Cancel"]);
  await sheet.getByRole("button", { name: /^For an hour/ }).click();
  await expect(toast(page)).toHaveText("Cassie's iPad unblocked until 3:00 PM.");
  expect(bodies).toEqual([{ until: at("15:00") }]);
});

test("Escape in the pop-up closes the device's dropdown first, then its sheet, then the pop-up", { tag: "@desktop" }, async ({ page }) => {
  const { group, device } = await show(page, () => undefined);
  await open(page, `/family/${group("Abby").id}`);
  const opener = row(page, device("Abby's iPhone")).getByRole("link");
  await opener.click();
  const popup = page.getByRole("dialog", { name: "Abby's iPhone" });
  await more(popup, "Abby's iPhone").click();
  const item = popup.getByRole("button", { name: "Unblock No TikTok" });
  await expect(item).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(item).toHaveCount(0);
  await expect(popup).toBeVisible();
  await expect(more(popup, "Abby's iPhone")).toBeFocused();
  await page.keyboard.press("Enter");
  await item.click();
  const sheet = page.getByRole("dialog", { name: "Unblock No TikTok for Abby's iPhone?" });
  await expect(sheet).toBeVisible();
  await expectAccessible(page, "a device's sheet over its pop-up", "[role=dialog]");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(popup).toBeVisible();
  await expect(more(popup, "Abby's iPhone")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("a write that fails says so in the pop-up until the next one, and on the device's page only in the toast", { tag: "@desktop" }, async ({ page }) => {
  const message = "FamilyFi couldn't save this.";
  const { group, device } = await show(page, ({ devices }) => {
    devices.find((item) => item.hostname === "Abby's iPhone")!.overrides = [{ ruleId: "internet", kind: "block", until: at("15:30"), by }];
  });
  const iphone = device("Abby's iPhone");
  let fails = true;
  await page.route(/\/api\/v1\/devices\/[^/]+\/(unblock|extend)$/, async (route) => {
    if (fails) return route.fulfill({ status: 500, json: { error: { code: "internal", message } } });
    await route.fulfill({ json: { device: iphone } });
  });
  await open(page, `/family/${group("Abby").id}`);
  await row(page, iphone).getByRole("link").click();
  const popup = page.getByRole("dialog", { name: "Abby's iPhone", exact: true });
  const alert = popup.getByRole("region", { name: "Internet" }).getByRole("alert");
  const unblock = control(popup, "Abby's iPhone").getByRole("button", { name: "Unblock", exact: true });
  const longer = async () => {
    await more(popup, "Abby's iPhone").click();
    await popup.getByRole("button", { name: "More time" }).click();
    await page.getByRole("dialog", { name: "Keep Abby's iPhone blocked longer?" }).getByRole("button", { name: /30 minutes/ }).click();
  };

  // At once, from its button.
  await unblock.click();
  await expect(alert).toHaveText(message);
  await expect(toast(page)).toHaveText(message);
  await expectAccessible(page, "a failed write in the pop-up", "[role=dialog]");
  // The next one clears it, whether it is sent from the button or from a sheet.
  fails = false;
  await longer();
  await expect(alert).toHaveCount(0);
  fails = true;
  await longer();
  await expect(alert).toHaveText(message);
  fails = false;
  await unblock.click();
  await expect(alert).toHaveCount(0);

  fails = true;
  await open(page, `/devices/${encodeURIComponent(iphone.mac)}`);
  await control(page, "Abby's iPhone").getByRole("button", { name: "Unblock", exact: true }).click();
  await expect(toast(page)).toHaveText(message);
  await expect(page.getByRole("region", { name: "Internet" }).getByRole("alert")).toHaveCount(0);
});

test("Escape still closes the pop-up after a refresh leaves nothing to choose in its open dropdown", { tag: "@desktop" }, async ({ page }) => {
  const { group, device } = await show(page, ({ devices, rules, groups }) => {
    const games = groups.find((item) => item.name === "Games")!;
    rules.find((item) => item.name === "Gaming hours")!.groupPauses = [{ groupId: games.id, pause: { active: true, until: at("15:00"), kind: "allow", by } }];
    devices.find((item) => item.hostname === "Nintendo Switch")!.overrides = [{ ruleId: "internet", kind: "block", until: at("15:30"), by }];
  });
  const nsw = device("Nintendo Switch");
  await open(page, `/things/${group("Games").id}`);
  await row(page, nsw).getByRole("link").click();
  const popup = page.getByRole("dialog", { name: "Nintendo Switch" });
  await more(popup, "Nintendo Switch").click();
  await expect(popup.getByRole("button", { name: "More time" })).toBeVisible();
  // Another adult unblocks it: a group unblocked by hand leaves Block alone on the device.
  delete nsw.overrides;
  await page.clock.setFixedTime(new Date(at("14:20")));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(more(popup, "Nintendo Switch")).toHaveCount(0);
  await expect(control(popup, "Nintendo Switch").getByRole("button", { name: "Block", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
});

test("a child's ask about their own blocked device names it, and a yes unblocks only it", async ({ page }) => {
  const { group, device } = await show(page, ({ groups, devices }) => {
    const ipad = devices.find((item) => item.hostname === "Abby's iPad")!;
    ipad.overrides = [{ ruleId: "internet", kind: "block", until: at("15:30"), by }];
    groups.find((item) => item.name === "Abby")!.ask = { id: "ask-device", about: "pause", state: "waiting", at: at("13:55"), expiresAt: at("14:55"), deviceMac: ipad.mac };
  });
  const ipad = device("Abby's iPad");
  const abby = group("Abby");
  const sent: unknown[] = [];
  await page.route(/\/api\/v1\/(devices|groups)\/[^/]+\/.+/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push([decodeURIComponent(new URL(route.request().url()).pathname), route.request().postDataJSON()]);
    delete ipad.overrides;
    delete abby.ask;
    await route.fulfill({ json: { group: abby, device: ipad } });
  });
  await open(page, "/family");
  await expect(page.getByTestId(`group-ask-line-${abby.id}`)).toHaveText("Asked to unblock Abby's iPad · 1:55 PM");
  await open(page, `/family/${abby.id}`);
  await expect(page.getByTestId(`group-ask-line-${abby.id}`)).toHaveText("Asked to unblock Abby's iPad · 1:55 PM");
  // The group's own page leaves the device's Unblock to its row.
  await expect(more(page, "Abby")).toHaveCount(0);
  await page.getByTestId(`group-ask-${abby.id}`).click();
  const sheet = page.getByRole("dialog", { name: "Abby asked to unblock Abby's iPad" });
  await expect(sheet.getByRole("button")).toHaveText([/^Unblockends its block now$/, /^Not now/, "Cancel"]);
  await sheet.getByRole("button", { name: /^Unblock/ }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId(`group-ask-${abby.id}`)).toHaveCount(0);
  await expect(row(page, ipad).getByText("Blocked", { exact: true })).toHaveCount(0);
  expect(sent).toEqual([[`/api/v1/groups/${abby.id}/asks/ask-device/answer`, { answer: "yes" }]]);
});
