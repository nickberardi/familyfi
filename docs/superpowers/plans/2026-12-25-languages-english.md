# Languages, Stage 2: Move the English Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every sentence a family reads in FamilyFi, FamilyFi Me, their watches and the web comes from familyfi's English files, with nothing changed on any screen.

**Architecture:** Code that reads an English label is first changed to read a code. Then each area's text moves into `src/i18n/en/<area>.json`, one pull request per area, and its shared functions take `words: Words` as their last argument. The apps' own text moves last, in the pull requests that also stop `words` having a default.

**Tech Stack:** TypeScript, i18next, Next.js 16, React Native, Swift, Kotlin, Vitest, Playwright, XCTest.

**Spec:** `docs/superpowers/specs/2026-12-25-languages-design.md`. Builds on `docs/superpowers/plans/2026-12-25-languages-foundation.md`.

**Size:** about 3,850 candidate strings in 187 files under `src/lib`, `src/ui`, `src/components` and `src/app` in familyfi, 175 in familyfi-mobile's `src` and 176 in FamilyFi Me's, plus about 500 in Swift and Kotlin. The counts include false finds such as colours.

**Not in this plan:** any German; 24-hour clocks; text the server writes (`src/server`, `src/app/api`), which is stage 3; Home Assistant, stage 5; store text, stage 7.

## Global Constraints

- Everything goes into `release/2.4` (familyfi, familyfi-mobile) and `release/1.4` (familyfi-mobile-me). Branches start from `origin/<that branch>`. Never merge; never push to a release branch.
- English output stays byte for byte what it is today. An expected string in an existing test or in `tests/fixtures/*.json` is never edited, only how the function is called.
- No API or database change. No version bump.
- **The move**, the same for each area:
  1. Add `src/i18n/en/<area>.json`, import it in `words.ts` and `tables.ts`, and name keys for where the text is used (`group.status.pausedUntil`).
  2. A constant table of words becomes a function of `Words` with the same name in camelCase (`HEADS_UP_WORDS` → `headsUpWords(words)`), or keeps its codes and holds `WordKey`s when code needs the list itself. No module calls `t` as it loads.
  3. A function that writes text takes `words: Words = ENGLISH` last. A component calls `useWords()` and passes it on.
  4. Whole sentences only: a line built from pieces gets one entry per form it can take. A placeholder may hold a name, number, time, length or list, or a complete time phrase from its own entry ("until 9 PM"); never a verb, an ending such as "s", or half a sentence. Facts joined by "·" may stay separate.
  5. Counts use `{{count}}` with `_one` and `_other`.
  6. Text a family typed is always a value, never part of a key.
  7. Add the finished file to `scripts/i18n/moved.json`.
- Product names, UniFi policy names (`policy-names.ts`), logs, diagnostics exports, `agent-prompt.ts`'s prompts and `mcp/` stay English and outside the files.
- `draft` German is not extended: an area German has not begun is not reported as missing.
- Each area's pull request carries this plan, and has `reviewer` and `design-reviewer` run on it. Screens do not change, so there are no mocks.
- familyfi tests run through `scripts/test.py run <path>`; the set `validate-change` selects runs once, at the end of each pull request.

## Review Focus

1. A family names a rule "Unblock" or a group "Household": buttons, badges and the navigation behave as for any other name. (Task 1)
2. Someone renamed or never had a suggested rule and opens setup again: no second copy is made of one that still has its name. (Task 1)
3. A count of 0, 1 and 2, in every sentence with a count: "0 devices", "1 device", "2 devices". (Tasks 4 to 9, one case each)
4. A name holding `{{count}}`, `&` or `%` in a phone alert or on a watch is shown as typed. (Tasks 10, 13)
5. The browser and server draw a page in different words, so it flickers on load. (Task 11)

## Files

