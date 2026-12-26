# Languages, Stage 1: Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove the shared translation files work on the web, an iPhone, an Android phone and an Apple Watch, using one small set of text, with nothing changed for families.

**Architecture:** English and German text live in JSON files in familyfi. Shared functions take a `Words` object that turns a key into text; the web, the apps and the tests each make one. A script writes the same text as Apple String Catalogs and Android string resources for native code. German is a draft, offered only in development.

**Tech Stack:** TypeScript, i18next, Next.js 16, Expo SDK 58 / React Native (Hermes), Swift, Kotlin, Vitest, Playwright, XCTest.

**Spec:** `docs/superpowers/specs/2026-12-25-languages-design.md`

**Text covered:** lengths of time ("1 hour 30 minutes", "30 more minutes"), because they need plurals and the web, React Native, Swift and Kotlin each write the first kind; and the waits in the web's "Asking for more time" card ("5 minutes before", "For an hour"), a complete piece of one screen.

**Not in this plan:** all other text, clock formats, `Accept-Language` on the API, FamilyFi Me, Wear OS, Home Assistant, the corrections card. They are stages 2 to 7. Also the port of this stage to `main` (3.0), whose alerts and Watch write more of these words natively; it gets its own short plan once these pull requests merge.

## Global Constraints

- Built on 2.4 and shipped in an update to it. Two pull requests, each into `release/2.4`: Tasks 1 to 5 in familyfi, Tasks 6 to 8 in familyfi-mobile, whose `vendor/familyfi` ends on familyfi's `release/2.4`. Branches start from `origin/release/2.4`. Never merge; never push to `main` or `release/2.4`.
- No version bump here: the update's release session sets the version.
- English output stays byte for byte what it is today.
- German is `draft`: no built release may show it, and no native file may contain it.
- No API or database change.
- Keys are named for where text is used, never the English sentence. No joining translated fragments except through an entry that sets their order.
- Placeholders are named: `{{count}}`, `{{length}}`.
- German uses informal address and `docs/voice.md`'s tone.
- FamilyFi and other product names are never translated.
- familyfi tests run through `scripts/test.py run <path>`. Commits end with the session's attribution line.

## Review Focus

1. A family's name for something contains `{{count}}`, `$t(x)`, `%` or `&`: it is shown exactly as typed. (Tasks 1, 4)
2. The browser sends no language, `*`, or nonsense: the page is English and never fails. (Tasks 1, 3)
3. A German and an English browser load a page at the same moment: neither gets the other's words. (Task 3)
4. A German phone runs a released build: every word is English, native ones included. (Tasks 1, 4, 7)
5. The server and browser draw different words on first load, so the page flickers or logs an error. (Task 3)

## Files

| File (familyfi) | Holds |
| --- | --- |
| `src/i18n/en/lengths.json`, `en/waits.json`, `de/…` | The text |
| `src/i18n/fingerprints/de.json` | The English each German entry was made from |
| `src/i18n/languages.ts` | The one list of languages, their status, and choosing one |
| `src/i18n/tables.ts` | Loading a language's text, region over language over English |
| `src/i18n/words.ts` | `Words`: a key and values to text |
| `src/i18n/WordsProvider.tsx` | The React context |
| `src/server/language.ts` | The language of a web request |
| `src/lib/lengths.ts` | `minutesText`, moved from `alert-copy.ts`, and `lengthText`, from `child-day.ts` |
| `src/lib/wait-copy.ts` | `askWaitLabel`, `askWaitChoices` and their choice lists, moved from `settings-copy.ts` |
| `scripts/i18n/check.mjs`, `render.mjs`, `moved.json` | The checks, the native files, the moved files |
| `native/familyfi-words/apple/FFWords.swift` | Reading a String Catalog, shared by Apple targets |
| `native/i18n.json` | Which native files familyfi's own modules need |

---

### Task 1: Languages, text files and `Words`

