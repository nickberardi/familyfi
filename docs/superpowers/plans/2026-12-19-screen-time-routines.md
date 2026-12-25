# Screen Time routines on a child's iPhone: implementation plan

> **Where this plan and [AGENTS.md](../../../AGENTS.md) differ, AGENTS.md holds:** no pull request that only re-pins the apps (they adopt a server change with their next real change), and no auto-merge anywhere; the operator merges every pull request.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A child's iPhone or iPad follows their rules' Screen Time profiles every week on its own clock with FamilyFi Me closed. FamilyFi sends changes and sees them confirmed, and a parent's picker shows the child's apps.

**Architecture:** familyfi gets one shared, pure module that turns a child's rules, overrides and profiles into a **routine pattern**, and a pattern plus a moment into the **routine state** for that moment. The server, the web and FamilyFi Me all use it, and a JSON file of worked examples pins it. A Swift twin runs in FamilyFi Me's Screen Time extensions, checked against the same examples. The phone stores the pattern in its App Group and asks Screen Time for one daily-repeating schedule per distinct window time. Every wake recomputes the whole state from scratch.

Changes reach the phone in a passive alert push, sealed like `ask.answered`. The phone reports what it applied through the device report it already sends. The server compares that report against when it last sent a change.

**Tech Stack:** TypeScript (Next.js server, shared `src/lib`, Expo/React Native apps), Prisma/PostgreSQL, Swift (FamilyControls, ManagedSettings, DeviceActivity), Vitest, Swift Package tests, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-19-screen-time-routines-design.md` (familyfi). Executors read both.

**Repositories:** familyfi (`F`), familyfi-mobile (`M`), familyfi-mobile-me (`Me`), getfamilyfi.com (`G`). Every task names its repository. Each repository's branch is `claude/blissful-galileo-yjpj5v` unless its rules say otherwise.

## Global Constraints

- Mocks before anything a family sees, and Nick's yes before building it: tasks marked **[mock-gated]** start only after Task 2 is approved.
- Device tests (Task 1) run before any task that relies on their result. Tasks marked **[test-gated: N]** wait for test N and record its result in the spec.
- Shared logic lives in familyfi; FamilyFi Me and the FamilyFi app import it through `vendor/familyfi` and never copy it. The Swift twin is the one exception, because Screen Time runs it with the app closed. The worked-examples file keeps the two equal.
- Add every new familyfi module FamilyFi Me imports to its list in `Me/tests/unit/shared-code.test.ts`.
- API changes:
  - update `openapi/familyfi.v1.yaml` and `docs/api.md` in the same PR, and add the route's callers to `tests/integration/authorization-matrix.test.ts`;
  - open the re-pin PRs in `M` and `Me`;
  - all changes here are additive, so no `breaking_api`.
- Invariants change with their tests: `docs/invariants.md` "Only administrators use FamilyFi" (FamilyFi Me's push kinds, its report).
- Reviewers per AGENTS.md: `reviewer` always; `design-reviewer` for UI; `db-reviewer` for `prisma/`; `api-reviewer` for `openapi/` and `src/app/api/`. Both of the last two also review the proposal before code.
- Auto-merge is off for `G` (it deploys on merge; Nick merges). Otherwise follow each repository's operator rules.
- Weekdays are 0 = Sunday, as in `src/lib/rule-windows.ts`. Window times are `"HH:MM"` local wall-clock. A window whose end is not after its start runs overnight and belongs to its start day (`isWindowActive`).
- Screen Time follows the **main house's** rules only, for now (spec, Non-goals and "To review: Screen Time at a second house"). Which house FamilyFi Me shows, and so where an ask goes, still follows where the child is.
- Copy follows `docs/voice.md`, and new words live in the shared copy objects (`SCREEN_TIME_COPY`, `HEADS_UP_WORDS`, `ME_*`).
- Node: prepend `/usr/local/bin` to `PATH`. Run familyfi tests through `make test-unit` / `scripts/test.py`, never `make` from `M` or `Me`.

## Review Focus

1. **A daylight-saving night under Bedtime** (21:00–07:00 across the spring-forward and fall-back nights in `America/New_York`). Bedtime is on at 06:59 and off at 07:00 local time on both nights. *Test:* Task 3, vectors `dst-spring`, `dst-fall`.
2. **Travel across zones mid-window.** A phone moving from New York to Los Angeles at 20:30 New York time is not under Bedtime until 21:00 Los Angeles time. *Test:* Task 3, vector `zone-change`.
3. **An open-ended pause or lift** (`until: null`). The routine stays lifted until a new pattern arrives, and nothing re-blocks it on its own. *Test:* Task 3, vector `open-lift`.
4. **A rule deleted or disabled while the phone is offline.** The phone keeps blocking on its stored pattern until the change arrives, and never loosens on its own. *Test:* Task 3, vector `stale-pattern`; Task 13, `keeps last pattern without a push`.
5. **A pick made for the wrong child** (the parent picker merges siblings' apps). The phone reports the profile as unmatched, and the parent sees it rather than a silent no-op. *Test:* Task 14, `reports unmatched picks`; Task 8, `unmatched profile shows on the card`.

---

## Order and parallel lanes

```
Lane 0 (start now, in parallel):  T1 device tests [Nick]   T2 mocks [Nick approves]   T3 shared routine module
Lane 1 (after T3, in parallel):   T4 schedule slots   T5 device report API   T9 Swift twin   (T6 dropped)
Lane 2 (after T5):            T7 routine push producer      T8 parent status [mock-gated]
Lane 3 (after T1:1-4):            T10 picker fix (M)    T11 chosen-apps list (M) [mock-gated, test-gated: 4]
Lane 4 (after T3, T4, T9):        T12 native pattern store + monitor (Me)
Lane 5 (after T12):               T13 provider builds/stores pattern (Me)   T14 report back (Me)   T15 NSE takes pushes (Me) [test-gated: 14]
Lane 6 (after T13):               T16 block screen [mock-gated, test-gated: 13]
Lane 7 (after T3, T2):            T17 routine settings (F) [mock-gated]  →  T18 apply settings (Me) [test-gated: 12]
Lane 8 (after T15, T7):           T19 relay passive push (G) [Nick merges]
Lane 9 (last):                    T20 Me re-pin to familyfi main, retire one-shot plan, docs
```

**Independent, can run in parallel:**
- T1, T2 and T3.
- T4, T5 and T9, once T3 is done.
- T10, once T1 tests 1–4 are done.
- T17, once T2 and T3 are done.
- T7 and T8, once T5 is done (T8 also needs T2).
- T13, T14 and T15, once T12 is done (T15 also needs T1 test 14).

**Strictly sequential:** T3 → T12 → T13 → T16 and T20; T5 → T7 → T19.

---

### Task 1: Device-test build and results (Me, M) — **Phones, Mac; Nick runs**

**Files:**
- Create: `Me/tests/device-ios/RoutineProbe/` (a throwaway screen in development builds only, kept out of release by `Me/tests/unit/release-config.test.ts`)
- Modify: `F/docs/superpowers/specs/2026-12-19-screen-time-routines-design.md` (results under Part 5)

**Interfaces:**
- Produces: a result for each of tests 1–19 in the spec, recorded in the spec. Tasks marked test-gated read them.

- [ ] **Step 1:** Build one probe screen in a development build of `Me`. It has buttons for:
  - start N daily schedules (test 8, counting until `excessiveActivities`);
  - start a 21:00–07:00 daily schedule and log `nextInterval` (test 7);
  - apply a stored pick and render its `Label`s (tests 3–5);
  - write a settings store with `requireAutomaticDateAndTime` (test 12);
  - write the settings store from the notification extension with Family Controls added in the development build (tests 14–15).

  The monitor logs to `ScreenTimeLog`.
- [ ] **Step 2:** On `M`'s development build, with Nick's phone holding no Screen Time permission, open the picker for each child (tests 1–2, 4).
- [ ] **Step 3:** Nick runs tests 1–19 on his phone and his children's devices, including 8 days without opening FamilyFi Me (test 9).
- [ ] **Step 4:** Record each result in the spec (pass, fail, or a number). Any result that contradicts a decision goes back to Nick before the gated tasks start.
- [ ] **Step 5:** Commit the spec change in `F`. The probe stays on a `Me` branch, unmerged.

### Task 2: Mocks for everything a family sees (design canvas) — **Nick approves**

**Files:**
- Create: screens on the FamilyFi Design System's "Screen Time profiles" canvas (design project, private)

**Interfaces:**
- Produces: approved layouts and exact copy for Tasks 8, 11, 16 and 17. Each gated task copies the approved words verbatim into the shared copy objects.

- [ ] **Step 1:** Draw these, following `docs/design.md` (the Screen Time card and profile editor):
  1. The profile and Always allowed pages with chosen apps as rows (real icon and name, a remove button) and an **Add apps** row, on iPhone and iPad.
  2. The child's Screen Time card lines:
     - pick doesn't match ("Doesn't match Sam's phone. Choose apps again.");
     - phone set up as the child's own device;
     - App & Website Activity needed;
     - a rule Apple refused;
     - a change not on the phone yet;
     - quiet applied ("Bedtime on since 9:02 PM").
  3. The parent's group view: "Homework paused. Bedtime is still on."
  4. The block screen: "Off during Bedtime · until 7:00 AM".
  5. The profile's settings section (installs, multiplayer, adding friends, Siri, web filter with typed websites).
  6. The new alert: a rule that didn't start on the child's phone (`me.routine`).
  7. The child's quiet lock-screen notice when a routine changes (`routine.changed`, passive).
- [ ] **Step 2:** Nick reviews them; record his yes, with the date, in `F/docs/design.md` in the PR that builds each one.

### Task 3: Shared routine pattern and state (F) — **Here**

**Files:**
- Create: `F/src/lib/routine-pattern.ts`
- Create: `F/src/lib/routine-vectors.json` (worked examples, read by Vitest here and by Swift in Task 9)
- Test: `F/tests/unit/routine-pattern.test.ts`

**Interfaces:**
- Consumes: `Rule`, `rulePaused`, `groupLift` (`src/lib/rules.ts`); `isWindowActive`, `windowEndsAt` (`src/lib/rule-windows.ts`); `ScreenTime`, `ScreenTimeProfileMode`, `picked` (`src/lib/screen-time-profiles.ts`); the group shape `groupDayOf` reads (`src/lib/child-day.ts`).
- Produces:

```ts
export type RoutineWindow = { days: number[]; start: string; end: string };
export type RoutineEffect = { kind: "covered" } | { kind: "profile"; profileId: string };
export type Routine = { ruleId: string; name: string; always: boolean; windows: RoutineWindow[]; effect: RoutineEffect };
export type RoutineOverride =
  | { kind: "pause"; from: string | null; until: string | null }// the child's group is paused: everything covered
  | { kind: "lift"; ruleId: string; until: string | null };  // a rule paused or lifted for this child, or extra time