| File | Holds |
| --- | --- |
| `src/i18n/en/<area>.json` | The English: `time`, `devices`, `groups`, `rules`, `child`, `settings`, `connect`, `setup`, `shell`, `alerts`, `countries`; the apps' own `phone`, `watch`, `siri`, `me`, `tv` |
| `src/i18n/words.ts` | `Words`, and until Task 11 `ENGLISH` |
| `src/i18n/english.ts` (Task 11) | `ENGLISH`, for tests and the server's logs |
| `src/i18n/areas.ts` (Task 11) | Which areas the web page needs |
| `scripts/i18n/check.mjs` | Also checks an app's own moved files, Swift and Kotlin |
| `native/familyfi-words/android/FFWords.kt` | Reading `familyfi_words.xml`, shared by Android modules and Wear |

## Pull requests

| PR | Tasks | Repository |
| --- | --- | --- |
| 1 | 1 to 3 | familyfi |
| 2 to 7 | one each of 4 to 9 | familyfi |
| 8 | 10, 11 | familyfi |
| 9 | 12, 13 | familyfi-mobile, pinned to PR 8, merged after it |
| 10 | 14 | familyfi-mobile-me, pinned to PR 8, merged after it |

Tasks 4 to 9 can be done in any order. Between PRs 1 and 8 the apps need no change, because `words` has a default and their pins do not move.

---

### Task 1: Code reads codes, not labels

**Files (familyfi):**
- Modify: `src/lib/{display,device-list,checkup,paired-app,group-actions,group-ask,group-card-status,group-schedule,nav,setup}.ts`, `src/ui/SetupHousehold.tsx`, `src/components/agents/ConnectAgentSheet.tsx`, `src/server/{spki,mcp-cloudflare-access}.ts`
- Test: `tests/unit/label-free-logic.test.ts` and the modules' own tests

**Interfaces:**
- Produces:
  - `type DeviceKind = "tv" | "phone" | "tablet" | "watch" | "computer" | "speaker" | "printer" | "console" | "network" | "unknown"` and `deviceKind(hostname: string | null): DeviceKind`; `deviceKindLabel` stays and reads it
  - `unblocks(action): boolean` in `group-actions.ts`, from the action's `run` (`unblock`, `unblockNow`, `pauseRule`); no field is added, so the vectors stay as they are
  - each group in `NAV` gains `id`, its title today in lower case (`"household"`); `navItems(id, counts)` and `navGroupBadge(id, counts, skip)` take it in place of the title
  - `SuggestedRule` gains `id: "childrensBedtime" | "teensBedtime" | "homework" | "dinner" | "schoolMornings"`; `suggestedRuleId(name: string): SuggestedRule["id"] | null`; `CreatedRules` is keyed by that id
  - `windowSign(name: string): "moon" | "book" | null` in `ask-alert.ts`, replacing `WINDOW_SIGNS`

- [ ] **Step 1: Write the failing tests**

```ts
expect(deviceKind("Kids iPad")).toBe("tablet");
expect(deviceKind(null)).toBe("unknown");
expect(unblocks(groupHeaderActions(pausedGroup, [], zone, now).action)).toBe(true);
// A family's own words never steer the code.
const named = { ...tvRule, name: "Unblock" };
expect(unblocks(groupHeaderActions(openGroup, [named], zone, now).action)).toBe(false);
expect(navItems("household", { setupSteps: 2 })[0]).toBe(SETUP_NAV_ITEM);
expect(suggestedRuleId("Children’s bedtime")).toBe("childrensBedtime");
expect(suggestedRuleId("Sam's bedtime")).toBeNull();
expect(existingSuggestedRules([{ id: "r1", name: "Homework" }])).toEqual({ homework: { id: "r1", groupIds: [] } });
```

- [ ] **Step 2: Run them:** `scripts/test.py run tests/unit/label-free-logic.test.ts`. Expected: FAIL.
- [ ] **Step 3: Replace every comparison:**

