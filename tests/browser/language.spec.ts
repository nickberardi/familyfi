import { SESSION_COOKIE } from "@/lib/constants";
import { ENGLISH } from "@/i18n/english";
import { WEB_AREAS } from "@/i18n/areas";
import { LANGUAGES } from "@/i18n/languages";
import { tableFor, wordsFor } from "@/i18n/tables";
import { NAV } from "@/lib/nav";
import { asksCardCopy } from "@/lib/settings-copy";
import type { Change, SyncStatus } from "@/lib/types";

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

/** Every page: the navigation's, a group, a rule, a device, each Settings tab, content filtering and a switch of it, Setup and sign-in, which is last since it signs out. */
async function everyPage(page: Page): Promise<string[]> {
  const read = async (path: string) => (await page.request.get(`/api/v1/${path}`)).json();
  const [{ groups }, { rules }, { devices }] = await Promise.all([read("groups"), read("rules"), read("devices")]);
  const of = (kind: string) => groups.find((group: { kind: string }) => group.kind === kind).id;
  const own = rules.find((rule: { builtIn?: unknown; kind: string }) => !rule.builtIn && rule.kind === "internet");
  return [
    ...NAV.flatMap((group) => group.items.map((item) => item.href)),
    `/family/${of("family")}`, `/things/${of("things")}`, `/rules/${own.id}`, "/rules/new", `/devices/${encodeURIComponent(devices[0].mac)}`,
    "/settings?tab=gateway", "/settings?tab=maintenance", "/settings/content-filtering", "/settings/content-filtering/switch?to=cybersecure", "/finish-setup", "/setup", "/login",
  ];
}