export type RoutineSettings = {
  denyAppInstallation?: true; denyMultiplayerGaming?: true; denyAddingFriends?: true; denySiri?: true;
  webFilter?: { kind: "adult" } | { kind: "only"; domains: string[] };
};
export type RoutineProfile = { id: string; mode: ScreenTimeProfileMode; selection: string | null; settings: RoutineSettings };
export type RoutinePattern = {
  routines: Routine[]; overrides: RoutineOverride[];
  profiles: Record<string, RoutineProfile>; always: string | null;
};
export type RoutineOn = { kind: "rule"; ruleId: string; name: string; until: string | null } | { kind: "pause"; name: string; until: string | null }; // a pause on a break has `from` = the break's end
export type RoutineState = { covered: boolean; on: RoutineOn[]; profiles: string[]; settings: RoutineSettings; clockLock: boolean };

export function routinePatternOf(input: { group: GroupDayInput; rules: Rule[]; screenTime: ScreenTime | undefined; now: Date }): RoutinePattern;
export function routineStateAt(pattern: RoutinePattern, now: Date, timeZone: string): RoutineState;
export function withoutExpired(pattern: RoutinePattern, now: Date): RoutinePattern;
export function routineVersion(pattern: RoutinePattern): string; // FNV-1a of canonical JSON, as `picksOf`'s stamp
```

`GroupDayInput` is the group shape `groupDayOf` already takes (export it if it isn't). A routine is a rule that covers the group, is enabled, and either has a profile with a non-empty pick for this child (`profile`) or is an internet rule (`covered`). Profiles carry `settings: {}` until Task 17.

- [ ] **Step 1: Write the failing test.** `routine-pattern.test.ts` loads `routine-vectors.json`. Each vector is `{ name, pattern, now, timeZone, expect: RoutineState }` and asserts `routineStateAt(pattern, new Date(now), timeZone)` deep-equals `expect`. Vectors, each with exact times:
  - `school-weekday` (Mon 10:00 → School on, until today 15:00)
  - `school-weekend` (Sat 10:00 → nothing on)
  - `school-edge-start` (Mon 08:00 → on) and `school-edge-end` (Mon 15:00 → off)
  - `bedtime-before-midnight` (Tue 23:30) and `bedtime-after-midnight` (Wed 06:59) → on, until Wed 07:00; `bedtime-end` (Wed 07:00) → off
  - `dst-spring` and `dst-fall` (America/New_York, 2027-03-14 and 2027-11-07, 06:59 on / 07:00 off)
  - `zone-change` (the same `now` in New York vs Los Angeles)
  - `pause-covers` (a group pause until 18:00 → `covered: true`, `on` lists the pause)
  - `lift-one-of-two` (Homework lifted, Bedtime on → `on` holds Bedtime only)
  - `open-lift` (`until: null` → lifted at any later moment)
  - `expired-lift` (until passed → the routine is on again)
  - `internet-rule-covers` (an internet rule with no profile → `covered: true`)
  - `allow-only-and-block` (both profiles on → `profiles` lists both)
  - `stale-pattern` (a pattern with a routine the server has since deleted still applies)
  - `clock-lock` (any routine with windows → `clockLock: true`; none → `false`)
- [ ] **Step 2: Run it to see it fail.** Run `PATH=/usr/local/bin:$PATH make test-unit ARGS="tests/unit/routine-pattern.test.ts"` (or the `scripts/test.py` form for that file). Expected: FAIL, module not found.
- [ ] **Step 3: Write `routinePatternOf` tests.** `routine-pattern.test.ts`, describe `routinePatternOf`:
  - a scheduled profile rule becomes a `profile` routine with its windows;
  - an internet rule with no profile becomes `covered`;
  - a category rule with no profile is left out;
  - a profile with no pick is left out;
  - a rule lifted for this group becomes a `lift` override with its `until`;
  - a group pause becomes a `pause` override;
  - disabled rules are left out.
- [ ] **Step 4: Implement.** In `routine-pattern.ts`:
  - `routineStateAt` reuses `isWindowActive` and `windowEndsAt` for each routine window, in the given zone.
  - A lift whose `until` is null or later than `now` removes its rule.
  - A pause makes `covered` true.
  - `settings` is the union of the on profiles' settings, and the strictest web filter wins (`only` over `adult`).
  - `until` is the earliest end of what keeps that rule on.
- [ ] **Step 5: Run the tests to see them pass.** Run the same command with `TZ=Pacific/Kiritimati` too. Expected: PASS both times.
- [ ] **Step 6: Commit.** `git add -- src/lib/routine-pattern.ts src/lib/routine-vectors.json tests/unit/routine-pattern.test.ts && git commit -m "Shared routine pattern and state for Screen Time on the child's phone"`

### Task 4: Schedule slots (F) — **Here** — *parallel with T5, T9*

**Files:**
- Modify: `F/src/lib/routine-pattern.ts`
- Test: `F/tests/unit/routine-pattern.test.ts`

**Interfaces:**
- Produces: `export type ScheduleSlot = { name: string; start: string; end: string }` and `export function scheduleSlots(pattern: RoutinePattern): ScheduleSlot[]`. Each entry is one distinct (start, end) across all routine windows, sorted, named `familyfi.slot.HHMM-HHMM`. Always-on routines need no slot.

- [ ] **Step 1: Write the failing tests.**
  - `three routines give three slots`: School 08:00–15:00 Mon–Fri, Homework 16:00–18:00 Mon–Fri, Bedtime 21:00–07:00 daily give `["familyfi.slot.0800-1500","familyfi.slot.1600-1800","familyfi.slot.2100-0700"]`.
  - `shared times share a slot`: two rules both at 21:00–07:00 give one slot.
  - `always-on needs none`.
- [ ] **Step 2:** Run it; expected FAIL.
- [ ] **Step 3:** Implement `scheduleSlots`.
- [ ] **Step 4:** Run it; expected PASS.
- [ ] **Step 5:** Commit.

### Task 5: The phone's routine report (F: schema, API) — **Here (unit), CI (integration)** — *parallel with T4, T9*

**Files:**
- Modify: `F/prisma/schema.prisma` and add a migration for `PairedDevice`:
  - `routineReport Json?`
  - `routineSent Json?`
  - `routineSentAt DateTime? @db.Timestamptz(3)`
- Modify: `F/src/app/api/v1/paired/devices/[id]/route.ts`, `F/src/server/paired-devices.ts`, `F/src/lib/me-protection.ts`
- Modify: `F/openapi/familyfi.v1.yaml`, `F/docs/api.md`, `F/docs/invariants.md`
- Test: `F/tests/unit/me-routine-report.test.ts`, `F/tests/integration/me-device.test.ts`, `F/tests/integration/authorization-matrix.test.ts`

**Interfaces:**
- Produces:

```ts
// src/lib/me-protection.ts
export type MeRoutineReport = {
  appliedAt: string;            // the server time of the pattern the phone applied: the push envelope's `t`, or the HTTP `Date` header of the read it was built from (present on 200 and 304)
  refused: string[];            // rule ids Screen Time would not schedule
  unmatched: string[];          // profile ids whose pick matched none of this phone's apps
  authorization: "child" | "individual";
  notices: "allowed" | "denied" | "notDetermined";
};
export function parseMeRoutineReport(value: unknown): MeRoutineReport | null;
// server
export async function setMeRoutineReport(session: Viewer, id: string, report: MeRoutineReport): Promise<PairedDeviceView>;
```

  `PATCH /paired/devices/{id}` accepts `routine` from the `me` device itself only, with the same error codes `setMeProtection` uses (403 `own_device_required` for another device, 403 `administrator_required` for an administrator); a body may carry `protection` and `routine` together. `parseMeRoutineReport` caps `refused` and `unmatched` at 64 ids of at most 64 characters. `routineReport` and `routineSentAt` appear in the device view for administrators only. Update the route's `.refine` and the OpenAPI text that says a child's phone sends only `protection`.

  `routineReport` is always replaced and read whole. Pending compares at whole seconds (`appliedAt >= floor(routineSentAt to the second)` counts as applied), since `Date` has one-second resolution; test `a read in the same second as the send counts as applied`. The phone's own write returns its own report, like `protection`; other readers see it as they see `protection`. Add both fields to the OpenAPI `PairedDevice` schema beside `protection`, and update `docs/invariants.md`'s "`protection` only".

  Why existing fields can't serve: `AlertEvent.createdAt` can't hold the sent time, because the sender prunes sent rows; `protection` is one enum the parents' alert keys on; `PushRegistration` describes delivery, not what the phone applied. Readers: `refused`, `unmatched`, `authorization`, `notices` → Task 8's `refused`, `unmatched`, `ownDevice`, `noNotices`; `appliedAt` and `routineSentAt` → Task 8's `pending`; `routineSent` → Task 7's `needsPush`.

- [ ] **Step 0:** db-reviewer and api-reviewer review this proposal (the columns, the `routine` body field) against `docs/lean-rules.md` before any code.
- [ ] **Step 1: Write the failing tests.** `parseMeRoutineReport` accepts a full report, and refuses each missing or wrong field and unknown `authorization` values. In `me-device.test.ts`:
  - `a FamilyFi Me phone reports its routine`: 200, and the device view shows it.
  - `another device cannot set it`: 403 `own_device_required`.
  - `an administrator cannot set it`: 403 `administrator_required`.
  - `a report over the caps is refused`: 400.
- [ ] **Step 2:** Run them; expected FAIL.
- [ ] **Step 3:** Implement the parse, the route branch and the server write, and add the matrix row.
- [ ] **Step 4:** Run unit tests here (PASS). Run integration in CI, or with Docker where available (PASS).
- [ ] **Step 5:** Run `make test-api-breaking`. Expected: additive only.
- [ ] **Step 6:** Commit.

### Task 6: Dropped (proposal review, 2026-12-19)

A server time on `GET /groups/{id}/screen-time` would change the body on every read and defeat the route's ETag (`jsonWithETag`). The phone reports the response's HTTP `Date` header instead (Task 13), so no API change is needed. Tasks that listed Task 6 as an input read the `Date` header.

### Task 7: Push a changed routine to the child's phones (F) — **Here, CI** — *after T3, T5*

**Files:**
- Modify: `F/src/lib/alert-kinds.ts` (`ME_ALERT_KINDS` gains `"routine.changed"`), `F/src/lib/alert-copy.ts` (its words), `F/src/server/alerts/producers.ts`, `F/src/server/alerts/sender.ts` (for `routine.changed` only: cleartext `passive: true` and `collapse: "routine"` to the relay; the event keeps its own fresh `dedupeKey`, which stays the envelope's `i`; the kind stays sealed), `F/src/server/reconciliation.ts`, `F/openapi/familyfi.v1.yaml` (the alert kind enum, and the `registerPush` text saying FamilyFi Me keeps only `ask.answered`: it now keeps `ask.answered` and `routine.changed`, and lists `routine.changed` only when registering with its main house), `F/docs/api.md` (the same). Also in the OpenAPI `AlertKind` description and the `alert-kinds.ts` doc comment: `routine.changed`'s data keys (`overrides`, and `routines` left out when the sealed push would be too large), and that it goes only to a FamilyFi Me phone that registered for it with its main house. Also correct `appliedAt`'s wording in OpenAPI `MeRoutineReport`, `docs/api.md` and `F/src/lib/me-protection.ts` to "the push envelope's `t`, or the `Date` header of the read it was built from" (Task 5 said a push's `at`, which no longer exists).
- Main house only: registration is the one gate. FamilyFi Me lists `routine.changed` only in its registration with its main house, registers again when the main house changes, and registers again *without* it with the house it leaves (that is how pushes stop); it sends `routine` reports to its main house only (Task 14). The house it leaves is told separately, with the existing route and field: `PATCH /paired/devices/{id}` with `routine: null` clears that device's `routineReport`, `routineSent` and `routineSentAt`, so its card shows nothing. Making `routine` nullable is additive. Why the push registration can't serve: a phone with notifications denied or alerts turned off has no registration to drop, and turning alerts off deletes every registration, which must not wipe the main house's report. Deleting a registration clears nothing. Leaving a house is one pending entry per house, holding two steps in order, retried on each app open as `takeBackSignUp` does in `Me/src/state/alerts.ts`: first sign up again without `routine.changed` (where a sign-up exists), then send `routine: null`. The order matters: the envelope names no house, so until the sign-up drops the kind the old house's pushes would merge into the main house's pattern, and clearing `routineSent` first would make the old house push again. Task 7 also edits `setMeRoutineReport`, `parseMeRoutineReport`'s caller in the PATCH route, OpenAPI `PairedDeviceUpdate.routine` (nullable) and `docs/api.md`. The server needs no house field.
- Why a new kind: `ask.answered` answers one ask; a changed routine is a different event the child never asked for, and the phone must store it with no visible prompt to act on. `PUT /paired/devices/{id}/push` already validates `supportedKinds` against `ME_ALERT_KINDS`, so FamilyFi Me opts in by listing it; older apps never get it. The api-reviewer reviews this task's diff. Re-pin PRs: `Me` (Task 15 consumes it), `M`.
- Create: `F/src/lib/routine-push.ts`
- Test: `F/tests/unit/routine-push.test.ts`, `F/tests/integration/routine-push.test.ts`

**Interfaces:**
- Consumes: `routinePatternOf`, `withoutExpired`, `routineVersion` (Task 3); `PairedDevice.routineSent`, `routineSentAt` (Task 5).
- Produces:

```ts
// src/lib/routine-push.ts
export type RoutinePush = { overrides: RoutineOverride[]; profiles: string; routines?: Routine[] }; // profiles: profilesVersion(pattern) (routine-pattern.ts), the version of the pattern's profiles and always, always present; routines omitted when the sealed push would exceed ALERT_CIPHERTEXT_MAX_CHARS; the send time is the envelope's `t` (whole seconds), and routineSentAt is the event's createdAt
export function needsPush(sent: RoutinePattern | null, current: RoutinePattern, now: Date): boolean; // false when current equals withoutExpired(sent, now)
export function routinePushOf(pattern: RoutinePattern, fits: (push: RoutinePush) => boolean): RoutinePush;
// server
export async function recordRoutineChanges(now?: Date): Promise<void>; // each `me` phone that registered for routine.changed: compute, compare, write one event, set routineSent/routineSentAt
```

  Picks never ride the push; the phone fetches them at its next read.

- [ ] **Step 1: Write the failing unit tests.**
  - `needsPush`: no sent → true; same pattern → false; only an expired override dropped → false; a lift added → true; a window edited → true.
  - `routinePushOf`: drops `routines` when `fits` says no and keeps the overrides.
- [ ] **Step 2:** Run them; expected FAIL.
- [ ] **Step 3: Write the failing integration tests.** `routine-push.test.ts`:
  - a rule window edit, a group pause, an answered ask and a profile pick change each produce exactly one `routine.changed` event for the child's `me` phone;
  - no event goes to a sibling's phone;
  - no event goes to a phone registered without the kind;
  - a second sweep with no change writes nothing;
  - two changes in a row produce two events with different `i` (dedupeKey) and, at the relay, the same `collapse: "routine"` and `passive: true` (sender unit test with the relay call captured);
  - an `ask.answered` send carries neither `passive` nor `collapse: "routine"`;
  - `PATCH` with `routine: null` from the phone itself clears `routineReport`, `routineSent` and `routineSentAt`; an administrator's or another device's is refused as Task 5's are;
  - a registration without `routine.changed` gets no event at the next sweep;
  - deleting a registration leaves `routineReport` as it was;
  - after `routine: null`, a phone still signed up for `routine.changed` gets a push at the next sweep (pins why Task 14 drops the kind first).
- [ ] **Step 4:** Implement it. `recordRoutineChanges` runs beside `recordQuietMePhones` in `reconciliation.ts`, and the envelope is sealed as `ask.answered`'s is.
- [ ] **Step 5:** Run unit tests here (PASS) and integration in CI (PASS).
- [ ] **Step 6:** Update `docs/invariants.md`: FamilyFi Me registers for `ask.answered` and `routine.changed`. Then run `tests/unit/invariants.test.ts` (PASS).
- [ ] **Step 7:** Commit.

### Task 8: The parent sees what reached the phone (F: shared UI, web) — **[mock-gated]** — *after T5, T7; parallel with T10, T17*

**Files:**
- Create: `F/src/lib/routine-status.ts`
- Modify: `F/src/ui/ScreenTimeCard.tsx`, the group card's status line (`src/lib/display.ts` per `docs/group-states.md`), `F/src/server/alerts/producers.ts`, `F/src/lib/alert-kinds.ts`, `F/src/lib/alert-copy.ts`, `F/openapi/familyfi.v1.yaml` (the kind enum), `F/docs/api.md`
- One new parent alert kind, `me.routine`, after `me.protection` and `me.quiet`. It means one thing: the child's phone reported a rule Screen Time refused. Its data is `MePhoneData` (`p`, `g`, `n`) unchanged, and the `AlertKind` description lists it with those keys and that meaning. Its copy is one line in that family ("A rule didn't start on {n}'s phone"; Task 2 fixes the words), and its Alerts row is "A rule didn't start on a FamilyFi Me phone"; the card says which rule. A change not yet reported is a line on the card only, never an alert: the phone reports from the app (Task 14), so a change its extension applied with FamilyFi Me closed stays unreported until the app next opens. A `me.routine` alert for "hasn't reached the phone" waits for a path that reports with the app closed (a background URL session, if a later device test allows it). Why existing kinds can't serve: `me.protection` means Screen Time is off and `me.quiet` means the phone isn't checking in, both different facts. The api-reviewer reviews it. Re-pin `M`.
- Test: `F/tests/unit/routine-status.test.ts`, `F/tests/browser/screen-time.spec.ts`

**Interfaces:**
- Produces:

```ts
export type RoutinePhoneStatus =
  | { kind: "applied"; on: RoutineOn[] }
  | { kind: "pending"; since: string }
  | { kind: "refused"; ruleIds: string[] }
  | { kind: "unmatched"; profileIds: string[] }
  | { kind: "ownDevice" }
  | { kind: "noNotices" };