**Files:**
- Create: `src/i18n/languages.ts`, `src/i18n/tables.ts`, `src/i18n/words.ts`, `src/i18n/{en,de}/lengths.json`, `src/i18n/{en,de}/waits.json`
- Modify: `package.json` (add `i18next`, exact version)
- Test: `tests/unit/i18n-words.test.ts`, `tests/unit/i18n-languages.test.ts`

**Interfaces:**
- Produces:
  - `LANGUAGES: readonly { tag: string; name: string; status: "draft" | "released" }[]`: `en` / English / released, `de` / Deutsch / draft
  - `offeredLanguages(development: boolean): string[]`: drafts only in development
  - `chooseLocale(preferred: readonly string[], offered: readonly string[]): string`: the first preferred tag whose language is offered, keeping its region (`de-AT`); otherwise `"en"`
  - `parseAcceptLanguage(header: string | null): string[]`: valid tags by weight; `[]` for none
  - `type Table = Record<string, Record<string, string>>` (area, then key)
  - `tableFor(locale: string): Table`: complete, region over language over English
  - `type WordKey`: from the English files, plural suffix removed (`"lengths.hours"`)
  - `type Words = { locale: string; t: (key: WordKey, values?: Record<string, string | number>) => string }`
  - `createWords(locale: string, table: Table): Words` and `ENGLISH: Words`, in `words.ts`, which imports no language but English, so the browser's code never carries the others
  - `wordsFor(locale: string): Words`, in `tables.ts`: `createWords(locale, tableFor(locale))`

- [ ] **Step 1: Write the text files**

`en/lengths.json` and `de/lengths.json`:

| Key | English | German |
| --- | --- | --- |
| `hours_one` / `_other` | `{{count}} hour` / `{{count}} hours` | `{{count}} Stunde` / `{{count}} Stunden` |
| `minutes_one` / `_other` | `{{count}} minute` / `{{count}} minutes` | `{{count}} Minute` / `{{count}} Minuten` |
| `hoursAndMinutes` | `{{hours}} {{minutes}}` | `{{hours}} {{minutes}}` |
| `moreHours_one` / `_other` | `{{count}} more hour` / `{{count}} more hours` | `{{count}} weitere Stunde` / `{{count}} weitere Stunden` |
| `moreMinutes_one` / `_other` | `{{count}} more minute` / `{{count}} more minutes` | `{{count}} weitere Minute` / `{{count}} weitere Minuten` |
| `moreHoursAndMinutes` | `{{hours}} {{minutes}} more` | `{{hours}} {{minutes}} mehr` |

`en/waits.json` and `de/waits.json`:

| Key | English | German |
| --- | --- | --- |
| `off` | `Off` | `Aus` |
| `never` | `Never` | `Nie` |
| `rightAway` | `Right away` | `Sofort` |
| `before` | `{{length}} before` | `{{length}} vorher` |
| `for` / `forHour` / `forDay` | `For {{length}}` / `For an hour` / `For a day` | `Für {{length}}` / `Für eine Stunde` / `Für einen Tag` |
| `after` / `afterHour` / `afterDay` | `After {{length}}` / `After an hour` / `After a day` | `Nach {{length}}` / `Nach einer Stunde` / `Nach einem Tag` |

- [ ] **Step 2: Write the failing tests**

```ts
// i18n-words.test.ts
const de = wordsFor("de");
expect(ENGLISH.t("lengths.hours", { count: 1 })).toBe("1 hour");
expect(ENGLISH.t("lengths.hours", { count: 0 })).toBe("0 hours");
expect(de.t("lengths.moreMinutes", { count: 30 })).toBe("30 weitere Minuten");
expect(wordsFor("de-AT").t("lengths.minutes", { count: 1 })).toBe("1 Minute");
// What a family typed is never read as a placeholder, a key or markup.
for (const typed of ["{{count}}", "$t(waits.off)", "50% & <b>Sam</b>"])
  expect(ENGLISH.t("waits.before", { length: typed })).toBe(`${typed} before`);

// i18n-languages.test.ts
expect(offeredLanguages(true)).toEqual(["en", "de"]);
expect(offeredLanguages(false)).toEqual(["en"]);
expect(chooseLocale(["nl", "de-AT", "en"], ["en", "de"])).toBe("de-AT");
expect(chooseLocale(["de-DE"], ["en"])).toBe("en");
expect(parseAcceptLanguage("en;q=0.5, de-AT, fr;q=0.8")).toEqual(["de-AT", "fr", "en"]);
for (const bad of [null, "", "*", ";;q=x", "<script>", "de;q=0"])
  expect(parseAcceptLanguage(bad)).toEqual([]);
```