| Where | Now reads | Then reads |
| --- | --- | --- |
| `device-list.ts` `NOT_A_COMPUTER`, `paired-app.ts` `PHONE_KINDS`, `checkup.ts` about 298 | `deviceKindLabel` | `deviceKind` |
| `group-ask.ts` about 121, `group-card-status.ts` about 46 | `action.label` | `unblocks(action)` |
| `group-schedule.ts` about 138 | `days === "Every day"` | whether the window has all seven days |
| `nav.ts` about 125 to 133, `SetupHousehold.tsx` about 65 | the title or label | the group's or row's `id` |
| `setup.ts` about 341 | names as keys | `suggestedRuleId` |
| `ConnectAgentSheet.tsx` about 34 | the default name "AI assistant" | whether the person edited it |
| `spki.ts` about 86, `mcp-cloudflare-access.ts` about 211 | an error's message | the error's `code`, added where it is thrown |

- [ ] **Step 4: Find the rest.** Search `src` for `===`, `!==`, `.has(`, `.includes(`, `switch` and object keys against a string with a capital letter or space; fix each that compares text a family reads, and list what was found in the pull request.
- [ ] **Step 5: Run** the new test, the changed modules' tests and `scripts/test.py check typecheck`. Expected: PASS with no expected string edited.
- [ ] **Step 6: Commit** "Read codes instead of labels"

### Task 2: The check knows what is not text

**Files (familyfi):**
- Modify: `scripts/i18n/check.mjs`, `src/i18n/words.ts`
- Test: `tests/unit/i18n-check.test.ts`

**Interfaces:**
- Produces: `check.mjs --root <app folder> --moved <file>` checks an app's own files: `.ts`, `.tsx`, `.swift`, `.kt`. Exit 1 lists `file:line: literal text "…"`.

- [ ] **Step 1: Write failing tests** for each rule:

| Source | Reported? |
| --- | --- |
| `<Text>Save &amp; close</Text>` | Yes, as "Save & close" |
| `<Text>&middot;</Text>`, `"—"`, `"…"` | No: no letters once decoded |
| `throw new Error("no runner")`, `console.warn("…")` | No: for developers |
| `throw new ApiError(400, "x", "Pick a day.")` | Yes |
| `"rgba(0, 0, 0, 0.1)"`, `className="flex gap-2"`, `"ui-monospace, Menlo"` in a `style` or `fontFamily` | No |
| any line ending `// not shown: <reason>` | No; without a reason, reported |
| Swift `Text("Blocked")`, Kotlin `"No end time"` | Yes |
| Swift `FFWords.text("watch.blocked")`, `UserDefaults.standard.string(forKey: "lastGroup")`, `Logger(…)` calls | No |

Also: a blank entry in `de` whose key English lacks is reported as "not in English"; `{{ context }}` and `{{- count }}` are read as `context` and `count`; `--accept de lengths.hours_one` says to name `lengths.hours`; `--accept` writes nothing when any file is malformed; `createWords("", table)` and `createWords("*", table)` give English; `lengthText(0)` is `"0 minutes"`.

- [ ] **Step 2: Run them.** Expected: FAIL. If `lengthText(0)` gives something else today, pin what it gives.
- [ ] **Step 3: Implement.** TypeScript through the parser already used; Swift and Kotlin by reading string literals line by line, skipping comments, since neither compiler is present in familyfi's CI.
- [ ] **Step 4: Run** `scripts/test.py run tests/unit/i18n-check.test.ts` and `pnpm run i18n:check`. Expected: PASS.
- [ ] **Step 5: Commit** "Check app files for text outside the language files"

### Task 3: Times, days and lists

**Files (familyfi):**
- Create: `src/i18n/en/time.json`, `src/i18n/format.ts`
- Modify: `src/i18n/words.ts`, `src/i18n/WordsProvider.tsx`, `src/lib/{clock,display,rule-windows,schedule,sync-copy,upstream,display-vectors}.ts`, `src/components/ui/DayPicker.tsx`, every other caller of `Intl` or `localeCompare` that shows text
- Test: `tests/unit/i18n-format.test.ts`, `tests/unit/display-vectors.test.ts`