export function routinePhoneStatus(device: { routineSentAt: string | null; routineReport: MeRoutineReport | null }, pattern: RoutinePattern, now: Date, timeZone: string): RoutinePhoneStatus[]; // timeZone: the household's, as the group card already uses, for applied.on via routineStateAt
```

  `pending` holds while the report is older than the send, by Task 5's whole-second rule: applied when `appliedAt >= floor(routineSentAt to the second)`, otherwise pending. A device whose `routineReport` is null (never reported, or a house that isn't the phone's main house) shows nothing.

- [ ] **Step 1: Write the failing tests.** One for each status, then:
  - `applied is quiet`: only the muted line, no alert;
  - `pending is a card line and never an alert`;
  - `a refused rule writes one me.routine alert, once per refusal`;
  - `"Homework paused. Bedtime is still on."` for a lift plus an on routine;
  - `unmatched profile shows on the card` (Review Focus 5).
- [ ] **Step 2:** Run them; expected FAIL.
- [ ] **Step 3:** Implement with Task 2's exact words.
- [ ] **Step 4:** Run the unit tests and the Playwright spec; expected PASS. Publish screenshots with `M/scripts/publish-screens.sh`.
- [ ] **Step 5:** The design-reviewer reviews, then commit, adding the design decisions to `docs/design.md`.

### Task 9: Swift twin of the routine state (Me) — **Mac** — *after T3; parallel with T4, T5*

**Files:**
- Create: `Me/targets/_shared/RoutineState.swift` (`#if !os(watchOS)`, as `ShieldPlan.swift`)
- Create: `Me/tests/routine-swift/Package.swift`, `Me/tests/routine-swift/Tests/RoutineStateTests.swift`
- Modify: `Me/tests/unit/extension-ids.test.ts` (or the test that lists `_shared` files), if it lists them