- [ ] **Step 3: Run them:** `scripts/test.py run tests/unit/i18n-words.test.ts tests/unit/i18n-languages.test.ts`. Expected: FAIL, modules not found.
- [ ] **Step 4: Implement the three modules.** One i18next instance per `createWords` (`createInstance`, synchronous init, HTML escaping off), never the global one.
- [ ] **Step 5: Run the tests and `scripts/test.py check typecheck`.** Expected: PASS, and `ENGLISH.t("lengths.nope")` is a type error (pin it with `// @ts-expect-error` in the test).
- [ ] **Step 6: Commit** "Add the language files and Words"

### Task 2: Shared functions take `Words`

**Files:**
- Create: `src/lib/lengths.ts`, `src/lib/wait-copy.ts`, `tests/fixtures/length-vectors.json`
- Modify: `src/lib/alert-copy.ts`, `src/lib/child-day.ts`, `src/lib/settings-copy.ts` (re-export the moved names, so no caller or app changes)
- Test: `tests/unit/lengths.test.ts`

**Interfaces:**
- Consumes: `Words`, `ENGLISH`, `wordsFor`
- Produces:
  - `minutesText(minutes: number, words?: Words): string`; `lengthText(minutes: number, words?: Words): string`
  - `askWaitLabel(minutes, kind, words?: Words): string`; `askWaitChoices(kind, current, words?: Words)`; both keep today's other parameters and return types
  - `words` defaults to `ENGLISH`
  - `length-vectors.json`: `{ "version": 1, "vectors": [{ "language", "fn": "minutesText" | "lengthText", "minutes", "expected" }] }`

- [ ] **Step 1: Write the vectors**

| minutes | en `minutesText` | en `lengthText` | de `minutesText` | de `lengthText` |
| --- | --- | --- | --- | --- |
| 1 | 1 minute | 1 more minute | 1 Minute | 1 weitere Minute |
| 30 | 30 minutes | 30 more minutes | 30 Minuten | 30 weitere Minuten |
| 60 | 1 hour | 1 more hour | 1 Stunde | 1 weitere Stunde |
| 61 | 1 hour 1 minute | 1 hour 1 minute more | 1 Stunde 1 Minute | 1 Stunde 1 Minute mehr |
| 90 | 1 hour 30 minutes | 1 hour 30 minutes more | 1 Stunde 30 Minuten | 1 Stunde 30 Minuten mehr |
| 120 | 2 hours | 2 more hours | 2 Stunden | 2 weitere Stunden |

Zero is not in the table: only `minutesText(0)` is defined, and stays `""`.

- [ ] **Step 2: Write the failing test:** replay every vector, and assert

```ts
expect(minutesText(0)).toBe("");
expect(askWaitChoices("ahead", 5, de).map((c) => c.label)).toEqual(["Aus", "2 Minuten vorher", "5 Minuten vorher", "10 Minuten vorher", "15 Minuten vorher"]);
expect(askWaitLabel(0, "wait", de)).toBe("Sofort");
expect(askWaitLabel(60, "wait", de)).toBe("Nach einer Stunde");
expect(askWaitLabel(1440, "timeout", de)).toBe("Für einen Tag");
```

- [ ] **Step 3: Run it.** Expected: FAIL, `@/lib/lengths` not found.
- [ ] **Step 4: Move and implement the functions.**
- [ ] **Step 5: Run** `scripts/test.py run tests/unit/lengths.test.ts tests/unit/alert-copy.test.ts tests/unit/child-day.test.ts tests/unit/group-ask.test.ts tests/unit/ask-alert.test.ts tests/unit/client-boundary.test.ts`. Expected: PASS with no existing expectation edited; that is the proof English did not change.
- [ ] **Step 6: Commit** "Read lengths and waits from the language files"

