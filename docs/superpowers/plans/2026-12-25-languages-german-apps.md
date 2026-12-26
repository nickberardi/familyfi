# Languages, Stage 4: German in Both Apps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** FamilyFi and FamilyFi Me read in German on phones, watches, widgets, alerts, Siri and TV, and show 24-hour times where the phone does.

**Architecture:** The apps choose a language from the phone's list and take the 12- or 24-hour setting from the phone. Native code reads German from resources written by familyfi's script. Test builds can include draft languages through one switch; release builds never do.

**Tech Stack:** Expo SDK 58, React Native (Hermes), react-native-tvos, Swift, SwiftUI, App Intents, Kotlin, Compose for Wear, XCTest, Maestro.

**Spec:** `docs/superpowers/specs/2026-12-25-languages-design.md`. Needs stages 2 and 3 merged.

**Not in this plan:** Home Assistant, the other three languages, store text, releasing German.

## Global Constraints

- Into `release/2.4` (familyfi, familyfi-mobile) and `release/1.4` (familyfi-mobile-me). familyfi's pull request goes first and the apps pin to it. Never merge.
- German is a draft: no committed native file, declared language or release build holds it. `tests/repo/release-config.test.ts` guards this.
- No language or clock setting inside either app.
- English on a 12-hour phone is byte for byte what it is today.
- Times saved for another process (a widget, a watch, an alert) are instants; the words around them are written where they are shown, except where the design says FamilyFi Me's phone writes them.
- German follows `docs/languages/de.md`; Apple's and Google's own German names are used for their screens.
- Mocks: Nick approves screenshots of the main screens in German before the app pull requests open.
- No store media in the app repositories. Screenshots go through `scripts/publish-screens.sh`.
- Large builds need 20 GB free.

## Review Focus

1. The phone's language or clock changes while the app, a widget or a watch is in use: old words stay on some surfaces. (Tasks 2, 6)
2. The phone is German and the watch is English, or the other way round: each follows its own. FamilyFi Me's watch follows the phone, as designed. (Tasks 4, 6)
3. German at the largest text size on the watch, the Lock Screen countdown and buttons is cut off. (Task 7)
4. A rule saved as "Schlafenszeit" by one parent still shows the moon on an English phone's alert. (Task 1)
5. A count of 1,234 is written with a thousands mark on iPhone and without on Android and the web. (Task 1)

---

### Task 1: The native German text (familyfi)

**Files:** Create `src/i18n/de/{phone,watch,siri,me,tv}.json`; Modify `scripts/i18n/render.mjs`, `native/familyfi-words/apple/FFWords.swift`, `native/familyfi-words/android/FFWords.kt`, `src/lib/companion-request.ts`, `native/familyfi-watch-session` clients, vectors; Test `tests/unit/i18n-render.test.ts`, `tests/unit/companion-request.test.ts`

**Interfaces:**
- Produces:
  - `render.mjs` format `known-names` writes `FFKnownNames.swift` and `FFKnownNames.kt` from `known-names.json`: `FFKnownNames.sign(name) -> String?`
  - `render.mjs` format `appshortcuts` writes `AppShortcuts.xcstrings` from `siri.phrases.*`
  - `companionRequest`'s options gain `language: () => string`, sent as `Accept-Language`; both watch clients send their own

- [ ] **Step 1: Write failing tests:** the German output holds every key; a German name gives the same sign as its English one in the written Swift and Kotlin; a request sends the app's chosen language, not the phone's whole list, so a phone in Dutch gets English server text beside English screens.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Whole numbers are written without a thousands mark on every platform: `FFWords.swift` formats counts itself. Translate the five areas as in stage 3's Task 6, with a second agent's read. Siri's phrases are written as people would ask, several per action, each with the app's name.
- [ ] **Step 4: Run** the tests and `i18n:check`. Expected: PASS. German is now complete in every area.
- [ ] **Step 5: Commit** "Add German for the apps" and open familyfi's pull request.

