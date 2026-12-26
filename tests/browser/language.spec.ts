import { SESSION_COOKIE } from "@/lib/constants";
import { ENGLISH } from "@/i18n/english";
import { WEB_AREAS } from "@/i18n/areas";
import { tableFor, wordsFor } from "@/i18n/tables";
import { NAV } from "@/lib/nav";
import { asksCardCopy } from "@/lib/settings-copy";

import { expect, test, type Locator, type Page } from "./fixtures";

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
  const menu = page.getByLabel(asksCardCopy(wordsFor(lang)).ahead, { exact: true });
  await expect(menu.getByRole("option", { name: choice, exact: true })).toBeAttached();
}

/** Every page: the navigation's, a group, a rule, a device, each Settings tab, Setup and sign-in, which is last since it signs out. */
async function everyPage(page: Page): Promise<string[]> {
  const read = async (path: string) => (await page.request.get(`/api/v1/${path}`)).json();
  const [{ groups }, { rules }, { devices }] = await Promise.all([read("groups"), read("rules"), read("devices")]);
  const of = (kind: string) => groups.find((group: { kind: string }) => group.kind === kind).id;
  const own = rules.find((rule: { builtIn?: unknown; kind: string }) => !rule.builtIn && rule.kind === "internet");
  return [
    ...NAV.flatMap((group) => group.items.map((item) => item.href)),
    `/family/${of("family")}`, `/things/${of("things")}`, `/rules/${own.id}`, "/rules/new", `/devices/${encodeURIComponent(devices[0].mac)}`,
    "/settings?tab=gateway", "/settings?tab=maintenance", "/finish-setup", "/setup", "/login",
  ];
}