### Task 3: The web page in the browser's language

**Files:**
- Create: `src/i18n/WordsProvider.tsx`, `src/server/language.ts`
- Modify: `src/app/layout.tsx`, `src/ui/SettingsCards.tsx` (`AsksCard` only)
- Test: `tests/unit/request-language.test.ts`, `tests/browser/language.spec.ts`

**Interfaces:**
- Consumes: Task 1's functions, `familyfiMode()` (`src/server/env.ts`)
- Produces:
  - `localeFor(acceptLanguage: string | null, source?: Record<string, string | undefined>): string`; modes `dev` and `test` are development, all others are not
  - `<WordsProvider locale={string} table={Table}>`; `useWords(): Words`, which is `ENGLISH` outside a provider

- [ ] **Step 1: Write the failing unit test**

```ts
expect(localeFor("de-AT,de;q=0.9", { FAMILYFI_MODE: "dev" })).toBe("de-AT");
expect(localeFor("de", { FAMILYFI_MODE: "prod" })).toBe("en");
expect(localeFor("nl", { FAMILYFI_MODE: "dev" })).toBe("en");
expect(localeFor(null, { FAMILYFI_MODE: "dev" })).toBe("en");
```

- [ ] **Step 2: Write the failing browser test** (`@desktop`), with contexts in `de-DE`, `en-US` and `nl-NL`. Sign in as `asks.spec.ts` does and open `/pair-me`:
  - German: `html[lang]` is `de-DE`, and the heads-up menu offers `5 Minuten vorher`; the same after a reload.
  - English and Dutch: `html[lang]` is `en-US` and `en`; the menu offers `5 minutes before`.
  - Request the page HTML 20 times at once, alternating German and English headers: each has its own `lang` and none of the other's `Minuten vorher` / `minutes before` text.
  - The German page logs no console error, which is how React reports a first-draw mismatch.
- [ ] **Step 3: Run both.** Expected: FAIL.
- [ ] **Step 4: Implement.** The root layout reads the request's `Accept-Language`, sets `<html lang>`, and passes only that locale's table to `WordsProvider` around everything it draws now. The provider makes its `Words` once per locale. `AsksCard` passes `useWords()` to `askWaitChoices`.
- [ ] **Step 5: Run** both tests, `tests/browser/asks.spec.ts`, `tests/browser/smoke.spec.ts` and `scripts/test.py build`. Expected: PASS. Every page now renders per request; `/login`, `/setup` and the not-found page must still load signed out.
- [ ] **Step 6: Commit** "Draw the web page in the browser's language"

### Task 4: Native string files

**Files:**
- Create: `scripts/i18n/render.mjs`, `native/i18n.json`, `native/familyfi-words/apple/FFWords.swift`
- Create (generated): `native/familyfi-alerts/android/src/main/res/values/familyfi_words.xml`
- Modify: `native/familyfi-alerts/apple-extension/AlertText.swift`, `native/familyfi-alerts/android/…/AlertOpener.kt`, `AlertMessagingService.kt`, `package.json` (`"i18n": "node scripts/i18n/render.mjs native/i18n.json"`), `scripts/README.md`
- Test: `tests/unit/i18n-render.test.ts`

**Interfaces:**
- Consumes: the text files and `LANGUAGES`
- Produces:
  - Command: `node scripts/i18n/render.mjs <manifest.json> [--check] [--include-draft] [--out-root <dir>]`. It always reads text from the familyfi it sits in; `out` paths are relative to the manifest, or to `--out-root`
  - Manifest: `{ "outputs": [{ "out": string, "format": "xcstrings" | "android", "areas": string[] }] }`; an `android` `out` is a `res` folder
  - Functions `xcstrings(areas, languages): string` and `androidStrings(areas, language): string`
  - Apple keys are `lengths.hours`; Android names are `familyfi_lengths_hours`
  - `enum FFWords { static var bundle: Bundle; static var locale: Locale; static func text(_ key: String, _ values: CVarArg...) -> String }`; `bundle` is `.main` and `locale` the bundle's chosen language unless set. It reads the table `FamilyFiWords`, not the default `Localizable`, which the app target already has (`plugins/with-alert-strings.js`)
  - Kotlin: `AlertOpener.open(resources: Resources, ciphertext, key, me)`, `text(resources: Resources, …)`, `minutesText(resources: Resources, minutes: Int)`