**Interfaces:**
- Consumes: `vendor/familyfi/src/lib/routine-vectors.json`, after a re-pin to Task 3's branch.
- Produces: `enum RoutineState { static func at(_ pattern: Pattern, now: Date, timeZone: TimeZone) -> State }` with `Pattern`/`State` as `Codable` mirrors of Task 3's types, field names identical, plus `static func slots(_ pattern: Pattern) -> [Slot]`.

- [ ] **Step 1: Write the failing test.** `RoutineStateTests.testEveryVector` decodes each vector and asserts `RoutineState.at` equals `expect`, encoded with sorted keys. It also asserts `slots` equals Task 4's examples.
- [ ] **Step 2:** Run `swift test --package-path tests/routine-swift`; expected FAIL.
- [ ] **Step 3:** Implement it using `Calendar` in the given zone, with the overnight rule from Global Constraints.
- [ ] **Step 4:** Run it; expected PASS. Add the package to `Me`'s macOS CI job beside `tests/watch`.
- [ ] **Step 5:** Commit.

### Task 10: The picker opens on the children's apps (M) — **[test-gated: 1, 2]** — *parallel with T7, T17*

**Files:**
- Modify: `M/modules/familyfi-app-picker/ios/FamilyfiAppPickerModule.swift`, `M/modules/familyfi-app-picker/index.ts`, `M/src/components/ScreenTimeScreens.tsx`
- Modify: `F/src/lib/screen-time-profiles.ts` (`SCREEN_TIME_COPY` lines from Task 2) via a familyfi PR plus re-pin
- Test: `M/tests/unit/app-picker.test.ts`

