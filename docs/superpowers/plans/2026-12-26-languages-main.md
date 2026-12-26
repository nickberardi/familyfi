# Languages, Port of Stage 2 to Main Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On `main` in familyfi, familyfi-mobile and familyfi-mobile-me, every sentence a family reads comes from familyfi's English files, `main`'s own new text included, with nothing changed on any screen.

**Architecture:** The finished work on the production lines is carried in ranges that match its reviewed pull requests, each as a three-way merge onto `main` committed as ordinary commits. `main`'s behaviour and wording win every conflict; the release line gives the way text is read. Each range is followed by a commit that moves the text only `main` has.

**Tech Stack:** as in stage 2: TypeScript, i18next 27.2.16, Next.js 16, React Native, Swift, Kotlin, Vitest, Playwright, XCTest.

**Spec:** `docs/superpowers/specs/2026-12-25-languages-design.md` ("Reaching main"). **The move's rules:** `docs/superpowers/plans/2026-12-25-languages-english.md`, "The move" and "After Task 4"; they bind here too.

**Measured on 2026-12-26** at familyfi `170a03c6`, familyfi-mobile `0be477a`, familyfi-mobile-me `43fca35`. Measure again at the start of each task.

**Not in this plan:** stage 3 (German, server errors); text the server writes; any wording, API or database change.

## How the work is carried, and why

| Way | Verdict |
| --- | --- |
| Replay the 72 commits | No. Commits on the release line touch the 80 conflicting files 221 times, so the same functions would be resolved again and again, through states that never ship on `main`. |
| One merge | No. `main` allows only rebase and squash merging, so a merge commit can't land. As one squash it is 425 files and 23,600 added lines, with 247 conflicts in 74 files hidden among them (lock file left out), for one person to review. |
| Copy the finished files area by area | No. `main` changed 454 files since the common point. Copying drops its work in files where git reports no conflict. |
| **Three-way merge by range, one or two areas a pull request** | **Yes.** Git carries what didn't collide, and each pull request holds only its area's conflicts. The release line really was in each end state, tested. |

One pull request per area stays, with one change: `settings` and `connect` go together, since they conflict in only 6 files. Trial of the ranges, in order:

| PR | Range on `release/2.4` | Holds | Files | Conflicts: files, hunks |
| --- | --- | --- | ---: | --- |
| 1 | `2b8c1083..ed93bd9d` | Foundation, codes, the check, times | 51 + 107 | 7 + 26, 61 |
| 2 | `ed93bd9d..42cd3bae` | `devices`, `groups` | 134 | 34, 83 |
| 3 | `42cd3bae..3418de04` | `rules`, `countries` | 74 | 22, 68 |
| 4 | `3418de04..33e43d49` | `child` | 38 | 11, 52 |
| 5 | `33e43d49..125572f8` | `settings`, `connect` | 78 + 84 | 2 + 4, 9 |
| 6 | `125572f8..65b86e2f` | `setup`, `shell`, `alerts` | 83 | 14, 29 |
| 7 | `65b86e2f..9b153e2a` | The apps' own text, no default | 150 | 11, 21 |

Later rows are an upper estimate: the trial kept `main`'s side of every earlier conflict, so some collide again.

**What git does not report.** The type check on a trial merge also failed in files without a conflict: `main`'s new files call functions that now need `words`, and `cardNoteLine`, `groupHeaderActions` and `alertText` gained an optional last argument on `main` where the release line added `words`. The type check and `i18n:check`, not the list of conflicts, say when a range is finished.

## Global Constraints

