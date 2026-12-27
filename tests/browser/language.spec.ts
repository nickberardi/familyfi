import { SESSION_COOKIE } from "@/lib/constants";
import { ENGLISH } from "@/i18n/english";
import { WEB_AREAS } from "@/i18n/areas";
import { asksCardCopy } from "@/lib/settings-copy";

import { expect, test, type Page } from "./fixtures";

const password = process.env.FAMILYFI_DEFAULT_PASSWORD;

/** The heads-up's text in each language's table, which the page's HTML carries for the browser to draw with. */
const GERMAN_ENTRY = "{{length}} vorher";
const ENGLISH_ENTRY = "{{length}} before";

async function signIn(page: Page) {
  test.skip(!password, "FAMILYFI_DEFAULT_PASSWORD is required for browser tests");
  const login = await page.request.post("/api/v1/auth/login", { data: { username: "admin", password, client: "browser" } });
  expect(login.ok()).toBe(true);
}

/** The page is in `lang`, and the heads-up menu offers `choice`. */
async function expectLanguage(page: Page, lang: string, choice: string) {
  await expect(page.locator("html")).toHaveAttribute("lang", lang);
  const menu = page.getByLabel(asksCardCopy(ENGLISH).ahead, { exact: true });
  await expect(menu.getByRole("option", { name: choice, exact: true })).toBeAttached();
}

/** Every console error and uncaught error; React reports a first draw that differs from the server's as one. */
function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(String(error)));
  return errors;
}

/** An entry's key drawn in place of its text, which is what a missing entry shows. */
const KEY = new RegExp(`\\b(${[...WEB_AREAS, "errors", "phone", "watch", "siri", "me", "tv"].join("|")})\\.[a-z]\\w+`);

for (const locale of ["en-US", "de-DE"])
  test.describe(`a ${locale} browser`, { tag: "@desktop" }, () => {
    test.use({ locale });

    test("draws Family, Rules, Settings and Setup as the server did, with no key in place of text", async ({ page }) => {
      const errors = errorsOf(page);
      await signIn(page);
      for (const [path, heading] of [["/family", "Family"], ["/rules", "Rules"], ["/settings", "Settings"], ["/setup", /./]] as const) {
        await page.goto(path);
        await expect(page.getByRole("heading", { name: heading }).first()).toBeVisible();
        await page.waitForLoadState("networkidle");
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        expect(await page.locator("body").innerText()).not.toMatch(KEY);
        expect([path, errors]).toEqual([path, []]);
      }
    });
  });

test.describe("a German browser", { tag: "@desktop" }, () => {
  test.use({ locale: "de-DE" });

  test("gets the page in German, on first load and after a reload, with no error", async ({ page }) => {
    const errors = errorsOf(page);
    await signIn(page);
    await page.goto("/pair-me");
    await expectLanguage(page, "de-DE", "5 Minuten vorher");
    await page.reload();
    await expectLanguage(page, "de-DE", "5 Minuten vorher");
    expect(errors).toEqual([]);
  });

  test("still loads sign-in, setup and a missing page signed out", async ({ page, baseURL }) => {
    expect((await page.goto("/login"))?.status()).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("lang", "de-DE");
    await expect(page.getByLabel("Username")).toBeVisible();
    // The seed household has a gateway, so setup hands over to sign-in.
    expect((await page.goto("/setup"))?.status()).toBe(200);
    await expect(page).toHaveURL(/\/login$/);
    // With no session cookie every other address goes to sign-in, so a missing page is seen with an expired one.
    await page.context().addCookies([{ name: SESSION_COOKIE, value: "expired", url: baseURL! }]);
    expect((await page.goto("/no-such-page"))?.status()).toBe(404);
    await expect(page.locator("html")).toHaveAttribute("lang", "de-DE");
    await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
  });
});

test.describe("an English browser", { tag: "@desktop" }, () => {
  test.use({ locale: "en-US" });

  test("gets the page in English, and downloads no German or app text", async ({ page }) => {
    const scripts: Promise<string>[] = [];
    page.on("response", (response) => {
      if (response.request().resourceType() === "script") scripts.push(response.text());
    });
    await signIn(page);
    const html = await (await page.goto("/pair-me"))!.text();
    await expectLanguage(page, "en-US", "5 minutes before");
    const code = (await Promise.all(scripts)).join("\n");
    expect(code.length).toBeGreaterThan(0);
    // The page's HTML carries its text, once, and the code carries none.
    expect([html.split(ENGLISH_ENTRY).length - 1, code.includes(ENGLISH_ENTRY)]).toEqual([1, false]);
    expect([html, code].filter((text) => text.includes(GERMAN_ENTRY) || text.includes(ENGLISH.t("phone.menuNewPerson")))).toEqual([]);
  });
});

test.describe("a Dutch browser", { tag: "@desktop" }, () => {
  test.use({ locale: "nl-NL" });

  test("gets English, since FamilyFi has no Dutch", async ({ page }) => {
    await signIn(page);
    await page.goto("/pair-me");
    await expectLanguage(page, "en", "5 minutes before");
  });
});

test("pages asked for at the same moment each keep their own language", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  const pages = await Promise.all(
    Array.from({ length: 20 }, async (_, index) => {
      const german = index % 2 === 0;
      const response = await page.request.get("/pair-me", { headers: { "accept-language": german ? "de-DE,de;q=0.9" : "en-US,en;q=0.9" } });
      return { german, status: response.status(), html: await response.text() };
    }),
  );
  // The menu is drawn once the household loads in the browser, so the HTML is checked for what it
  // does carry: its language and the text the browser will draw with.
  const seen = pages.map(({ german, status, html }) => ({
    german,
    status,
    lang: /<html[^>]* lang="([^"]*)"/.exec(html)?.[1],
    germanText: /Minuten vorher/.test(html) || html.includes(GERMAN_ENTRY),
    englishText: /minutes before/.test(html) || html.includes(ENGLISH_ENTRY),
  }));
  expect(seen).toEqual(
    pages.map(({ german }) => ({ german, status: 200, lang: german ? "de-DE" : "en-US", germanText: german, englishText: !german })),
  );
});