async function open(page: Page, path: string) {
  if (path === "/login") await page.context().clearCookies();
  await page.goto(path);
  await expect(page.locator("h1, h2, form").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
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

// English as a reader sees it, so that wrong words fail here; German's own words may still change.
const german = wordsFor("de-DE").t;
const HEADINGS = {
  "en-US": { family: "Family", rules: "Rules", settings: "Settings" },
  "de-DE": { family: german("groups.pageFamily"), rules: german("rules.listTitle"), settings: german("settings.title") },
};

for (const locale of ["en-US", "de-DE"] as const)
  test.describe(`a ${locale} browser`, { tag: "@desktop" }, () => {
    test.use({ locale });

    test("draws Family, Rules, Settings and Setup as the server did, with no key in place of text", async ({ page }) => {
      const errors = errorsOf(page);
      await signIn(page);
      const { family, rules, settings } = HEADINGS[locale];
      for (const [path, heading] of [["/family", family], ["/rules", rules], ["/settings", settings], ["/setup", /./]] as const) {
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
    await expect(page.getByLabel(wordsFor("de-DE").t("shell.signInUsername"))).toBeVisible();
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

/** The English entries that say something else in German, as patterns: a value stands for any text on one line, which a stored technical error is not. */
function englishOnly(): RegExp[] {
  const [english, german] = [tableFor("en", WEB_AREAS), tableFor("de", WEB_AREAS)];
  // "Offline" is English for a window's start and German for a device's state.
  const alsoGerman = new Set(Object.values(german).flatMap((entries) => Object.values(entries)));
  return Object.entries(english).flatMap(([area, entries]) =>
    Object.entries(entries).flatMap(([key, text]) => {
      const words = text.replace(/\{\{\w+\}\}/g, "");
      if (text === german[area]?.[key] || alsoGerman.has(text) || !/[a-z]{3}/i.test(words)) return [];
      return [new RegExp(`^${text.split(/\{\{\w+\}\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".+")}$`)];
    }),
  );
}

/** What a page shows and tells a screen reader, piece by piece. */
function piecesOf(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const pieces: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) if (!walker.currentNode.parentElement!.closest("script, style, .ff-swagger")) pieces.push(walker.currentNode.textContent!);
    for (const element of document.querySelectorAll("body *"))
      for (const name of ["aria-label", "title", "placeholder", "alt"]) pieces.push(element.getAttribute(name) ?? "");
    return [...new Set(pieces.map((piece) => piece.trim()).filter(Boolean))];
  });
}

/** Every name in an answer: the made-up household's own, which stay as they were typed. */
function namesIn(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, each]) => (typeof each === "string" ? (/name$/i.test(key) ? [each] : []) : namesIn(each)));
}

test.describe("a German page", () => {
  test.use({ locale: "de-DE" });

  test("shows no English of FamilyFi's own, on any page", { tag: "@desktop" }, async ({ page }) => {
    test.slow();
    await signIn(page);
    const household = await Promise.all(["groups", "rules", "devices", "accounts"].map(async (path) => (await page.request.get(`/api/v1/${path}`)).json()));
    // With them, the wordmark, whose "Fi" is an element of its own, and the name a rule with none yet has on the gateway.
    const names = ["Family", "Untitled rule", "FamilyFi Untitled rule", ...namesIn(household)].filter(Boolean).sort((a, b) => b.length - a.length);
    const english = englishOnly();
    const unnamed = (piece: string) => names.reduce((text, name) => (text === name ? "" : text.replaceAll(name, "…")), piece);
    const found: Record<string, string[]> = {};
    for (const path of await everyPage(page)) {
      await open(page, path);
      const left = (await piecesOf(page)).filter((piece) => english.some((pattern) => pattern.test(unnamed(piece))));
      if (left.length) found[path] = left;
    }
    expect(found).toEqual({});
  });

  test("keeps the words in the rail clear of its edges, and the signed-in name whole", { tag: "@desktop" }, async ({ page }) => {
    await signIn(page);
    await open(page, "/family");
    const rail = page.locator("aside.ff-sidebar");
    const { left, right } = await rail.evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect);
    const { t } = wordsFor("de-DE");
    for (const [first, last] of [[/^v\d/, t("shell.reportIssue")], [t("shell.tagline"), t("shell.tagline")]] as const) {
      const [start, end] = [await rail.getByText(first).boundingBox(), await rail.getByText(last).boundingBox()];
      expect(Math.min(start!.x - left, right - end!.x - end!.width)).toBeGreaterThanOrEqual(8);
      expect(start!.y).toBe(end!.y);
    }
    const name = rail.getByTestId("account-card").getByText("Recovery admin");
    expect(await name.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  });

  test("installs FamilyFi with a German description", { tag: "@desktop" }, async ({ page }) => {
    await page.goto("/login");
    const address = await page.locator('link[rel="manifest"]').getAttribute("href");
    const described = async (language: string) => (await (await page.request.get(address!, { headers: { "accept-language": language } })).json()).description;
    expect(await described("de-DE")).toBe(wordsFor("de").t("shell.description"));
    expect(await described("en-US")).toBe("Family internet controls for a UniFi gateway");
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("is no wider than the screen, with no button cut off and no word, time range or count broken", { tag: "@phone" }, async ({ page }) => {
      test.slow();
      await signIn(page);
      const found: Record<string, string[]> = {};
      for (const path of await everyPage(page)) {
        await open(page, path);
        const faults = await page.evaluate(() => {
          const faults: string[] = [];
          const main = document.querySelector(".ff-main") ?? document.documentElement;
          if (main.scrollWidth > main.clientWidth || document.documentElement.scrollWidth > innerWidth) faults.push(`${main.scrollWidth} wide`);
          for (const button of document.querySelectorAll<HTMLElement>("button, a, [role=button], [role=radio], [role=tab]")) {
            const box = button.getBoundingClientRect();
            if (!box.width || button.closest(".ff-swagger")) continue;
            if (box.left < 0 || box.right > innerWidth || button.scrollWidth > button.clientWidth + 1) faults.push(`cut: ${button.innerText}`);
          }
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            const node = walker.currentNode as Text;
            if (node.parentElement!.closest("script, style, .ff-swagger, select")) continue;
            for (const match of node.data.matchAll(/\d+ Geräte?|\p{L}{2,}|[\d:]+–[\d:]+/gu)) {
              const range = document.createRange();
              range.setStart(node, match.index);
              range.setEnd(node, match.index + match[0].length);
              if (new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size > 1) faults.push(`broken: ${match[0]}`);
            }
          }
          return faults;
        });
        if (faults.length) found[path] = faults;
      }
      expect(found).toEqual({});
    });
  });
});