- Branches start from `origin/main` and pull requests go to `main`. Never merge directly, never push to `main`. `main`'s `AGENTS.md` forbids turning on auto-merge; on 2026-12-26 Nick made an exception for these nine pull requests: auto-merge with rebase, once the reviewers report nothing blocking and every thread is answered.
- The source is frozen at familyfi `9b153e2a`, familyfi-mobile `23a845a` and familyfi-mobile-me `d89dde9` (pull request 152, merged into `release/1.4` as `2ce5dfd` with the same tree). Stage 3 commits on `release/2.4` are never carried here.
- English stays byte for byte what it is on `main`, not what it is on 2.4. No expected string in a test or in `tests/fixtures/*.json` on `main` is edited, nor `routine-vectors.json`.
- **When the two sides differ:** `main`'s behaviour, routes, bodies, conditions and wording; the release line's keys, `words` and codes. A sentence in the same place keeps its 2.4 key with `main`'s English, even where the key says `Paused`, so stage 3's German is matched by key and its fingerprint marks it out of date. A sentence that needs other values, or says something else, gets a new key.
- An entry nothing on `main` reads is removed, not kept for 2.4.
- `words` is last, with no default once an area has moved. An optional argument before it becomes required (`null`, `undefined` or `[]` passed on purpose).
- Whole sentences, one entry per form, counts with `_one` and `_other`, a family's names always values. Text the server writes passes `ENGLISH`.
- No API, database, `x-min-*`, version, `AGENTS.md`, agent or skill change.
- Between PR 2 and PR 7 an app on `main` can't move its familyfi pin without adopting `words` for the areas already moved. Ordinary app work goes on at today's pins; an urgent re-pin adopts what it meets.
- Each pull request carries this plan, and has `reviewer` and `design-reviewer` run on it. Screens do not change, so there are no mocks.
- One pull request is open at a time. The next is prepared on top of it and moved with `git rebase --onto origin/main <old base>` once it merges.

## Not carried

| Commit | Why |
| --- | --- |
| familyfi `41ff6059` mysql2 3.25.0 | On `main` as `cce1e594`; keep `main`'s `package.json` lines and `next` 16.5.3 |
| familyfi `a875613e`, `2b8c1083` and older 2.4-only commits | Version 2.4.1, and a design note already on `main` as `aed83582`; before the range |
| familyfi-mobile `af6da9d` Expo SDK 58 patches | On `main` as `93a11fc` |
| familyfi-mobile `df08953` and the four alert-sound commits before it | 2.4's own release work; before the range |
| familyfi-mobile, the `AGENTS.md`, `re-pin` and `validate-change` edits in `712f08a` | Agent instructions need Nick's own yes |
| familyfi-mobile-me `2249057` and older | On `main` as `e9a07a5`, or 1.4's own release work |

`197749b` and `f29953d` in familyfi-mobile (a release refuses leftover files in `vendor/familyfi`) are not on `main` and are carried: they stop a draft German file from shipping.

## Conflicts that need a decision

Everything else is "`main`'s logic, the release line's `words`".

| # | Where | Decision |
| --- | --- | --- |
| 1 | `child-day.ts`, `heads-up.ts`, `ask-alert.ts`, `alert-copy.ts`: 2.4 says "paused, unpause" on a child's phone, `main` says "blocked, unblock" | `main`'s English under 2.4's keys. A pause's name in `heads-up.ts` stays a marker that is never shown |
| 2 | `group-card-status.ts`: `blocked` is the badge on 2.4, `blockSwitch(…).on` on `main` | `main`'s; `unblock` is read with `unblocks(action)` |
| 3 | `group-ask.ts` (about 130) still compares `action.label` with "Unblock" on `main` | `unblocks(action)`. `main`'s run codes are the same three |
| 4 | `setup.ts`: suggestions are `kind: "filter"` with `filterValues` on `main`, `targetIds` on 2.4 | `main`'s data, 2.4's `id` and entry keys |
| 5 | `group-writes.ts`, `rule-actions.ts`: 2.4 words `allow`, `disallow` and `decline`, whose routes API 3.0.0 removed | Drop those branches and their entries |
| 6 | `groupHeaderActions(…, devices = [])`, `cardNoteLine(…, devices?, now?, badgeOf?)`, `alertText(kind, data, phone?)` | `words` last, after them. The "1 blocked, 2 unblocked" counts are independent facts and get their own entries |
| 7 | `possessive(name)` in `device-actions.ts` writes "Cassie’s" or "Games’" into nine sentences | No ending as a value. Each sentence has two entries, the second for a name ending in s, chosen by `endsInS(name)`; both take `name` |
| 8 | `minutesText` and `lengthText`: `src/lib/lengths.ts` on 2.4, `alert-copy.ts` on `main` | `lengths.ts` |
| 9 | `WEEKDAY_NAMES` in `clock.ts`, read by `alert-copy`, `routine-status` and `upstream` | Removed; `weekdayName(day, "long", words)` |
| 10 | `yesLifts`, `untilText`, `yesText`, `routineChangeText` and `lastGot` build sentences from pieces | One entry per whole sentence. `untilText` may return a complete time phrase as a value |
| 11 | `rule-editor.ts`: "Apps", "Categories" and "Websites" cards on 2.4, one Filter form with plugin names on `main` | `main`'s form; the lines split around a service's name become whole entries with `{{service}}` |
| 12 | Deleted on `main`, changed on 2.4: `SignOutButton.tsx`, `CatalogPicker.tsx`, `GroupResolverCard.tsx`; also `categoryRuleWhen`, `accessLabel`, `roleTag`, `internetDayBands` | Stay deleted, with their entries, tests and lines in `moved.json` |
| 13 | `docs/design.md`: 17 changed lines on 2.4, most now in `docs/design/*.md` on `main` | Rename the constants where the text lives now; `design-docs.test.ts` checks the names |
| 14 | familyfi-mobile `targets/watch/{WatchModel,Display,FamilyFiWatchApp}.swift`: `main` rebuilt the Watch in pages | `main`'s structure; 2.4's `ActionMessage` and `GroupCountdown` go unless `main` still needs them |
| 15 | familyfi-mobile `familyfi-app-picker/index.ts`: `main` gives up Screen Time access, 2.4 asks for it | `main`'s; the new sentence replaces `phone.appPickerNotAllowed` |
| 16 | familyfi-mobile-me: `main` deleted `follow-house.ts`, `house-areas.ts`, `shield-plan.ts` and Always location | Stay deleted; don't add `expo-task-manager` or `permissionLocationAlways` |