### Task 2: Language and clock (familyfi-mobile)

**Files:** Modify `app.config.ts`, `package.json`, `src/i18n/app-words.ts`, the root layout, `src/components/form/TimeField.android.tsx`, `src/state/{household,household-store}.ts`; Test `tests/unit/app-words.test.ts`, `tests/repo/release-config.test.ts`

**Interfaces:**
- Produces:
  - `useAppWords(): Words`, from `expo-localization`'s `useLocales()` and `useCalendars()[0].uses24hourClock`, so a change in system settings redraws the app
  - `draftLanguages(env): boolean`: true only when `FAMILYFI_DRAFT_LANGUAGES=1` and the build is not a release

- [ ] **Step 1: Write failing tests:** `uses24hourClock` null falls back to `prefersHour12(locale)`; a German phone with a 12-hour setting gives "8 PM" in the form German uses; a release build with `FAMILYFI_DRAFT_LANGUAGES=1` fails to start building; a release's declared languages equal the released ones in `languages.ts`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Declare languages through `expo-localization`'s supported-locales option on both platforms, read from `languages.ts`, so each system offers its own per-app language setting. `pnpm run i18n -- --include-draft` runs in prebuild for draft builds only; `pnpm run i18n` puts the committed files back. Read Expo SDK 58's page on localization before writing the config.
- [ ] **Step 4: Run them.** Expected: PASS.
  - `offlineGuard` in `household-store.ts` takes words when it is asked, so its three messages follow a language change.
  - `_layout.tsx` keeps its table by locale instead of building it on every navigation.
  - `app-table.ts` uses familyfi's `layered`, and so does FamilyFi Me's `me-tables.ts` in Task 5.
- [ ] **Step 5: Commit** "Follow the phone's language and clock"

### Task 3: Permission prompts, alerts and Siri (familyfi-mobile)

**Files:** Modify `app.config.ts`, `plugins/with-alert-strings.js`, `plugins/with-app-intents.js`, `targets/intents/Intents.swift`, `targets/ask-alert/AskCard.swift`, `modules/familyfi-app-controls`; Test `tests/unit/{alert-strings,app-intents}.test.ts`, `tests/watch`

- [ ] **Step 1: Write failing tests:** the camera, local network, location and other prompts in `app.config.ts` exist in every language built, and equal today's English; the `A0` line is in each language's native strings and equals `ALERT_FALLBACK_TEXT`; every phrase in `AppShortcuts.xcstrings` names the app and, where English does, the group; the German cases in `alert-vectors.json` and `ask-card-vectors.json` pass in Swift and Kotlin.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Prompts go through Expo's `locales`. Android's channel names are written again when the app starts, since Android keeps the old ones after a language change: the alert channel, `PauseEndingNotice.kt`'s and familyfi's `Countdown.kt`'s, whose functions return early when the channel exists. FamilyFi Me's `HeadsUp.kt` shows how. `AskCard.swift` picks its sign through `FFKnownNames`. App Shortcut parameter summaries are translated too.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** "Speak German in prompts, alerts and Siri"

### Task 4: Watches, widgets and controls (familyfi-mobile)

**Files:** Modify `i18n.json`, `targets/{watch,watch-widget,pause-activity,intents,wear}`, `modules/{familyfi-app-controls,familyfi-pause-activity}`; Test `tests/watch`, Wear's tests, `tests/unit/i18n-native.test.ts`

**Interfaces:** Produces `FFClock.text(_ date: Date, timeZone:, hour12: Bool? = nil)` in Swift and Kotlin, with the device's own setting when nil; vectors pass `hour12` from the case.