for (const [locale, evening, hours] of [
  ["en-US", "8 PM–7 AM", ["12 AM", "6 AM", "Noon", "6 PM", "12 AM"]],
  ["en-GB", "20:00–07:00", ["00:00", "06:00", "12:00", "18:00", "00:00"]],
  ["de-DE", "20:00–07:00", ["00:00", "06:00", "12:00", "18:00", "00:00"]],
] as const)
  test.describe(`the clock of a ${locale} browser`, () => {
    test.use({ locale, viewport: { width: 390, height: 844 } });

    test("is its region's, with the hours under a day's bar apart", { tag: "@phone" }, async ({ page }) => {
      const errors = errorsOf(page);
      await signIn(page);
      const { t } = wordsFor(locale);
      await page.goto("/rules");
      const rule = page.getByTestId(/^rule-card-/).filter({ has: page.getByRole("heading", { name: "Bedtime", exact: true }) });
      await expect(rule.getByText(evening)).toBeVisible();
      const expectHours = async (first: Locator) => {
        const row = first.locator("xpath=..");
        const labels = await row.evaluate((element) =>
          [...element.children]
            .filter((child) => child.childElementCount === 0)
            .map((child) => ({ text: child.textContent, left: child.getBoundingClientRect().left, right: child.getBoundingClientRect().right })),
        );
        expect(labels.map((label) => label.text)).toEqual(hours);
        for (const [index, label] of labels.slice(1).entries()) expect(label.left - labels[index]!.right).toBeGreaterThanOrEqual(8);
      };
      await expectHours(rule.getByText(hours[0], { exact: true }).first());

      // A child with no internet rule yet is offered the common ones.
      await page.route("**/api/v1/rules", async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const response = await route.fetch();
        const body = await response.json();
        await route.fulfill({ response, json: { ...body, rules: body.rules.filter((each: { kind: string }) => each.kind !== "internet") } });
      });
      const { groups } = await (await page.request.get("/api/v1/groups")).json();
      const child = groups.find((group: { familyRole?: string }) => group.familyRole === "child");
      await page.goto(`/family/${child.id}`);
      const schedule = page.getByTestId(`schedule-${child.id}`);
      await expect(schedule).toBeVisible();
      await expectHours(schedule.getByText(hours[0], { exact: true }).first());
      const presets = page.getByTestId(/^internet-preset-/);
      const times = locale === "en-US" ? ["9 PM–7 AM", "3–6 PM"] : ["21:00–07:00", "15:00–18:00"];
      await expect(presets).toHaveText([t("rules.presetLabel", { name: t("rules.presetBedtime"), times: times[0]! }), t("rules.presetLabel", { name: t("rules.presetHomework"), times: times[1]! })]);
      for (const preset of await presets.all()) expect((await preset.boundingBox())!.height).toBeLessThan(40);
      expect(errors).toEqual([]);
    });
  });

test("the clock and the words follow a browser that changes its language, on the next load", { tag: "@desktop" }, async ({ page }) => {
  await signIn(page);
  let language = "";
  // A context's own language can't change, so each request says the new one, as a browser's does after a change in its settings.
  await page.route("**/*", (route) => route.continue({ headers: { ...route.request().headers(), "accept-language": language } }));
  for (const [asked, lang, evening] of [["en-US", "en-US", "8 PM–7 AM"], ["de-DE,de;q=0.9", "de-DE", "20:00–07:00"], ["en-GB", "en-GB", "20:00–07:00"]] as const) {
    language = asked;
    await page.goto("/rules");
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await expect(page.getByText(evening).first()).toBeVisible();
  }
});

test("two people with FamilyFi open in different languages each keep their own", { tag: "@desktop" }, async ({ browser, baseURL }) => {
  const readers = await Promise.all(
    ["de-DE", "en-US"].map(async (locale) => {
      const page = await (await browser.newContext({ locale, baseURL })).newPage();
      await signIn(page);
      return { page, words: wordsFor(locale) };
    }),
  );
  const expectOwn = () =>
    Promise.all(
      readers.map(async ({ page, words }) => {
        await expect(page.getByRole("heading", { name: words.t("settings.checkupTitle"), exact: true })).toBeVisible();
        // The server writes the findings.
        await expect(page.getByText(words.t("settings.privateNotice", { count: 2 }), { exact: true }).first()).toBeVisible();
      }),
    );
  await Promise.all(readers.map(({ page }) => page.goto("/checkup")));
  await expectOwn();
  await Promise.all(readers.map(({ page }) => page.reload()));
  await expectOwn();
  await Promise.all(readers.map(({ page, words }) => page.getByRole("button", { name: words.t("settings.checkupCheckNow"), exact: true }).click()));
  await expectOwn();
  await Promise.all(readers.map(({ page }) => page.context().close()));
});