## Text only `main` has

About 213 sentences in familyfi, 60 in familyfi-mobile and 54 in familyfi-mobile-me differ from the line before languages. Files new to `main`:

| File | Area | PR |
| --- | --- | --- |
| `src/lib/device-actions.ts`, `src/lib/device-block-writes.ts`, `src/ui/DeviceBlockButton.tsx` | `devices` | 2 |
| `src/lib/device-overrides.ts`, `src/components/DeviceBlockSheet.tsx` | No text; the second passes `words` | 2 |
| `src/lib/filter-items.ts` | Codes only: `// not shown: an item's id` | 3 |
| `src/lib/routine-status.ts` | `child` | 4 |
| `src/lib/routine-pattern.ts`, `routine-push.ts`, `routine-vectors.json` | No text | – |
| `src/lib/filter-plugin-copy.ts`, `src/components/ContentFiltering.tsx`, `settings/content-filtering/{page,switch/page}.tsx` | `settings`; service names are products and stay | 5 |
| `src/ui/TvCheckCard.tsx` | `connect` | 5 |

New text in files both have:

| Area | Files, with the number of new sentences |
| --- | --- |
| `groups`, `devices` (2) | `group-ask` 6, `group-writes` 5, `display` 2, `group-actions` 1, `GroupDevicesCard` 1, `DeviceDetailContent` 1 |
| `rules` (3) | `rule-editor` 37, `rules` 2, `rule-actions` 1, `RuleEditorForm` 1, `policy-names` 1 (not shown) |
| `child` (4) | `screen-time-profiles` 40, `child-day` 11, `heads-up` 9, `watch-app-copy` 5 |
| `connect` (5) | `pair-device` 8 |
| `alerts` (6) | `alert-copy` 33, `ask-alert` 4, and in 7 `AlertText.swift` 29, `AlertOpener.kt` 27 |
| familyfi-mobile: `watch`, `groups`, `alerts`, `phone` | New: `targets/watch/{AskCard,GroupAsk,AskNotice,WatchFamilyPages,WatchGroupPage}.swift`, `targets/watch-widget/GroupWidget.swift`, `src/app/device-pause/[mac].tsx`, `src/components/form/toggle-state.ts`. Changed: `Display.swift`, `FamilyNext.swift`, `ApiCompat.swift`, `FamilyAPI.swift`, Wear's `core/Display.kt`, the app picker |
| familyfi-mobile-me: `me`, `tv`, `child` | New: `targets/watch-widget/Spot.swift`, `RoutineApply.swift` and `RoutineState.swift` (in `targets/_shared` and the Screen Time module), `src/child/server-version.ts`; `routine-handover.ts` is a log. Changed: `src/tv/tv-day.ts` 12, `src/setup/copy.ts`, `about`, `paused-icon`, `AskForm`, `Unreachable`, the Watch app; new notes in `NotificationService.swift`, `FamilyfiScreenTimeModule.swift` and the monitor are logs |