**Interfaces:**
- Produces:
  - `Words` gains `hour12: boolean`; `createWords(locale, table, hour12 = true)`; `WordsProvider` takes `hour12` and makes `Words` again when it changes
  - in `format.ts`: `dateLocale(words): string` (`"en-US"` for every English locale, otherwise `words.locale`), `weekdayName(day: number, width: "short" | "long", words): string`, `listText(items: readonly string[], words): string` ("A", "A and B", "A, B and C"), `compareNames(words): (a: string, b: string) => number`
  - `formatClock(date, timezone, words = ENGLISH)`, `formatHhmm(value, words = ENGLISH)`, `zonedFormat(options, timezone, words = ENGLISH)`, `daysLabel(days, words = ENGLISH)`, `windowTimes(start, end, words = ENGLISH)`, `relativeDayLabel(instant, timezone, now, words = ENGLISH)`
  - `RUNNERS: Record<string, (input, words: Words) => unknown>` and `replay(vector, skip?, words = ENGLISH)`

- [ ] **Step 1: Write the failing test**

```ts
const day24 = createWords("en", table, false);
expect(formatHhmm("20:00")).toBe("8 PM");
expect(formatHhmm("20:00", day24)).toBe("20:00");
expect(formatHhmm("07:05", day24)).toBe("07:05");
expect(formatClock(new Date("2026-12-26T05:00:00Z"), "America/New_York", day24)).toBe("00:00"); // never 24:00
expect(daysLabel([1, 2, 3, 4, 5])).toBe("Mon–Fri");
expect(listText(["Video", "Gaming", "Social"], ENGLISH)).toBe("Video, Gaming and Social");
// What a British browser sees does not change in this stage.
expect(dateLocale(createWords("en-GB", table))).toBe("en-US");
// Reading a clock never depends on the language shown.
expect(zonedParts(instant, "Europe/Berlin")).toEqual(zonedPartsBefore);
```

`zonedPartsBefore` is a literal object of the values the function gives today for a winter and a summer instant.

- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement.** `zonedParts` keeps its own fixed `en-US` format and its own private weekday list. Cache formats by locale, `hour12`, options and zone. Names are compared with `localeCompare(b, dateLocale(words))`.
- [ ] **Step 4: Run** the test, `display-vectors.test.ts` with its fixture untouched, and the callers' tests. Expected: PASS.
- [ ] **Step 5: Commit** "Write times, days and lists from Words", then open PR 1.

`scripts/i18n/check.mjs` misses a lone lowercase word outside a template ("today", "and"), so Tasks 4 to 9 also look for those by eye.

### Task 4: Move `devices` and `groups`

One pull request.

**Files (familyfi):** `src/lib/{display,device-list,device-detail,device-assign,device-presence,device-writes,group-actions,group-card-status,group-ask,group-form,group-page,group-pause-sheet,group-resolver,group-schedule,group-writes,block-switch,pause-sheet,pause-ending,family-next,card-menu,day-timeline}.ts`, the device, group, card, pause, ask and timeline components in `src/ui` and `src/components`, and the pages `(app)/page.tsx`, `(app)/devices` and `(app)/groups`.

**Own cases:** `cardStateLabel` and `groupStatusParts` have an entry for each of paused, blocked, allowed and online, with and without a time and with and without who did it; `cardNoteLine` has its "No devices · assign one so its rules apply" entry; `groupStatusParts` returns the same `line` as today for every vector.

Also: `device-list.ts`'s sorters (about 46, 62, 80 and 256) pass `words`; `pause-sheet.ts` about 283 stops telling the no-end option by its shown note, with a marker the vectors don't see or the same `words` on both sides; joins such as "A, B and C" use `listText`; the hour ticks ("12 AM", "Noon") are written from `words`.

- [ ] **Step 1: Write the failing test** `tests/unit/words-<area>.test.ts`: the task's own cases below, a 0, 1 and 2 case for one sentence with a count, and a name typed as `{{count}} & 50%`.
- [ ] **Step 2: Add the area's files to `moved.json`** and run `pnpm run i18n:check`. Expected: FAIL, listing every sentence left to move. This list is the work.
- [ ] **Step 3: Do the move** until the check passes.
- [ ] **Step 4: Run** the area's unit tests, `display-vectors.test.ts`, the browser specs that open its screens, and the type check. Expected: PASS with no expected string edited.
- [ ] **Step 5: Commit** "Move the <area> text into the language files" and open the pull request.