**Interfaces:**
- Produces:
  - `type NativeAppPicker = { ownDeviceAllowed(): boolean; pick(title: string, header: string, selection: string | null): Promise<…> }`. `allow()` is removed, and `ownDeviceAllowed()` is `authorizationStatus == .approved`.
  - `pickApps` never asks for permission. When `ownDeviceAllowed()` is true it throws `APP_PICKER_OWN_DEVICE`, whose words tell the parent how to switch FamilyFi off under Screen Time on this phone, and to reinstall if that's not enough (per test 1).

- [ ] **Step 1: Write the failing tests.**
  - `pickApps never asks for Screen Time on the parent's phone`: a native mock records no `allow` call.
  - `a phone set up as its own device gets the how-to`: throws `APP_PICKER_OWN_DEVICE`.
- [ ] **Step 2:** Run `pnpm test`; expected FAIL.
- [ ] **Step 3:** Implement it, using `familyActivityPicker(title:headerText:footerText:)` on 26.2+ and `FamilyActivityPicker` below. Header and footer come from Task 2. If test 2 showed that a child's apps disappear when App & Website Activity is off, the footer says it must be on for that child, since the app can't detect it.
- [ ] **Step 4:** Run `pnpm test` and `pnpm run typecheck`; expected PASS. On Nick's phone, the picker lists the children's apps (test 1 again).
- [ ] **Step 5:** Commit. This is a bug fix, so leave auto-merge off and tell Nick it's ready.