## Review Focus

1. A sentence that reads as 2.4 had it ("Your apps are paused") on a child's phone, watch, alert or TV. (Tasks 3 to 9)
2. A device blocked on its own: its button, sheet, note and undo act on that device, with the names Cassie, Games and `{{count}} & 50%`. (Task 3)
3. A phone alert says when a yes ends, today, tomorrow, by weekday and with no end, on iPhone and Android alike. (Tasks 7, 8)
4. An answer, block or resume still goes to an API 3.0.0 address with 3.0.0's body. (Tasks 3, 4, 9)
5. The child's phone applies the same routine as before: no routine code or vector changes. (Tasks 5, 10)

## Files, generated and shared

| File | Rule |
| --- | --- |
| `src/i18n/en/*.json` | Merged by hand, then `pnpm run i18n` |
| `src/i18n/values.ts`, `native/**/familyfi_words.xml`, the apps' generated catalogs | Never resolved by hand: take either side and run `pnpm run i18n` |
| `src/i18n/fingerprints/de.json` | `lengths` and `waits` only; must not change |
| `scripts/i18n/moved.json` | 2.4's list for the range, less the files in decision 12, plus `main`'s new files with text. From PR 6 the check fails on a file left out |
| `scripts/testing/catalog.json` | Both sides |
| `pnpm-lock.yaml` | `main`'s, then `pnpm install` for the added packages only |
| `openapi/`, `prisma/` | Not in the diff. No `x-min-*` floor moves: the port changes no request or response, and CI raises floors only where the specification changes |

## Order across the repositories

1. familyfi PRs 1 to 7. The apps' pins stay (`7efddab7` in familyfi-mobile, `86f42a62` in familyfi-mobile-me).
2. familyfi-mobile PR 8, pinned to PR 7's branch for review, then to familyfi `main`; its `changes` job fails until then.
3. familyfi-mobile-me PR 9, the same way. It can run beside PR 8. Its pin is older, so it also takes `main`'s changes since `86f42a62`; adopt what the type check asks for and name the rest in the pull request.

---

### Task 1: The way to carry a range, and the comparison

**Files:** Scratch only. Nothing is committed.

**Interfaces:**
- Produces: `carry <from> <to>`: `T=$(git merge-tree --write-tree --merge-base=<from> HEAD <to> | head -1)`, then `git read-tree -m -u HEAD $T` on a clean new branch. It works on trees, so this shallow clone is enough.
- Produces: `compare <old tree> <new tree>`: exports both with `git archive` and runs the same calls in each, the old as `f(…)` and the new as `f(…, ENGLISH)`.

- [ ] **Step 1:** `git fetch origin main`, record the commit, run the seven ranges as a trial, and compare the conflicts with the table above. A file that now conflicts and is not listed goes to its area's task.
- [ ] **Step 2: Build `compare`** over every case in `display-vectors.json`, `alert-vectors.json` and `ask-card-vectors.json`, and `routineCardView` over the households in `routine-status.test.ts`; then functions without vectors: every copy object, sheet, notice and write, with counts 0, 1 and 2, missing values, and the names `{{count}} & 50%`, `$t(area.key)`, `Cassie` and `Games`.
- [ ] **Step 3: Prove it can fail.** Change one English word in a scratch copy. Expected: that case is reported.
- [ ] **Step 4: List the English that differs.** Print each key whose English on the branch is not 2.4's, with both texts. Each must be a wording `main` already has. This list goes in each pull request.

### Tasks 2 to 8: familyfi, one pull request each

Every task has these steps:

- [ ] **Step 1: Carry the range** from the table. Resolve by the constraints and decisions above. Delete what `main` deleted.
- [ ] **Step 2: Make it type-check,** `main`'s new callers and tests included. Tests change only in how a function is called.
- [ ] **Step 3: Commit** "Carry <the areas>'s text from 2.4", with the range in the message.
- [ ] **Step 4: Write the failing test:** add the task's own cases to `tests/unit/words-<area>.test.ts`, and `main`'s files to `moved.json`. Run `pnpm run i18n:check`. Expected: FAIL, listing `main`'s own sentences.
- [ ] **Step 5: Move them** until it passes. Look by eye for lone lowercase words, and for a comparison with English text in files `main` added or changed.
- [ ] **Step 6: Commit** "Move main's own <area> text into the language files".
- [ ] **Step 7: Run** `compare` against `origin/main`: 0 differences. Then `git diff origin/main -- tests/fixtures src/lib/routine-vectors.json openapi prisma`. Expected: only `length-vectors.json`, new in Task 2.
- [ ] **Step 8: Run once** `make lint`, `make typecheck`, `make test-unit`, `scripts/test.py run --platform host --layer unit --timezone Pacific/Kiritimati`, `pnpm run i18n:check`, and what `validate-change` selects. Expected: PASS.
- [ ] **Step 9: Review, then open the pull request.** Give the reviewers `git diff <T from Task 1's carry> HEAD`, which shows only what a person decided, beside the whole diff.

Each task's own part:

### Task 2: Foundation, codes, the check and times (PR 1)

**Files:** 2.4's stage 1 and `src/i18n/format.ts`; conflicts in `src/lib/{clock,display,group-actions,group-ask,group-card-status,group-writes,rule-actions,rule-editor,rule-windows,pause-sheet,group-pause-sheet,setup,upstream,category-marks,child-day,heads-up,ask-alert,alert-copy,display-vectors}.ts`, five components, `docs/architecture.md`, `package.json`.

**Interfaces:** Produces everything 2.4 has at `ed93bd9d`, `words` still defaulting to `ENGLISH`. `RUNNERS` keeps every runner `main` has.

**Own cases:** decisions 3, 8 and 9; `label-free-logic.test.ts` with a rule named "Unblock" that blocks one device; `zonedParts` gives `main`'s values. Carry the specification and all plans as they are at `9b153e2a`. No `main` text moves here, so Steps 4 to 6 are skipped.

### Task 3: `devices` and `groups` (PR 2)

**Files:** Conflicts in `src/lib/{block-switch,display,group-actions,group-ask,group-card-status,group-pause-sheet,group-resolver,group-writes,pause-sheet,rules}.ts`, `src/components/{DeviceDetailModal,GroupCard,GroupDetail,PauseSheet}.tsx`, `src/ui/{GroupDevicesCard,GroupDevicesCard.web}.tsx`, `src/ui/group-card-controls.ts`; `main`'s three files with text; callers in `src/server`, which pass `ENGLISH`.

**Interfaces:** Produces `deviceStatus`, `deviceHeaderActions`, `deviceSheet`, `applyDeviceSheet` and `runDeviceHeaderAction` with `words` last; `endsInS(name): boolean` in place of `possessive`.

**Own cases:** decisions 2, 5, 6 and 7; each of the eight notes of `deviceStatus` for Cassie and Games; "1 device, 1 blocked, 2 unblocked"; Undo sends what it sends today: `{ of: "block" }` after a device's block, `{ of: "unblock" }` after its unblock, `{ ruleId }` after one rule's.

### Task 4: `rules` (PR 3)

**Files:** Conflicts in `src/lib/{category-marks,filter-sheet,group-writes,rule-actions,rule-catalog,rule-editor,rule-windows,rules}.ts`, `src/ui/{RuleEditorForm.tsx,use-rule-editor.ts}`, `src/components/{GroupCard.tsx,rules/RulesList.tsx}`; `src/lib/{filter-items,policy-names}.ts`.

**Interfaces:** `RULE_EDITOR_COPY` becomes `ruleEditorCopy(words)`; `filter-plugin-copy.ts` reads its `writes.title` through a function until Task 6.

**Own cases:** decision 11; "Filter · 1 setting" and "Filter · 2 settings"; "Not offered by" with one name and with two; a policy's name on the gateway is unchanged for every rule kind.

### Task 5: `child` (PR 4)

**Files:** Conflicts in `src/lib/{child-day,heads-up,screen-time-profiles,watch-app-copy,display-vectors}.ts`, `src/ui/{ScreenTimeCard,ScreenTimeProfileForm}.tsx`, `docs/design/cards.md`; `src/lib/routine-status.ts`; `src/server/screen-time-profiles.ts`, whose two errors come from this copy.