**After Task 4 (from the independent design review of 2026-12-25).** These bind Tasks 5 to 9 as well:

- The values of each entry are typed from the English files: `t` without a value or a count its sentence needs fails the type check, and throws in tests and development.
- A function has no `= ENGLISH` default once its area has moved. Its callers pass `words`; server code that writes English on purpose passes `ENGLISH`. The first such commit covers `src/i18n`'s own users, `devices` and `groups`; each later task does its own area. Task 11 removes only what is left.
- Code that only works something out (`limitedGroupIds`, `internetOff`) does not call code that writes sentences, and takes no `words`.
- In Task 11, `useWords()` throws outside a provider.
- Before each push, the unit suite also runs with `--timezone Pacific/Kiritimati`, as CI does.

### Task 5: Move `rules`

One pull request.

**Files (familyfi):** `src/lib/{rules,rule-list,rule-editor,rule-catalog,rule-actions,rule-writes,rule-windows,schedule,app-controls,filter-sheet,countries-editor,lock-dns,internet-zone,category-marks,encrypted-dns}.ts` and the rule, category, filter, country and Lock DNS components and pages. `src/lib/countries.ts` keeps its codes; its 251 names go to `countries.json`, keyed by code.

**Own cases:** built-in rules are named from `builtIn` through `builtInRuleName(builtIn, words)`, even when the stored name differs; the one-tap presets in `rules.ts` save the name they show; countries sort with `compareNames`.

Also: `namesList` and `countriesSummary` callers in `rules.ts` (about 330) and `countries-editor.ts` (about 69, 83, 87) pass `words`; the preset labels in `rules.ts` and `RULE_BAR_TICKS` are written from `words`.

- [ ] **Step 1: Write the failing test** `tests/unit/words-<area>.test.ts`: the task's own cases below, a 0, 1 and 2 case for one sentence with a count, and a name typed as `{{count}} & 50%`.
- [ ] **Step 2: Add the area's files to `moved.json`** and run `pnpm run i18n:check`. Expected: FAIL, listing every sentence left to move. This list is the work.
- [ ] **Step 3: Do the move** until the check passes.
- [ ] **Step 4: Run** the area's unit tests, `display-vectors.test.ts`, the browser specs that open its screens, and the type check. Expected: PASS with no expected string edited.
- [ ] **Step 5: Commit** "Move the <area> text into the language files" and open the pull request.

### Task 6: Move `child`

One pull request.

**Files (familyfi):** `src/lib/{child-day,heads-up,me-protection,screen-time-profiles,watch-app-copy,watch,house-copy,house-area,house-radius,companion-setup,tv-pairing}.ts` and the Screen Time, FamilyFi Me phone and house components. FamilyFi Me reads these, so its imports in `tests/unit/shared-code.test.ts` (its repository) must still exist under the same module paths.

**Own cases:** the three voices become `phoneVoice(words)`, `internetVoice(words)`, `thingVoice(words)`, with each sentence written whole for each voice; `lateTitle` and the widget's one-line words each have their own entry, not "name" + "starts in".

- [ ] **Step 1: Write the failing test** `tests/unit/words-<area>.test.ts`: the task's own cases below, a 0, 1 and 2 case for one sentence with a count, and a name typed as `{{count}} & 50%`.
- [ ] **Step 2: Add the area's files to `moved.json`** and run `pnpm run i18n:check`. Expected: FAIL, listing every sentence left to move. This list is the work.
- [ ] **Step 3: Do the move** until the check passes.
- [ ] **Step 4: Run** the area's unit tests, `display-vectors.test.ts`, the browser specs that open its screens, and the type check. Expected: PASS with no expected string edited.
- [ ] **Step 5: Commit** "Move the <area> text into the language files" and open the pull request.

### Task 7: Move `settings`

One pull request.

**Files (familyfi):** `src/lib/{settings-copy,settings-writes,update-copy,update-writes,update-track,backup-copy,diagnostics-copy,sync-copy,sync-writes,checkup,upstream,upstream-writes,upstream-domains,unifi-host}.ts` and the Settings, Sync, Checkup, Update, Backup, Diagnostics and Categories components and pages.