### Task 11: Chosen apps as rows with Add apps (M, Me) — **[mock-gated, test-gated: 4]** — *after T10*

**Files:**
- Modify: `M/modules/familyfi-app-picker/ios/FamilyfiAppPickerModule.swift` (a native view `ChosenApps` rendering `Label(token)` rows with a remove control, returning the reduced selection), `M/src/components/ScreenTimeScreens.tsx`
- Reuse: `Me/modules/familyfi-screen-time/ios/AlwaysWorkView.swift` shows the same rows. If both apps need it, move it to a familyfi native module per the shared-native rule.
- Test: `M/tests/unit/screen-time-screens.test.ts`

**Interfaces:**
- Produces: `ChosenApps: ComponentType<{ selection: string; rowHeight: number; onRemove(selection: string, counts: ScreenTimeCounts): void }>`.

- [ ] **Step 1: Write the failing test.** `removing a row saves the smaller pick`: `onRemove` yields a draft whose `pick.counts.apps` dropped by 1.
- [ ] **Step 2:** Run it; expected FAIL.
- [ ] **Step 3:** Implement it to Task 2's layout.
- [ ] **Step 4:** Run it (PASS). Take iPhone and iPad screenshots and publish them.
- [ ] **Step 5:** The design-reviewer reviews, then commit.

### Task 12: Store the pattern and run it from Screen Time (Me) — **Mac, Phones** — *after T3, T4, T9*