async function open(page: Page, path: string) {
  if (path === "/login") await page.context().clearCookies();
  await page.goto(path);
  await expect(page.locator("h1, h2, form").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
}

/**
 * Draws the open page's text as wide as Linux may, and lets the page settle. Linux fits each letter to
 * whole pixels, which in this font adds up to about 0.7px a letter to small semibold words and less to
 * regular ones. Where letters are whole pixels already, nothing is added, so no text is widened twice.
 */
async function widen(page: Page) {
  await page.evaluate(async () => {
    const ruler = document.body.appendChild(document.createElement("span"));
    ruler.style.cssText = "position:fixed;visibility:hidden;font-size:14px;letter-spacing:0";
    const whole = [..."abcdefghijklmnopqrstuvwxyz"].every((letter) => {
      ruler.textContent = letter;
      const width = ruler.getBoundingClientRect().width * devicePixelRatio;
      // A width is kept to 1/64px.
      return Math.abs(width - Math.round(width)) <= devicePixelRatio / 64;
    });
    ruler.remove();
    if (whole) return;
    const elements = [...document.querySelectorAll<HTMLElement>("body, body *")];
    const spacing = elements.map((element) => {
      const style = getComputedStyle(element);
      return (parseFloat(style.letterSpacing) || 0) + (Number(style.fontWeight) >= 500 ? 0.7 : 0.5);
    });
    elements.forEach((element, index) => element.style.setProperty("letter-spacing", `${spacing[index]}px`, "important"));
    for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
  });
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
const KEY = new RegExp(`\\b(${[...WEB_AREAS, "errors", "phone", "watch", "intents", "me", "tv"].join("|")})\\.[a-z]\\w+`);

/** A browser in each translation, from its usual region: `de-DE`. */
const TRANSLATED = LANGUAGES.filter(({ tag }) => tag !== "en").map(({ tag }) => `${tag}-${new Intl.Locale(tag).maximize().region}`);

/** English as a reader sees it, so that wrong words fail here; a translation's own words may still change. */
function headings(locale: string) {
  if (locale === "en-US") return { family: "Family", rules: "Rules", settings: "Settings" };
  const { t } = wordsFor(locale);
  return { family: t("groups.pageFamily"), rules: t("rules.listTitle"), settings: t("settings.title") };
}

for (const locale of ["en-US", ...TRANSLATED])
  test.describe(`a ${locale} browser`, { tag: "@desktop" }, () => {
    test.use({ locale });

    test("draws Family, Rules, Settings and Setup as the server did, with no key in place of text", async ({ page }) => {
      const errors = errorsOf(page);
      await signIn(page);
      const { family, rules, settings } = headings(locale);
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

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The English entries that say something else in `locale`, as patterns: a value stands for any text on one line, which a stored technical error is not. */
function englishOnly(locale: string): RegExp[] {
  const [english, translated] = [tableFor("en", WEB_AREAS), tableFor(locale, WEB_AREAS)];
  // "Offline" is English for a window's start and German for a device's state; "{{name}} admin" leaves "Admin", the same in both.
  const alsoTranslated = new Set(Object.values(translated).flatMap((entries) => Object.values(entries)));
  return Object.entries(english).flatMap(([area, entries]) =>
    Object.entries(entries).flatMap(([key, text]) => {
      const words = text.replace(/\{\{\w+\}\}/g, "");
      if (text === translated[area]?.[key] || alsoTranslated.has(text) || alsoTranslated.has(words.trim().replace(/^./, (first) => first.toUpperCase())) || !/[a-z]{3}/i.test(words)) return [];
      return [new RegExp(`^${text.split(/<\/?\w+>/).join("").split(/\{\{\w+\}\}/).map(literal).join(".+")}$`)];
    }),
  );
}

/** What a page shows and tells a screen reader, piece by piece. */
function piecesOf(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const pieces: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const parent = walker.currentNode.parentElement!;
      // A prompt for an agent is marked as English on a page in any language.
      if (parent.closest("script, style, .ff-swagger, code[lang=en]")) continue;
      pieces.push(walker.currentNode.textContent!);
      // The whole line too, where a link or a time range splits it into elements.
      const line = parent.closest("p, li, h1, h2, h3, label, [dir=auto]");
      if (line && line !== parent) pieces.push(line.textContent!);
    }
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

async function householdNames(page: Page): Promise<string[]> {
  const answers = await Promise.all(["groups", "rules", "devices", "accounts"].map(async (path) => (await page.request.get(`/api/v1/${path}`)).json()));
  return [...new Set(namesIn(answers).filter(Boolean))].sort((a, b) => b.length - a.length);
}

/**
 * What is too wide for a page, cut off or broken over two lines. A name the household typed may be
 * cut, as may the line under a device on Devices, which its own page tells in full.
 */
function faultsOf(page: Page, names: string[]): Promise<string[]> {
  return page.evaluate((names) => {
    const faults: string[] = [];
    const main = document.querySelector(".ff-main") ?? document.documentElement;
    if (main.scrollWidth > main.clientWidth || document.documentElement.scrollWidth > innerWidth) faults.push(`${main.scrollWidth} wide`);
    const pen = document.createElement("canvas").getContext("2d")!;
    for (const element of document.querySelectorAll<HTMLElement>("body *")) {
      const box = element.getBoundingClientRect();
      if (!box.width || element.closest(".ff-swagger")) continue;
      const style = getComputedStyle(element);
      if (element instanceof HTMLSelectElement) {
        pen.font = style.font;
        pen.letterSpacing = style.letterSpacing;
        const room = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        // The browser draws its arrow, about 20px, inside the menu, beside the text.
        const arrow = style.appearance === "none" ? 0 : 20;
        for (const option of element.options) if (pen.measureText(option.text).width + arrow > room) faults.push(`cut menu: ${option.text}`);
      } else if (element.matches("button, a, [role=button], [role=radio], [role=tab]")) {
        if (box.left < 0 || box.right > innerWidth || element.scrollWidth > element.clientWidth + 1) faults.push(`cut: ${element.innerText}`);
      }
      const clipped = style.textOverflow === "ellipsis" && (element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 3);
      if (clipped && element.innerText.trim() && !names.includes(element.innerText.trim()) && !element.closest(".ff-device-grid")) faults.push(`ellipsis: ${element.innerText}`);
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (node.parentElement!.closest("script, style, .ff-swagger, select")) continue;
      for (const match of node.data.matchAll(/\d+ (?:Geräte?|appareils?|dispositiv[oi]s?)(?!\p{L})|\p{L}{2,}|\d[\d:]*–[\d:]+/gu)) {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        if (new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size > 1) faults.push(`broken: ${match[0]}`);
      }
    }
    return [...new Set(faults)];
  }, names);
}

for (const locale of TRANSLATED) test.describe(`a ${locale} page`, () => {
  test.use({ locale });

  test("shows no English of FamilyFi's own, on any page", { tag: "@desktop" }, async ({ page }) => {
    test.slow();
    await signIn(page);
    // Also the wordmark, whose "Fi" is an element of its own, and the name a rule with none yet has on the gateway.
    const household = await householdNames(page);
    // A name after a word of the language's own ("Editar Gaming hours"), and minutes, which English shortens the same way.
    const { t } = wordsFor(locale);
    const told = household.flatMap((name) => [t("rules.editRule", { rule: name }), t("settings.checkupEditRule", { rule: name }), t("groups.editTitle", { name })]);
    const names = [...told, t("settings.gatewayRequestsWindow", { minutes: 5 }), "Family", "FamilyFi Untitled rule", "Untitled rule", ...household];
    const english = englishOnly(locale);
    // A name counts only between marks, as facts and lists are written, or before a time, so "TV" hides no "TV app" of FamilyFi's own.
    const unnamed = (piece: string) => names.reduce((text, name) => text.replace(new RegExp(`(^|[·,:„“”«][ \\u00A0]?)${literal(name)}(?=$|[ \\u00A0]?[·,:„“”»]| \\d)`, "g"), "$1…"), piece);
    const isEnglish = (text: string) => text !== "…" && english.some((pattern) => pattern.test(text));
    const found: Record<string, string[]> = {};
    for (const path of await everyPage(page)) {
      await open(page, path);
      // Whole, and each fact of a line of them ("2 devices · off 8 PM–7 AM").
      const left = (await piecesOf(page)).filter((piece) => [unnamed(piece), ...unnamed(piece).split(" · ")].some(isEnglish));
      if (left.length) found[path] = left;
    }
    expect(found).toEqual({});
  });

  test("keeps the words in the rail clear of its edges, and the signed-in name whole", { tag: "@desktop" }, async ({ page }) => {
    await signIn(page);
    await open(page, "/family");
    await widen(page);
    const rail = page.locator("aside.ff-sidebar");
    const { left, right } = await rail.evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect);
    const { t } = wordsFor(locale);
    // The foot is two lines: the version, then both links.
    for (const [first, last] of [[/^v\d/, /^v\d/], [t("shell.starUs"), t("shell.reportIssue")], [t("shell.tagline"), t("shell.tagline")]] as const) {
      const [start, end] = [await rail.getByText(first).boundingBox(), await rail.getByText(last).boundingBox()];
      expect(Math.min(start!.x - left, right - end!.x - end!.width)).toBeGreaterThanOrEqual(8);
      expect(start!.y).toBe(end!.y);
    }
    const name = rail.getByTestId("account-card").getByText("Built-in admin");
    expect(await name.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  });

  test("installs FamilyFi with its description in the language", { tag: "@desktop" }, async ({ page }) => {
    await page.goto("/login");
    const address = await page.locator('link[rel="manifest"]').getAttribute("href");
    const described = async (language: string) => (await (await page.request.get(address!, { headers: { "accept-language": language } })).json()).description;
    expect(await described(locale)).toBe(wordsFor(locale).t("shell.description"));
    expect(await described("en-US")).toBe("Family internet controls for a UniFi gateway");
  });

  for (const [size, viewport, tag] of [
    ["phone", { width: 390, height: 844 }, "@phone"],
    ["small desktop", { width: 1024, height: 1000 }, "@desktop"],
    ["desktop", { width: 1440, height: 1000 }, "@desktop"],
  ] as const)
    test.describe(`on a ${size}`, () => {
      test.use({ viewport });

      test("is no wider than the screen, with no text cut off and no word, time range or count broken", { tag }, async ({ page }) => {
        test.slow();
        await signIn(page);
        const names = await householdNames(page);
        // Without a gateway's or database's own error, which is shown as it came and is there only if an earlier test left one.
        await page.route("**/api/v1/sync", async (route) => {
          const answer = await route.fetch();
          const sync: SyncStatus = await answer.json();
          const lastRun = sync.lastRun && { ...sync.lastRun, error: null };
          await route.fulfill({ response: answer, json: { ...sync, lastRun, changes: sync.changes.map((change) => ({ ...change, error: null })) } });
        });
        const found: Record<string, string[]> = {};
        for (const path of await everyPage(page)) {
          await open(page, path);
          await widen(page);
          const faults = await faultsOf(page, names);
          if (faults.length) found[path] = faults;
        }
        expect(found).toEqual({});
      });

      test("keeps each word of a failed change whole in the sync log", { tag }, async ({ page }) => {
        const change = (id: string, over: Partial<Change>): Change => ({
          id,
          revision: 1,
          appliedRevision: null,
          status: "failed",
          scope: "assignment",
          deviceMac: null,
          error: null,
          updatedAt: "2026-12-26T20:00:00Z",
          ...over,
        });
        await page.route("**/api/v1/sync", async (route) => {
          const answer = await route.fetch();
          const changes = [change("assigned", { deviceMac: "02:00:00:00:00:01" }), change("synced", { scope: "retry" }), change("held", { scope: "quarantine" }), change("settings", { scope: "unifi" }), change("applied", { status: "applied" })];
          await route.fulfill({ response: answer, json: { ...(await answer.json()), changes } });
        });
        await signIn(page);
        await open(page, "/sync");
        await expect(page.getByTestId("sync-row-synced").getByText(wordsFor(locale).t("settings.syncFailed"), { exact: true })).toBeVisible();
        await widen(page);
        expect(await faultsOf(page, [])).toEqual([]);
      });
    });
});

for (const [locale, evening, hours] of [
  ["en-US", "8 PM–7 AM", ["12 AM", "6 AM", "Noon", "6 PM", "12 AM"]],
  ["en-GB", "20:00–07:00", ["00:00", "06:00", "12:00", "18:00", "00:00"]],
  ...TRANSLATED.map((locale) => [locale, "20:00–07:00", ["00:00", "06:00", "12:00", "18:00", "00:00"]] as const),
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

for (const [locale, naming] of [["en-US", "FamilyFi's text in a language I speak"], ["de-AT", "FamilyFi's German (de-AT) text"]] as const)
  test.describe(`the corrections card in a ${locale} browser`, { tag: "@desktop" }, () => {
    test.use({ locale });

    test("is last on Settings' Household tab, and copies a prompt that says nothing of the household", async ({ page, context, baseURL }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await signIn(page);
      await open(page, "/settings");
      const { t } = wordsFor(locale);
      const content = page.getByRole("region", { name: t("shell.pageContent") });
      const card = content.getByTestId("translation-help");
      await expect(card).toContainText(t("settings.translationsTitle"));
      await expect(content.getByTestId("settings-alerts")).toBeVisible();
      expect(await card.evaluate((element) => element.nextElementSibling === null && element.parentElement!.nextElementSibling === null)).toBe(true);
      const prompt = `Help me correct ${naming}. Read https://github.com/nickberardi/familyfi/blob/main/docs/languages/README.md and follow it.`;
      await expect(card.getByTestId("translation-prompt")).toHaveText(prompt);
      await card.getByRole("button", { name: t("connect.copyPrompt") }).click();
      await expect(card.getByText(t("connect.copied"))).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(prompt);
      const { household } = await (await page.request.get("/api/v1/settings/household")).json();
      expect([household.name, new URL(baseURL!).host].filter((own) => own && prompt.includes(own))).toEqual([]);
      const report = card.getByTestId("translation-issue");
      await expect(report).toHaveAttribute("href", "https://github.com/nickberardi/familyfi/issues/new?template=translation.yml");
      await expect(report).toHaveAttribute("target", "_blank");
      await page.goto("/settings?tab=gateway");
      await expect(content.getByTestId("settings-gateway")).toBeVisible();
      await expect(content.getByTestId("translation-help")).toHaveCount(0);
    });
  });