**Interfaces:** `routineCardView({ …, words })` and `routineStillOnLine(…, words)`; `routinePhoneStatus`, `refusedRoutines` and `routine-pattern.ts` take no `words`. `screenTimeCopy(words)` gains `routine`.

**Own cases:** decision 1; "is still on" and "are still on" as two entries, by count; "yesterday at", "on Monday at" and "on December 12 at"; the two server errors are unchanged.

### Task 6: `settings` and `connect` (PR 5)

**Files:** Conflicts in `src/lib/{upstream,pair-device}.ts`, `src/components/GroupChildPhones.tsx`, `src/components/pair/PairTvSheet.tsx`; `src/lib/filter-plugin-copy.ts`, `src/components/ContentFiltering.tsx`, both content-filtering pages, `src/ui/TvCheckCard.tsx`.

**Interfaces:** `FILTER_PLUGIN_COPY` and `FILTER_SWITCH_COPY` become `filterPluginCopy(words)` and `filterSwitchCopy(words)`; `FILTER_PLUGIN_NAMES` stays a constant. `tvPairCopy(words)` gains the check step.

**Own cases:** every form of the switch summary in `filter-plugin-copy.test.ts` (0, 1 and several rules; none, one or several filtering nothing) as whole entries; the TV's check number is read digit by digit. Two commits for Step 3, one a range.

### Task 7: `setup`, `shell` and `alerts` (PR 6)

**Files:** Conflicts in `src/lib/{alert-copy,ask-alert,display-vectors,policy-names,setup}.ts`, `src/components/AppShell.tsx`, `AlertOpener.kt`, `docs/design/`; the page titles of the two content-filtering pages.

**Interfaces:** `alertText(kind, data, phone: AlertPhone | null, words)`.

**Own cases:** decisions 4 and 10; every form of an answered ask (rule or none, Thing or none, apps blocked on the phone or not, no end, today, tomorrow, weekday, a week away); `me.routine` with and without a rule and a child; a new file with text that isn't listed fails the check.

### Task 8: The apps' own text, native code, and no default (PR 7)

**Files:** `src/i18n/en/{phone,watch,siri,me,tv}.json`, `native/familyfi-alerts/**/{AlertText.swift,AlertOpener.kt,AlertMessagingService.kt}`, `native/familyfi-watch-session`, `src/i18n/{english,areas}.ts`, every `words: Words = ENGLISH` left.

- [ ] **First,** write the five files again from the apps' code on their `main` (`0be477a`, `43fca35` or later), not from 2.4. A sentence a shared area has is used from there. Keep the 2.4 key where the place is the same.
- [ ] **Then** the shared steps. A sentence the Swift and Kotlin alerts share with `alertText` uses the same key; none is added for native code alone.
- [ ] **Remove** each entry that neither familyfi nor either app's `main` reads. Search all three for every key.

**Own cases:** `web-areas`, `client-boundary` and `i18n-render` pass; `alert-vectors.json` is unchanged, and the Swift and Kotlin read only keys their catalogs carry.

### Task 9: familyfi-mobile (PR 8)

**Files:** Carry `df08953..23a845a`, less "Not carried": 35 files and 82 hunks, plus `vendor/familyfi`. The largest are `src/state/pause-activity.ts` (10) and Wear's `MainActivity.kt` (6).

- [ ] **Step 1:** Pin familyfi, run `pnpm run schema:check` (no change expected), carry, and resolve by decisions 14 and 15. `ApiCompat` keeps 3.0.0. `package.json` keeps `main`'s versions and `doctor` scripts, and adds `i18next`, `@formatjs/intl-pluralrules` and `expo-localization`.
- [ ] **Step 2:** In CI, keep `main`'s split into iOS and Android, and add `i18n.json`, `scripts/test-watch.sh` and `modules/familyfi-app-controls/` to the filters as 2.4 has them.
- [ ] **Step 3: Commit** "Carry the language files' text from 2.4".
- [ ] **Step 4:** Add `main`'s new files to `moved.json`; `pnpm run i18n:check` fails, listing them. Move them. `GroupWidget.swift`'s names use `LocalizedStringResource`. A device's countdown passes `words` as a group's does.
- [ ] **Step 5:** Run `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm run i18n:check`, `pnpm test:watch` and Wear's unit tests, fixtures untouched. Expected: PASS.
- [ ] **Step 6:** Build and open the iPhone and Android apps once. Look at Family, a device's block sheet, a Screen Time profile, Pair a TV and an ask alert: words, never a key. Open the Watch and Wear apps' first pages.
- [ ] **Step 7: Commit** "Read main's own screens and Watch pages from the language files", then review and open the pull request.