**Files:**
- Modify: `Me/modules/familyfi-screen-time/ios/FamilyfiScreenTimeModule.swift`, `Me/modules/familyfi-screen-time/index.ts`
- Create: `Me/targets/_shared/RoutineApply.swift` (writes the one settings store from a `RoutineState`; replaces `ShieldPlan.apply`'s body)
- Modify: `Me/targets/monitor/DeviceActivityMonitorExtension.swift`
- Test: `Me/tests/routine-swift/Tests/RoutineApplyTests.swift` (pure parts), `Me/tests/unit/screen-time-module.test.ts`

**Interfaces:**
- Consumes: `RoutineState.at`, `RoutineState.slots` (Task 9).
- A profile in the pattern with a null `selection` applies its settings only and shields nothing, whatever its `mode` (an `allow` profile with no pick never covers every app). `RoutineApply.swift` and `Me/src/child/shield-plan.ts` both keep that rule; `RoutineApplyTests` pins it for `block` and `allow` (Nick, 2026-12-20: a settings-only profile counts; api-reviewer: owed with the pin).
- Produces (JS):

```ts
/** Stores the pattern and its `appliedAt`, re-registers slots that changed, applies now. Answers what Screen Time refused. */
storePattern(json: string, appliedAt: string): { refused: string[]; covered: boolean };
/** Applies the stored pattern now (app open). */
applyNow(): { covered: boolean };
/** The last pattern's appliedAt, or null. */
appliedAt(): string | null;
```

  App Group keys are `routinePattern` and `routineAppliedAt`. Picks keep `ShieldPlan.picksPrefix`.

  The monitor, on any `familyfi.slot.*` start or end, calls `RoutineApply.apply(RoutineState.at(stored, now: Date(), timeZone: .current))`. The store is `ManagedSettingsStore(named: "familyfi.plan")`, the same name as today, so an upgrade replaces the old plan in place. `clockLock` sets `dateAndTime.requireAutomaticDateAndTime`.

- [ ] **Step 1: Write the failing tests.**
  - `slots that changed are re-registered and unchanged ones left alone`: Swift, with a fake center.
  - `a refused slot reports its rules`.
- [ ] **Step 2:** Run them; expected FAIL.
- [ ] **Step 3:** Implement it. If test 7 failed, an overnight slot registers as two activities, `…-2359` and `…-0000-0700`.
- [ ] **Step 4:** Run the Swift and JS tests (PASS). On a phone: School on at 08:00, off at 15:00, and nothing on Saturday (tests 9–11).
- [ ] **Step 5:** Commit.

### Task 13: Build the pattern from each read, main house only (Me) — **Here** — *after T12; parallel with T14, T15*

**Files:**
- Modify: `Me/src/child/ChildProvider.tsx` (the app-blocking effect), `Me/src/houses/` / `useBlockingHouse` (Screen Time follows `mainId` only)
- Test: `Me/tests/unit/routine-handover.test.ts`, `Me/tests/unit/house-areas.test.ts`

**Interfaces:**
- Consumes: `routinePatternOf`, `routineVersion` (Task 3); `storePattern` (Task 12); the HTTP `Date` header of the Screen Time read (or of the household read when Screen Time isn't read), passed as `appliedAt`. If the app's request helper doesn't expose response headers, add that to it in this task.
- Produces: `export function routineHandOver(last: string | null, approved: boolean, version: string): { hand: boolean; last: string | null }`. It is `nextHandOver`'s rule, keyed on `routineVersion`.

- [ ] **Step 1: Write the failing tests.**
  - `a read with a new pattern hands it over with the read's Date header`;
  - `the same pattern is not handed again`;
  - `keeps last pattern without a push`: no read → nothing handed, and the stored pattern is unchanged;
  - `Screen Time follows the main house even at another house`;
  - `at another house the app shows that house, and an ask for its TV goes there` (from location, and from Wi-Fi without it);
  - `with a second house and location not asked yet, the location page is offered`.
- [ ] **Step 2:** Run `pnpm test`; expected FAIL.
- [ ] **Location stays.** The location page and its About row stay, so the app can tell which house the child is at and show it. Its words change, since apps no longer follow that house (shown to Nick 2026-12-24). It asks for location only while the app is open (Nick, 2026-12-24), because nothing uses it in the background any more; the background request, its wakes and `expo-task-manager` go. (An app without the background mode crashes at launch if `expo-task-manager` restores a location task an earlier version saved, so they go together.)
- [ ] **Step 3:** Implement it, replacing the `shieldPlanOf` hand-over. Keep `withProfiles` and the heads-up as they are; the heads-up uses the phone's zone (`Intl.DateTimeFormat().resolvedOptions().timeZone`) where it computes for this phone.
- [ ] **Step 4:** Run `pnpm test`, `TZ=Pacific/Kiritimati pnpm test` and `pnpm run typecheck`; expected PASS.
- [ ] **Step 5:** Commit.

### Task 14: The phone reports what it applied (Me) — **Here** — *after T5, T12; parallel with T13, T15*

**Files:**
- Modify: `Me/src/child/protection.ts` (beside `tellProtection`), `Me/modules/familyfi-screen-time/ios/FamilyfiScreenTimeModule.swift` (the `authorization` kind, and `unmatched` via `Label`-free token resolution as test 4 found)
- Test: `Me/tests/unit/protection.test.ts`

**Interfaces:**
- Consumes: `MeRoutineReport` (Task 5); `storePattern`'s `refused`; `appliedAt()`.
- Produces: `export async function tellRoutine(request: ApiRequest, deviceId: string, report: MeRoutineReport, last: string | null): Promise<string>`. It sends only when the report changed and returns the kept key.

- [ ] **Step 1: Write the failing tests.**
  - `reports appliedAt, refused, authorization and notices once`;
  - `does not resend an unchanged report`;
  - `reports unmatched picks`;
  - `reports to the main house only` (another house never gets a `routine` report);
  - `lists routine.changed only on an iPhone or iPad` (Android and a TV never; remove the re-pin's `SIGN_UP_KINDS` filter only with this test);
  - `lists routine.changed only when registering with the main house, re-registers when the main house changes, and re-registers without it with the house it leaves` (in `Me/src/state/alerts.ts`);
  - `tells the house it leaves with routine: null, and retries it from a pending list when that house is out of reach` (also with notifications denied and alerts off);
  - `retries a failed sign-up without routine.changed, and never sends routine: null before that sign-up goes through`;
  - `walks every left house on app open with that house's own request, not only the shown or main house` (today `takeBackSignUp` runs only inside `syncAlerts` for those two);
  - `turnOnAlerts after an ask, and the six-hour re-send, leave routine.changed out for a house that isn't the main one` (both pass `ME_ALERT_KINDS` as is today);
  - `with a take-back still waiting at the left house, step 1 is that take-back going through`.
- [ ] **Step 2:** Run them; expected FAIL.
- [ ] **Step 3:** Implement it. `request()` records `"child"` or `"individual"` in the App Group when it is granted.
- [ ] **Step 4:** Run them; expected PASS.
- [ ] **Step 5:** Commit.

### Task 15: The notification extension takes routine pushes (Me) — **[test-gated: 14, 15]** — *after T7, T12*

**Files:**
- Modify: `Me/targets/notification-service/NotificationService.swift`, `AlertEnvelope.swift`, `AlertText.swift`, `expo-target.config.js` (add Family Controls only if test 15 passed and Nick's request to Apple is granted)
- Test: `Me/tests/unit/alerts-contract.test.ts`; a Swift test in `tests/routine-swift` for merging a push into a stored pattern

**Interfaces:**
- Consumes: `RoutinePush` (Task 7).
- Produces: `RoutineMerge.merge(stored: Pattern, push: RoutinePush) -> Pattern`. It replaces `overrides`, replaces `routines` when present, and keeps `profiles`. It writes `routinePending = envelope t` when `routines` were omitted, or when the push's `profiles` version differs from the one stored with the profiles it last read (a change to a profile or `always` alone leaves `overrides` and `routines` as they were, and a newer push may have replaced the one that changed them), so the app re-reads `GET /groups/{id}/screen-time?include=selection` at next open or wake and then stores the `profiles` version that was pending when that read began (a push arriving during the read still differs and reads again; a profile change between push and read costs one extra read); while `routinePending` is set, `appliedAt` keeps its previous value, so a report sent before the re-read never marks the card applied with old routines. Otherwise `appliedAt` becomes the envelope's `t`. With Family Controls on the extension, it also applies now; otherwise the next wake, app open or shield applies it.

- [ ] **Step 1: Write the failing tests.**
  - `merge keeps profiles and replaces overrides`;
  - `a push without routines marks pending and keeps the previous appliedAt`;
  - `a push whose profiles version differs marks pending and keeps the previous appliedAt`;
  - `the routine.changed envelope matches the server's`: the contract test against the vendored `alert-kinds.ts`.
- [ ] **Step 2:** Run them; expected FAIL.
- [ ] **Step 3:** Implement it. The notice uses Task 7's words at `interruptionLevel = .passive` and a collapse id, so one stays.
- [ ] **Step 4:** Run them; expected PASS. On a phone with the app swiped away: a pause reaches the stored pattern (test 14).
- [ ] **Step 5:** Commit.

### Task 16: The block screen names the rule (Me) — **[mock-gated, test-gated: 13]** — *after T13*

**Files:**
- Modify: `Me/targets/shield-config/ShieldConfigurationExtension.swift`, `Me/targets/shield-action/ShieldActionExtension.swift` (apply the stored pattern before acting), `F/src/lib/heads-up.ts` (`HEADS_UP_WORDS` gains the shield line from Task 2, via familyfi PR and re-pin)
- Test: `Me/tests/routine-swift/Tests/ShieldWordsTests.swift`

**Interfaces:**
- Consumes: `RoutineState.on[0]`, the earliest `until`.
- Produces: subtitle "Off during Bedtime · until 7:00 AM", in Task 2's exact words and in the phone's time format.

- [ ] **Step 1: Write the failing test.** `shield names the on rule and its end` uses the `bedtime-before-midnight` vector.
- [ ] **Step 2:** Run it; expected FAIL.
- [ ] **Step 3:** Implement it. The shield configuration applies a pending stored pattern before it draws (next use).
- [ ] **Step 4:** Run it (PASS), take device screenshots, and publish them.
- [ ] **Step 5:** The design-reviewer reviews, then commit.

### Task 17: Settings on a profile (F: schema, API, UI) — **[mock-gated]** — *after T2, T3; parallel with T7–T10*

**Files:**
- Modify: `F/prisma/schema.prisma` (`AppleScreenTimeProfile` gains `denyAppInstallation Boolean @default(false)`, `denyMultiplayerGaming`, `denyAddingFriends`, `denySiri`, `webFilter AppleScreenTimeWebFilter @default(off)` with `enum AppleScreenTimeWebFilter { off adult only }`, `webDomains String[] @default([])`), plus the migration
- Modify: the profile routes, `F/openapi/familyfi.v1.yaml`, `F/docs/api.md`, `F/src/lib/screen-time-profiles.ts` (`ScreenTimeProfile.settings: RoutineSettings`, `ProfileDraft.settings`, `profileChanges`), `F/src/ui/ScreenTimeProfileForm.tsx`, `F/src/lib/routine-pattern.ts` (`routinePatternOf` fills `settings`)
- Test: `F/tests/unit/screen-time-profiles.test.ts`, `F/tests/integration/screen-time.test.ts`, `F/tests/unit/routine-pattern.test.ts` (vectors gain settings)

**Interfaces:**
- Produces: `RoutineSettings` filled from the profile. On the wire `settings` is `RoutineSettings` exactly (one `$ref` in `openapi/familyfi.v1.yaml`, flags `true` or absent, `webFilter` a `oneOf` with `additionalProperties: false`, `domains` `minItems: 1`, `maxItems: 50`): no flat `webFilter`/`webDomains` pair on the wire; the column mapping lives in `screen-time-profiles.ts`. The profile response always carries `settings` (`{}` when nothing is set), outside `?include=selection`. POST create and PATCH both accept it; it replaces the whole object, so an omitted flag or `webFilter` means off. Domains pass the website rule's validator, are normalised with `normalizeDomain` (`src/lib/rules.ts`) and de-duplicated before the 50 cap (Apple's limit). One home per fact: `webDomains` is non-empty if and only if `webFilter = only`; every write stores `[]` when the filter is not `only`. No new route; additive, no `x-min-*` change. Re-pin PRs in `M` (shared form) and `Me` (reads the GET). Reviews of the proposal: db-reviewer and api-reviewer, 2026-12-20, leaner alternatives adopted.

- [ ] **Step 0:** db-reviewer and api-reviewer review the proposal before code.
- [ ] **Step 1: Write the failing tests.**
  - `a profile saves its settings`;
  - `webDomains over 50 is refused 400`;
  - `only with no domains is refused 400`;
  - `domains with a filter other than only is refused 400`;
  - `switching away from only clears the stored domains`;
  - `domains are normalised and de-duplicated before the cap`;
  - `POST creates a profile with its settings`;
  - `PATCH replaces settings: an omitted flag turns it off`;
  - `a settings change changes the ETag`;
  - vector `school-settings` (School on → `settings.denyAppInstallation`, `webFilter only`).
- [ ] **Step 2:** Run them; expected FAIL.
- [ ] **Step 3:** Implement it with Task 2's words.
- [ ] **Step 4:** Run unit tests here, integration in CI, and Playwright on the form (PASS).
- [ ] **Step 5:** Reviewers (design, db, api), then commit, with the re-pin PRs in `M` and `Me`.

### Task 18: Apply settings on the phone (Me) — **[test-gated: 12]** — *after T12, T17*

**Files:**
- Modify: `Me/targets/_shared/RoutineApply.swift`
- Test: `Me/tests/routine-swift/Tests/RoutineApplyTests.swift`

**Interfaces:**
- Consumes: `RoutineState.settings`, `clockLock`.
- Produces: the store's `application.denyAppInstallation`, `gameCenter.denyMultiplayerGaming`, `gameCenter.denyAddingFriends`, `siri.denySiri` and `webContent.blockedByFilter` (`.auto()` for adult; `.all(except: domains)` for only), each set while on and nil otherwise.

- [ ] **Step 1: Write the failing test.** `settings map to the store`, using a recording fake of the settings groups.
- [ ] **Step 2:** Run it; expected FAIL.
- [ ] **Step 3:** Implement it.
- [ ] **Step 4:** Run it (PASS). On a phone during School: App Store installs are off and Safari opens only the typed websites.
- [ ] **Step 5:** Commit.

### Task 19: The relay sends passive pushes (G) — **Nick merges** — *built ahead of T7*

Built as commit `9c2d812` on G's session branch. The relay never sees a kind (it is sealed), so the server says what it wants in cleartext:

**Files:** `G/push/src/send.js`, `G/push/test/relay.test.js`, `G/push/README.md`

**Interfaces:**
- Produces: `POST /v1/send` takes an optional `passive`, which must be `true` when present (anything else is a 400). With it, the APNs body carries `aps["interruption-level"] = "passive"`; push type `alert`, `mutable-content: 1` and the `collapse` passthrough to `apns-collapse-id` are unchanged. Android ignores it.
- Consumed by Task 7's sender: `passive: true`, `collapse: "routine"` for `routine.changed`.

- [x] Tests: passive gives the interruption level; none without it; non-true values refused; `collapse: "routine"` becomes `apns-collapse-id: routine`.
- [ ] Open a PR without auto-merge when Nick asks; it deploys on merge.

### Task 20: Retire the one-shot plan and finish (Me, F) — *last*

**Files:**
- Remove from `Me/src/child/shield-plan.ts`: `PLAN_DAYS`, `PLAN_MAX_WAKES`, `wakeTimes` and the wake hand-over, keeping `picksOf`. Remove the `familyfi.wake.*` handling in the monitor, and `ShieldPlan.swift`'s plan reading in both copies.
- Modify: the Next change widget's "Not up to date" source (`F/src/lib/heads-up.ts` `HeadsUpEntry.unknown`), so it means "no pattern stored"; `F/docs/design.md`; `Me/README.md`; `Me/AGENTS.md` if a rule changed
- Test: `Me/tests/unit/shield-plan.test.ts` (trimmed), `Me/tests/unit/heads-up.test.ts`

- [ ] **Step 1: Write the failing test.** `an upgrade stops every familyfi.wake schedule`: the module's startup removes old wakes.
- [ ] **Step 2:** Run it; expected FAIL.
- [ ] **Step 3:** Implement it, and delete dead code and its tests.
- [ ] **Step 4:** Run `pnpm test`, `pnpm run typecheck`, `pnpm run lint` and the Swift packages; expected PASS. Re-pin `Me` and `M` to familyfi `main` once the familyfi PRs merge.
- [ ] **Step 5:** Commit. Then do the acceptance pass: one real week on Nick's family's phones with FamilyFi Me never opened. Every change is in force on the phone on time (Nick checks the phone, not the card); the card shows applied after FamilyFi Me next opens; `me.routine` alerts appear only for refusals.