**Own cases:** a Checkup finding is written from its `key` and values; a downloaded diagnostics file is unchanged; `SYNC_FAILURE` and other text the server saves stays where it is, marked `// not shown: written by the server, stage 3`.

Also: `checkup.ts`'s `namesList` callers pass `words`; `sync-copy.ts`'s and Checkup's "A and B and C" keeps today's form through its own entry; `DiagnosticsCards.tsx` finds the failed figure by a marker, not its place.

- [ ] **Step 1: Write the failing test** `tests/unit/words-<area>.test.ts`: the task's own cases below, a 0, 1 and 2 case for one sentence with a count, and a name typed as `{{count}} & 50%`.
- [ ] **Step 2: Add the area's files to `moved.json`** and run `pnpm run i18n:check`. Expected: FAIL, listing every sentence left to move. This list is the work.
- [ ] **Step 3: Do the move** until the check passes.
- [ ] **Step 4: Run** the area's unit tests, `display-vectors.test.ts`, the browser specs that open its screens, and the type check. Expected: PASS with no expected string edited.
- [ ] **Step 5: Commit** "Move the <area> text into the language files" and open the pull request.

### Task 8: Move `connect`

One pull request.

**Files (familyfi):** `src/lib/{connection-ways,connection-routes,connection-hops,pair-device,paired-app,pairing-code,companion-pairing,companion-session,companion-trust,companion-request,api-client,home-assistant,alert-registration}.ts`, and the Remote Access, Pair Device, agents, Home Assistant and route components and pages.

**Own cases:** `apiErrorOf(body, status, words)` writes "Request failed." from an entry; text an agent reads or that is pasted into one stays English; an address or code inside a sentence is a value.

Also: `companion-pairing.ts` about 96 compares a message with shown text: keep a code beside it. A browser case checks that switching where the agent runs swaps its default name and keeps a typed one.

- [ ] **Step 1: Write the failing test** `tests/unit/words-<area>.test.ts`: the task's own cases below, a 0, 1 and 2 case for one sentence with a count, and a name typed as `{{count}} & 50%`.
- [ ] **Step 2: Add the area's files to `moved.json`** and run `pnpm run i18n:check`. Expected: FAIL, listing every sentence left to move. This list is the work.
- [ ] **Step 3: Do the move** until the check passes.
- [ ] **Step 4: Run** the area's unit tests, `display-vectors.test.ts`, the browser specs that open its screens, and the type check. Expected: PASS with no expected string edited.
- [ ] **Step 5: Commit** "Move the <area> text into the language files" and open the pull request.

### Task 9: Move `setup`, `shell` and `alerts`

One pull request.

**Files (familyfi):** `src/lib/{setup,setup-steps,nav,sign-in,alert-copy,ask-alert,release-notes,leave-guard,demo}.ts`, `src/app/layout.tsx` and each page's title, sign-in, setup, the navigation, About, dialogs, and everything the check still finds under `src/ui`, `src/components` and `src/app` outside `api`.

**Own cases:** page titles come from `generateMetadata`; `alertText(kind, data, words)` matches `alert-vectors.json`; setup saves suggested rules under the names it shows; after this task `moved.json` holds every file in those folders and `src/lib` that has text, and a test fails when a new `.ts` or `.tsx` file with text there is not listed.

- [ ] **Step 1: Write the failing test** `tests/unit/words-<area>.test.ts`: the task's own cases below, a 0, 1 and 2 case for one sentence with a count, and a name typed as `{{count}} & 50%`.
- [ ] **Step 2: Add the area's files to `moved.json`** and run `pnpm run i18n:check`. Expected: FAIL, listing every sentence left to move. This list is the work.
- [ ] **Step 3: Do the move** until the check passes.
- [ ] **Step 4: Run** the area's unit tests, `display-vectors.test.ts`, the browser specs that open its screens, and the type check. Expected: PASS with no expected string edited.
- [ ] **Step 5: Commit** "Move the <area> text into the language files" and open the pull request.

### Task 10: The apps' own text and the native reader