- [ ] **Step 1: Write failing tests:** every German and every 24-hour display vector passes in Swift and Kotlin; midnight is `00:00`; a time read from the server is still parsed the same with the device in German.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Replace each fixed `en_US` format that is shown; keep those that parse. Widgets, tiles and complications reload when the language or clock changes.
  - The key in `usePauseActivitySync`'s second effect gains the notice's title, body and button, so a waiting "about to end" notice is written again.
  - `familyfi_tile_2` and `familyfi_tile_3` are written by `render.mjs` like the rest.
  - `FFDeviceWords`' five client messages on Wear and tiles follow a language change without a restart.
  - Widget and complication samples write a time with `FFClock`, not `time.pm` beside "9".
  - The phone and TV get their own entries where they borrow a watch's (`child.meWatchThings`, `watchAppOffline`, `watchSettingUp`, `housesDone`, `houseLocationAllow`), so a short watch text never reaches them.
- [ ] **Step 4: Run** `pnpm test:watch`, Wear's tests and the on-device vectors. Expected: PASS.
- [ ] **Step 5: Commit** "Show German and 24-hour times on watches and widgets"

### Task 5: FamilyFi Me on phone and TV (familyfi-mobile-me)

**Files:** Modify `app.config.ts`, `src/i18n`, `src/tv`, `src/design/day-glyph.ts`, `plugins/with-alert-strings.js`, `targets/{shield-config,shield-action}`; Test the matching unit tests

- [ ] **Step 1: Write failing tests** as in Tasks 2 and 3 for this app: its prompts, its own `A0` line (`ME_ALERT_FALLBACK_TEXT`), its declared languages, `tv-day.ts` in German with 24-hour times, and `day-glyph.ts` reading `windowSign` for a German rule name.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** in the same shape as familyfi-mobile. `TvApp.tsx` splits "hr left" at its first space: give the unit its own entry. The brackets around numbers in `tv.left*` stay in every language, checked by a test. `thisDevice` passes the noun alone, as stage 3's Task 5 set. The TV follows the TV's language; Fire TV has no per-app setting.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** "Speak German in FamilyFi Me"

### Task 6: What FamilyFi Me's phone writes for others (familyfi-mobile-me)

**Files:** Modify `src/child/{watch-day,shield-plan,heads-up,ChildProvider}.ts*`, `targets/{heads-up,watch,watch-widget,wear,shield-config}`; Test `tests/unit/{watch-day,shield-plan,heads-up}.test.ts`

- [ ] **Step 1: Write failing tests:** the plan written for the watch, widget and shield changes when only the language changes, and when only the clock changes, though the day is the same; it is not written again when neither did; each surface's fixed words come from its own resources.
- [ ] **Step 2: Run them.** Expected: FAIL: the plans are written only when the day changes.
- [ ] **Step 3: Implement.** The language and clock join the values that decide whether to write. The app checks on start and when it comes to the front.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** "Write the watch's and widget's words again after a language change"

### Task 7: See it on every device

- [ ] **Step 1:** Make draft builds against the development server's sample family. On iPhone, iPad, Apple Watch, an Android phone, Wear OS, Apple TV and Fire TV or its emulator, go through every main screen, a widget, the countdown, a Quick Settings tile, a Control Center control, an ask alert and the shield where the simulator shows it.
- [ ] **Step 2:** For each, in German: normal and largest text, light and dark. Nothing is English but the family's names; nothing is cut off. Fix each long label by wrapping or room first.
- [ ] **Step 3:** Switch each phone between 12- and 24-hour time and check every surface follows (design check 4). Switch German to English with the app open and check the app, widget and watch.
- [ ] **Step 4:** With one German and one English phone, send one ask and check each alert (design check 5), using simulator or emulator payloads.
- [ ] **Step 5:** Run the existing Maestro flows once in English. Failures already recorded in familyfi-mobile's pull request 378 are named as such, not hidden.
- [ ] **Step 6:** Show Nick the main screens in German. After his yes, run each repository's final checks and reviewers, and open the two pull requests.

## Needs Nick's own devices

Siri understanding spoken German, the Screen Time block screen on a real phone, and alerts through Apple and Google. The pull requests list these as unchecked.

## Done when

Design checks 3, 4, 5 and 8 pass in German for both apps, 9 and 10 still pass, and 11 passes on a release build of each. Then the stage is ported to each repository's `main`.