- [ ] **Step 1: Write the failing test**

```ts
const catalog = JSON.parse(xcstrings(["lengths"], ["en", "de"]));
expect(catalog.sourceLanguage).toBe("en");
expect(catalog.strings["lengths.hours"].localizations.de.variations.plural.one.stringUnit.value).toBe("%1$lld Stunde");
expect(catalog.strings["lengths.hoursAndMinutes"].localizations.en.stringUnit.value).toBe("%1$@ %2$@");
expect(androidStrings(["lengths"], "de")).toContain('<plurals name="familyfi_lengths_hours">');
expect(androidStrings(["lengths"], "de")).toContain('<item quantity="other">%1$d Stunden</item>');
```

  Also, from a text file written in the test: `Sam's 50% & "more" {{length}}` becomes `Sam's 50%% & "more" %1$@` for Apple and `Sam\'s 50%% &amp; \"more\" %1$s` for Android. `{{count}}` is always the first value; the rest follow the order they appear in the English, in every language. Without `--include-draft`, nothing generated contains `de`. The committed Android file equals a fresh render.

- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement the script** and run `pnpm run i18n`. It uses only Node's own modules, reading `languages.ts` through Node's type stripping, so CI can run it without an install. A literal `%` is doubled only in entries that take values, since only those are formatted.
- [ ] **Step 4: Replace the literals** in Swift's and Kotlin's `minutesText` (2.4 has no native `lengthText` in these files) with `FFWords.text` and `getQuantityString`/`getString`, keeping their arithmetic. `AlertMessagingService` passes its `resources`. No other alert sentence changes.
- [ ] **Step 5: Run the test.** Expected: PASS. Swift and Kotlin are compiled in Tasks 7 and 8.
- [ ] **Step 6: Commit** "Write native string files from the language files"

### Task 5: The checks, and the familyfi pull request

**Files:**
- Create: `scripts/i18n/check.mjs`, `scripts/i18n/moved.json`, `src/i18n/fingerprints/de.json`
- Modify: `package.json` (`"i18n:check"`, `"i18n:accept"`), `docs/development.md` (a short "Text and languages" section), `scripts/README.md`, `docs/testing.md`
- Test: `tests/unit/i18n-check.test.ts`

**Interfaces:**
- Produces:
  - `problems(root: string): string[]`, empty when all is well; each line names the language, the key and what is wrong
  - `node scripts/i18n/check.mjs` exits 1 with those lines; `node scripts/i18n/check.mjs --accept <language>` records the current English after a translation is updated
  - `moved.json`: `["src/lib/lengths.ts", "src/lib/wait-copy.ts"]`