**Files (familyfi):**
- Create: `src/i18n/en/{phone,watch,siri,me,tv}.json`, `native/familyfi-words/android/FFWords.kt`
- Modify: `native/i18n.json`, `native/familyfi-words/apple/FFWords.swift`, `native/familyfi-alerts/apple-extension/AlertText.swift`, `native/familyfi-alerts/android/**/AlertOpener.kt`, `native/familyfi-watch-session/apple/FFDeviceClient.swift` and its Android `DeviceClient.kt`, and any other file under `native` the check finds
- Test: `tests/unit/i18n-render.test.ts`

**Interfaces:**
- Produces:
  - Kotlin `object FFWords { fun text(context: Context, key: String, vararg values: Any): String }`; a value that is a count picks the plural
  - `phone` for familyfi-mobile's screens, `watch` for text both parent watches and phone controls write, `siri` for its actions, `me` for FamilyFi Me's screens, shield, widget and watches, `tv` for its TV app

- [ ] **Step 1:** Write the five files from the apps' code at `origin/release/2.4` and `origin/release/1.4`. A sentence that already exists in a shared area is used from there, not added again.
- [ ] **Step 2:** Write a failing render test: every key read in familyfi's own Swift and Kotlin is in the areas `native/i18n.json` gives that module, and the names `{{count}}`, `50% & <b>` and `'` survive in both formats.
- [ ] **Step 3:** Implement the Kotlin reader, move the native text to `FFWords.text`, and run `pnpm run i18n`.
- [ ] **Step 4:** Run the test and `pnpm run i18n:check`. Expected: PASS. The Swift and Kotlin are built and replayed against the vectors in Task 13.
- [ ] **Step 5: Commit** "Add the apps' own text and Android's reader"

### Task 11: No default, and only the text a page needs

**Files (familyfi):**
- Create: `src/i18n/english.ts`, `src/i18n/areas.ts`
- Modify: `src/i18n/{words,tables,WordsProvider}.ts*`, `src/app/layout.tsx`, every `words: Words = ENGLISH`
- Test: `tests/unit/i18n-words.test.ts`, `tests/browser/language.spec.ts`

**Interfaces:**
- Produces: `words: Words` required everywhere; `ENGLISH` exported only from `english.ts`; `words.ts` imports the English files as types only; `WEB_AREAS: readonly Area[]`; `tableFor(locale, areas?: readonly Area[])`

- [ ] **Step 1: Write the failing tests:** `tableFor("en", ["time"])` holds only `time`; an ESLint rule stops `src/lib`, `src/ui` and `src/components` importing `english.ts`; in the browser, Family, Rules, Settings and Setup load with no hydration message in the console in an English and in a German development browser.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Remove the default and pass `words` where the type check complains. The page sends `tableFor(locale, WEB_AREAS)`. Record the page's compressed size before and after in the pull request; if the text adds more than 100 KB, split `WEB_AREAS` by page group before opening it.
- [ ] **Step 4: Run** the full set `validate-change` selects. Expected: PASS.
- [ ] **Step 5: Commit** "Require Words everywhere" and open PR 8.

### Task 12: FamilyFi's phone screens (familyfi-mobile)

**Files:** `vendor/familyfi` (pinned to PR 8's branch, then `release/2.4`), every file in `src` with text, `src/navigation/pages.ts`, `src/components/MoreList.tsx`, `scripts/i18n/moved.json` (new), `package.json`, CI

The navigation groups now have ids: in `src/app/(tabs)/_layout.tsx`, `navGroupBadge("Network", …)` and `navGroupBadge("System", …)` become `"network"` and `"system"`, or both tab badges read 0.

- [ ] **Step 1:** Add `scripts/i18n/moved.json` with every file in `src` that has text, and `"i18n:check": "node vendor/familyfi/scripts/i18n/check.mjs --root . --moved scripts/i18n/moved.json"`, run in CI. Expected: FAIL, listing the text.
- [ ] **Step 2:** Make `SECTIONS` in `pages.ts` codes (`"network"`, `"pairing"`, `"device"`, `"system"`), with `sectionTitle(section, words)` writing each title, and change the tests against `"Device"` there and `"System"` in `MoreList.tsx` (about 53). Test: each section holds the pages it holds today.
- [ ] **Step 3:** Move the text to `phone` keys and pass `words` to every shared function. The app's `Words` are made once, from `appLocale`, with `hour12` true.
- [ ] **Step 4:** Run `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm run i18n:check`. Expected: PASS.
- [ ] **Step 5: Commit** "Read the phone's screens from the language files"

### Task 13: FamilyFi's watches, controls and Siri (familyfi-mobile)

**Files:** `i18n.json`, `targets/{watch,watch-widget,pause-activity,intents,notification-service,ask-alert,wear}`, `modules/familyfi-app-controls`, `modules/familyfi-pause-activity`, `tests/watch`, `tests/unit/i18n-native.test.ts`

- [ ] **Step 1:** Extend `i18n-native.test.ts`: every key passed to `FFWords.text` in a target is in the areas `i18n.json` gives it. Add every Swift and Kotlin file with text to `moved.json`. Expected: FAIL.
- [ ] **Step 2:** Give `ask-alert`, `wear` and the app-controls module their catalogs, link `FFWords` into each, and move the text. `AskCard.swift` and `Display.swift` use the `lengths` keys for the lengths they still write themselves. App Intent titles and descriptions become `LocalizedStringResource("siri.block.title", table: "FamilyFiWords")`. Siri's spoken phrases stay in Swift until stage 4.
- [ ] **Step 3:** Run `pnpm test:watch`, Wear's unit tests and the on-device vectors with the fixtures untouched. Expected: PASS. Add to the Swift and Kotlin alert tests a child named `{{count}} & 50%`.
- [ ] **Step 4:** Build and open the iPhone app with its Watch, and the Android app with Wear, once. Check the Family screen, a widget, the countdown, a Quick Settings tile and an ask alert show words, never a key.
- [ ] **Step 5: Commit** "Read the watches, controls and Siri from the language files" and open PR 9.

### Task 14: FamilyFi Me (familyfi-mobile-me)

**Files:** `vendor/familyfi`, `package.json` (`i18next` 27.2.16, `@formatjs/intl-pluralrules` 8.0.0, `expo-localization`), `src/i18n/{app-words.ts,me-tables.ts,Words.tsx}`, `i18n.json`, `scripts/i18n/moved.json`, every file in `src`, `targets` and `modules` with text, `tests/unit/shared-code.test.ts`

**Interfaces:** Produces `meTable(locale: string): Table`, which imports only `time`, `lengths`, `child`, `alerts`, `connect`, `me` and `tv`, and `useWords()` from familyfi's provider.

- [ ] **Step 1:** Write failing tests: `shared-code.test.ts` lists the new familyfi modules and none of `settings`, `rules`, `setup` or `countries`; the plural rules load before i18next, as in familyfi-mobile's `app-words.ts`; `i18n:check` passes.
- [ ] **Step 2:** Move the text: `src` to `me` and `tv`; the shield, widget, complications and Wear to `FFWords`. `tv-day.ts` takes `words` where it takes `now`. Install with the repository's own pnpm version.
- [ ] **Step 3:** Text the phone writes for the watch, widget and shield is still written by the phone.
- [ ] **Step 4:** Run the repository's tests, lint and type check, then build and open the iPhone, Android and TV apps once and check the day, a block, the widget and the TV's screens show words, never a key.
- [ ] **Step 5: Commit** "Read FamilyFi Me's text from the language files" and open PR 10.

## Done when

- `moved.json` in all three repositories holds every file with text, and all three checks pass in CI.
- Every existing test and vector passes with its expected strings untouched (design check 9).
- Adding an English sentence straight into a component fails the check (part of design check 12).
- The released apps work with this server and this server's apps with the released one: nothing in the API changed (design check 10).
- A public build is English everywhere (design check 11).

Then this stage is ported to `main`, one pull request per area again, because `main` adds routines, device blocks and filters whose text also has to move. It is planned from `main`'s code once PR 10 has merged.