### Task 10: FamilyFi Me (PR 9)

**Files:** Carry `2249057..d89dde9`: 25 files and 47 hunks, plus `vendor/familyfi`. The largest are `ChildProvider.tsx` (8) and `TvApp.tsx` (7).

- [ ] **Step 1:** Pin familyfi, carry, and resolve by decisions 1 and 16. `datedTransport` stays around `asTransport(…, appWords)`.
- [ ] **Step 2:** `tests/unit/shared-code.test.ts` lists `main`'s modules and 2.4's (`lengths`, `error-text`, `known-names`, `src/i18n`). `rules.ts` and `device-actions.ts` are reachable on `main`, so `me-areas.test.ts` says which areas `meTable` needs before one is added.
- [ ] **Step 3: Commit** "Carry the language files' text from 1.4".
- [ ] **Step 4:** Add `main`'s files to `moved.json` and move them. `RoutineApply.swift` is compiled into the monitor and notification extensions: give each a catalog in `i18n.json` with `me`, and test that every key a target reads is in its own. `RoutineState.swift` stays equal to `routine-pattern.ts`; only a word it shows moves.
- [ ] **Step 5:** Run `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm run i18n:check`, the routine Swift tests and Wear's tests. Expected: PASS, vectors untouched.
- [ ] **Step 6:** Build and open the iPhone, Android and TV apps once: the day, a block, the widget, the TV's pairing with its check number, "Join this home?".
- [ ] **Step 7: Commit** "Read main's own text from the language files", then review and open the pull request.

## Work this could collide with

- No pull request is open against `main` in any of the three repositories.
- Uncommitted work in `familyfi-plugin-into-main`, `me-tv-dinner`, `wt-me-routine-probe` and `wt-play-shots-me` is based on old commits (8 to 19 December). Only `ShieldConfigurationExtension.swift` in the probe is also touched here. Leave them alone.
- `origin/claude/design-parts-map-17982040954285` holds two commits (25 December) on `docs/design.md` and its pages. If it is still wanted it lands before PR 1.
- The remote `project-thread-*` and `device-block` branches look unmerged by commit, but their work reached `main` squashed (713, 714, 702).
- `main` took 159 commits in the 12 days since the lines parted. Before each task, fetch and redo Task 1's Step 1 for its range.

## Stage 3: port stage 2 now, and stage 3 by itself later

- **`main` keeps adding English.** It already has about 213 sentences the release line lacks. Once PR 6 lands, the check stops new ones.
- **Little is done twice.** Stage 3 is mostly `src/server`, new files and `de/*.json`. Its Task 5 rewords some English entries, a small second merge once the keys are on `main`.
- **Together would be riskier.** `main` changed 119 server, route and contract files, and has 178 `ApiError`s where 2.4 has 164. That would sit on 247 unsettled conflicts in one review.
- **Stage 3's API and saved-text proposal was approved for 2.4.** On `main` it meets API 3.0.0 and needs its own list and Nick's yes, which should not hold up a port with no such change.

## Decided on 2026-12-26

- Nick: port now, so it is part of 3.0, with auto-merge for these pull requests only.
- Ordinary re-pins of the apps on `main` wait from PR 2 to PR 7, or adopt what they meet.

## For the operator

- Whether `main`'s `AGENTS.md` and skills in familyfi-mobile get 2.4's lines about the text step.
- A household that moves from a 2.4 with German to a 3.0 without it would lose its language: stage 3 reaches `main` before 3.0 is released, or German waits.

## Done when

- `i18n:check` passes in CI on each `main`, and `moved.json` there holds every file with text.
- Every test, fixture and vector on each `main` passes with its expected strings untouched, and `compare` reports 0 differences against the `main` each pull request started from.
- Each entry whose English differs from 2.4 is on the list from Task 1's Step 4, with no unread entry left.
- `openapi/`, `prisma/` and the `x-min-*` floors are unchanged by the port, and both apps are pinned to familyfi `main`.