- [ ] **Step 1: Write the failing tests.** Each copies `src/i18n` and the moved files to a temporary folder, makes one change, and expects one problem naming the key and `de`:
  - add `waits.later` to English only: `missing`
  - change English `waits.off` to `Switched off`: `out of date`; after `--accept de`, none
  - remove `{{length}}` from German `waits.before`: `placeholder`
  - remove German `hours_one`: `plural form`
  - add a German key English lacks: `not in English`
  - add `return "Try again later"` to a moved file: `literal text`, naming the file and line
  - and the repository itself: `expect(problems(repoRoot)).toEqual([])`
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Needed plural forms come from `Intl.PluralRules` for whole numbers 0 to 1,440 in each language, so French isn't asked for its form for millions. An entry's fingerprint covers all its English plural forms. Literal text is found through the TypeScript syntax tree: a string, template or JSX text with a letter and either a space or a leading capital, outside imports, types and `t(…)` keys. A region file may be partial, but its keys and placeholders are checked.
- [ ] **Step 4: Run the tests.** Expected: PASS. They run in CI with the unit suite, so no workflow changes.
- [ ] **Step 5: Commit** "Check translations are complete and current"
- [ ] **Step 6: Run the full set** the validate-change skill selects, once.
- [ ] **Step 7: Compare English screens:** screenshot `/pair-me` in English from `origin/release/2.4` and this branch, desktop and phone. Expected: identical (check 9).
- [ ] **Step 8: Open the pull request** with the pull-request skill. It says: no visible change; each app must add `i18next` when it next re-pins; and FamilyFi Me links `AlertText.swift`, so its next re-pin must also link `FFWords.swift` and generate `FamilyFiWords.xcstrings` for its alerts extension.

### Task 6: The FamilyFi app reads the shared text

**Repository:** familyfi-mobile, new worktree from `origin/release/2.4`, `vendor/familyfi` on the familyfi branch until it merges into `release/2.4`.

**Files:**
- Create: `src/i18n/app-words.ts`
- Modify: `package.json` (`i18next` at familyfi's version; `expo-localization` through `npx expo install`), `src/app/_layout.tsx`, `src/dev/VectorsScreen.tsx`, `tests/unit/shared-lib-boundary.test.ts` (allow `src/i18n`, `i18next`, `lengths`, `wait-copy`)
- Test: `tests/unit/app-words.test.ts`

**Interfaces:**
- Consumes: `chooseLocale`, `offeredLanguages`, `tableFor`, `WordsProvider`, `length-vectors.json`
- Produces: `appLocale(tags: readonly string[], development: boolean): string`

- [ ] **Step 1: Write the failing test**

```ts
expect(appLocale(["de-AT", "en"], true)).toBe("de-AT");
expect(appLocale(["de-AT", "en"], false)).toBe("en");
expect(appLocale([], true)).toBe("en");
```

- [ ] **Step 2: Run** `pnpm exec vitest run tests/unit/app-words.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, wrapping the app in `WordsProvider`, with tags from `getLocales()` and development from `__DEV__`. `VectorsScreen` also replays `length-vectors.json`, and checks that the engine itself knows plurals: `new Intl.PluralRules("fr").select(0)` is `"one"`. i18next guesses when `Intl.PluralRules` is missing, and its guess is right for English and German but wrong for French, so the vectors alone can't show it. Both count in its summary.
- [ ] **Step 4: Run** `pnpm test`, `pnpm run typecheck` and `pnpm run lint`. Expected: PASS.
- [ ] **Step 5: Replay on an iPhone simulator and an Android emulator:** open `familyfi-dev://dev/vectors`. Expected: `0 failed` on both. If the plural check fails, load `@formatjs/intl-pluralrules` with English, German, French, Spanish and Italian data in `app-words.ts` before the first `createWords`, and replay. Record the result in the pull request.
- [ ] **Step 6: Commit** "Read shared text in the app's language"

### Task 7: Apple Watch and iPhone alerts

**Files:**
- Create: `i18n.json`, `scripts/test-watch.sh`; symlinks to `FFWords.swift` in `targets/watch`, `targets/watch-widget`, `targets/pause-activity`, `targets/intents`, `targets/notification-service`, `tests/watch/Sources/WatchDisplay`, `tests/watch/Sources/AlertOpener`
- Create (generated): `FamilyFiWords.xcstrings` in those five targets
- Modify: `targets/watch/Display.swift`, `targets/watch/SOURCES.md`, `plugins/with-app-intents.js` (add the catalog to the app target, where `targets/intents` is built), `package.json` (`i18n`, `test:watch`), `.gitignore` (`tests/watch/.words`), `CONTRIBUTING.md`, `docs/development.md`, `.github/workflows/ci.yml` (run `scripts/test-watch.sh` in place of `swift test`, and set up Node for a Watch-only change too)
- Test: `tests/unit/i18n-native.test.ts`, `tests/watch/Tests/WatchDisplayTests/LengthVectorTests.swift`, the setup of `DisplayVectorTests` and `AlertVectorTests`

**Interfaces:**
- Consumes: `render.mjs`, `FFWords`, `length-vectors.json`
- Produces: `scripts/test-watch.sh`, which renders with `--include-draft --out-root tests/watch/.words`, compiles with `xcrun xcstringstool compile`, then runs `swift test --package-path tests/watch`

- [ ] **Step 1: Confirm the target list** with `git ls-files -s | grep ^120000`: the four that build `Display.swift` (watch, watch-widget, pause-activity, intents) and the one that builds `AlertText.swift` (notification-service). A target missing its catalog would show `lengths.hours` to a family.
- [ ] **Step 2: Write the failing tests.** Swift: replay the `minutesText` vectors in both languages through `FFDisplay.minutesText` (made internal) and `AlertText.minutesText`, with `FFWords.bundle` set to that language's compiled folder and `FFWords.locale` to the language. The existing vector tests set English first. Vitest: the committed catalogs match a fresh render and hold no `de`, and every folder in `targets` holding `FFWords.swift` also holds a catalog. Without compiled text, the Swift tests fail saying to run `scripts/test-watch.sh`.
- [ ] **Step 3: Run** `pnpm run test:watch`. Expected: FAIL.
- [ ] **Step 4: Implement:** `Display.swift`'s `minutesText` reads `FFWords.text`, as `AlertText.swift`'s now does.
- [ ] **Step 5: Run** `pnpm run test:watch` and `pnpm test`. Expected: PASS, with the existing English vectors unchanged.
- [ ] **Step 6: Check on simulators.** Render with `--include-draft` without committing it, build, and set an iPhone and its paired Watch to German. On the Watch, a waiting ask reads "… for 30 Minuten off Bedtime": one German phrase in an English sentence, expected in this proof. Then restore the committed files, rebuild, and confirm it reads "30 minutes" on the same German Watch, and that `find <app> -name '*.lproj'` finds only `en` and `Base` folders in the app, its Watch app and its extensions.
- [ ] **Step 7: Commit** "Read lengths from a String Catalog on the Watch and in alerts"

### Task 8: Android alerts, and the mobile pull request

**Files:**
- Modify: `tests/unit/alerts-contract.test.ts` (only if it reads the changed Kotlin signatures)

**Interfaces:**
- Consumes: Task 4's Kotlin and resources, which arrive with `vendor/familyfi`

- [ ] **Step 1: Build the Android app** and run `pnpm test`. Expected: it compiles and passes.
- [ ] **Step 2: Check German on an emulator.** Render familyfi's `native/i18n.json` with `--include-draft` without committing it, build, set the emulator to German, and deliver a test alert for a child's ask. Expected: the body reads "30 Minuten off Bedtime.". If no alert can be delivered to the emulator, check the text with a temporary call from the module and say so in the pull request.
- [ ] **Step 3: Restore the committed files and rebuild.** Expected: the same alert reads "30 minutes off Bedtime.", and on an emulator set to Japanese an hour's ask reads "1 hour off Bedtime.", and `aapt2 dump resources` lists `familyfi_lengths_hours` with no `de` entry.
- [ ] **Step 4: Run the full set** the validate-change skill selects, once, and both apps' smoke flows. Confirm English alerts, Watch and screens are unchanged.
- [ ] **Step 5: Open the pull request** with the pull-request skill, linked to familyfi's. Move the pin to familyfi `release/2.4` once that merges.
- [ ] **Step 6: Report** to Nick what the proof settled: plurals on Hermes, whether each Apple extension picks its own language, and anything stage 2 must do differently. Ask him to approve one wording change in `AGENTS.md` and the validate-change skill, which still name `swift test --package-path tests/watch`; agent instructions are never changed without his yes.

## Which checks this stage passes

From the spec's definition of done, for the covered text only: 2, 8 (Dutch; no Austrian wording exists yet), 9, 11 and 12. The rest belong to later stages.
