# Block and Unblock One Device Implementation Plan (server and web, 2.4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A parent can block or unblock one device in a family or things group, with the group card's rules, on a 2.4 server and its web app.

**Architecture:** One new table, `RuleDevice`, records what a device is excused from and whether it is blocked on its own; the device's block sits on the group's hidden pause rule. The policy planner decides coverage by device instead of by group. A pure overlay turns a device into a "group of one", so the existing group status and button functions, the web, and FamilyFi Me's reads all use one set of rules.

**Tech Stack:** Next.js App Router, TypeScript, React (react-native-web shared UI), Prisma/PostgreSQL, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-24-device-block-design.md`

**Not in this plan:** familyfi-mobile on its `release/2.4`, and the port to `main` (which also changes `src/server/plugins/filter/plugin-rules.ts` and `src/server/rule-plan.ts`). Each gets its own plan once this one's API is final. The feature is not finished until both land.

## Global Constraints

- Branch `device-block`, cut from `release/2.4`. The pull request targets `release/2.4`. Never merge, never push to `release/2.4`.
- API changes are additive. Version becomes the line's next patch (2.4.2 unless taken).
- A request meant for one device never changes its group.
- "Group actions override single device actions."
- No Online badge on a device; Unblocked during any unblock; Block, not Resume, while the group's own unblock runs.
- Action responses carry only the changed device and the change.
- `RuleDevice` rows for `COUNTRIES_RULE_ID`, `LOCK_DNS_RULE_ID`, quarantine and network-scope rules never exist.
- No policy ever names the computer FamilyFi runs on.
- The migration folder name and SQL are reused unchanged on `main`.
- Tests run through `scripts/test.py run <selection>` (see `scripts/README.md`); the paths below are the selections.

## Review Focus

1. The group's timed pause ends while one device has its own later block: the policy stays, naming only that device. (Task 2)
2. A blocked device moves to another group or becomes unassigned, by any of the four code paths that change `Device.groupId`: its block ends and does not come back if it returns. (Task 1)
3. A group action and a device action arrive together: no device row survives a group action that committed after it. (Task 4)
4. A device is unblocked "until the block ends" from a pause with no end: it stays unblocked until Resume or a group action. (Task 3)
5. Two paired apps, or none, match a child's phone: a phone with no matched device, or one matched to a device outside its own group, reads the group's state. (Task 6)

## Approved screens

Nick approved the web screens on 2026-12-24 (`device-block-v7.html`). They settle these words and choices, for Tasks 5, 7 and 8. A name ending in s takes only an apostrophe ("Games’ devices").

- **The grey line** (`note`, on the device page and pop-up only):
  - its group has one device: `Follows ${group}’s rules`
  - blocked on its own: `Only this device. The rest of Abby’s devices aren’t blocked`
  - blocked with its group: `Blocked with the rest of Cassie’s devices`
  - its group is unblocked: `Unblocked with the rest of Games’ devices`
  - unblocked on its own, or its Block button default lifted, while the group is still blocked: `The rest of Cassie’s devices are still blocked`
  - Limited: `Limited with the rest of Computers’ devices`
  - one other rule lifted for it and nothing blocking: `Only this device. The rest of Abby’s devices still follow every rule`
  - otherwise: `Not blocked. Follows Abby’s rules`
- **Not blocked:** a row shows no badge and no line. The device page shows the group's own line in grey above the note ("School nights at 10:30 PM").
- **Menus:** More time comes first. "Unblock <device>" is in the group card's dropdown on the Family and Things pages, not on the group's own page.
- **Sheet bodies:**
  - Block: `Only this device loses all internet. The rest of Abby’s devices stay as they are.`, then `Cellular data is not affected.` for a person or `The local network still works.` for things.
  - Unblock: `Only this device is unblocked. The rest of Cassie’s devices stay as they are. For… and Until… lift every rule for it for that time, except ones that always block a category, app or website.`
  - Block, more time: `This device stays offline for longer. Unblock brings internet back sooner.`
  - Unblock, more time: `This device stays unblocked for longer. Resume ends it sooner.`
  - One rule: `Unblock Adult content for Office PC?` / `Adult content stops blocking this device only. The rest of Computers’ devices stay as they are.`
  - One rule, more time: `Keep Adult content unblocked for Office PC longer?` / `Adult content stays unblocked for longer. Block brings it back sooner.`
- **A child's ask about one device:** `Unblock` (`ends its block now`) and `Not now`, with no timed answer.
- **Rows:** a row whose dropdown is open is layered above the rows after it.

## File Structure

| File | Responsibility |
| --- | --- |
| `prisma/schema.prisma`, `prisma/migrations/20261224120000_rule_device/migration.sql` | the table |
| `src/server/device-overrides.ts` (new) | reading, clearing and expiring rows |
| `src/server/device-lifts.ts` (new) | the device's verbs |
| `src/lib/device-overrides.ts` (new) | the pure overlay: a device as a group of one |
| `src/lib/device-actions.ts` (new) | a device's badge, line, button, dropdown |
| `src/lib/device-block-writes.ts` (new) | client requests, notices and Undo |
| `src/ui/DeviceBlockButton.tsx`, `src/components/DeviceBlockSheet.tsx` (new) | the button and its sheet |

---

## Order and Parallel Work

| Wave | Tasks | Starts when |
| --- | --- | --- |
| 1 | 0, then 1 | now; 1 waits for 0's reviews |
| 2 | **2, 3 and 5 in parallel** | 1 is done |
| 3 | **4 and 7 in parallel** | 4 needs 3; 7 needs 5 |
| 4 | **6 and 8 in parallel** | 6 needs 3, 4 and 5; 8 needs 3, 4, 5, 7 and Nick's yes to Task 0's mocks |
| 5 | 9 | everything else is done |

Task 2 blocks only Task 9, so it can run beside any of waves 2 to 4. Tasks in the same wave change no file in
common. To keep that true, Task 1 declares every shared type and Task 5 declares the ask sheet's new choice;
a task that needs to change a file another running task owns stops and says so.

Parallel tasks each get their own worktree cut from `device-block`, since one test run that starts things runs
per worktree. Merge a wave into `device-block` in task order, then run that wave's test files together before
starting the next.

---

### Task 0: Approvals before code

**Depends on:** nothing. **Parallel with:** nothing; Step 3 may finish while Tasks 1 to 7 run.


- [ ] **Step 1:** Give `db-reviewer` the spec's Data section and Task 1's model. Give `api-reviewer` the spec's API section and Task 3's routes. Include what was considered: the group's `unblock` and rule verbs with a `device` field were rejected because `UntilBody` and `ResumeBody` drop unknown fields, so a released server would act on the whole group; `PATCH /devices/{mac}` cannot express "until the block ends", extend, or Undo.
- [ ] **Step 2:** Settle their findings. Bring any conflict to Nick before coding.
- [ ] **Step 3:** Mock, on the real components, the two things not drawn yet: the group card's dropdown with "Unblock Nintendo Switch", and the device's Block and Unblock sheets. Get Nick's yes.

### Task 1: The table and its lifetime

**Depends on:** Task 0, Steps 1 and 2. **Parallel with:** nothing.

**Files:**
- Modify: `prisma/schema.prisma`, `src/lib/types.ts`, `src/server/devices.ts` (`assignDevice`), `src/server/familyfi-computer.ts:78`, `src/server/groups.ts:275`, `src/server/rules.ts` (`saveRule`), `src/server/reconciliation.ts` (`tick`)
- Create: the migration, `src/server/device-overrides.ts`
- Test: `tests/integration/device-overrides.test.ts`

**Interfaces, produces:**

```prisma
/// What one device does apart from its group. On an ordinary rule: the rule lifted for this device
/// alone, `pause` for that rule or `allow` for an unblock. On its group's hidden pause rule, whose
/// pause blocks: `pause` is the device's own block, `allow` leaves it out of the group's pause.
model RuleDevice {
  ruleId      String
  rule        Rule               @relation(fields: [ruleId], references: [id], onDelete: Cascade)
  deviceId    String
  device      Device             @relation(fields: [deviceId], references: [id], onDelete: Cascade)
  kind        RuleLiftKind
  until       DateTime?          @db.Timestamptz(3)
  /// Who did it, as they were named then.
  byAccountId String?
  byName      String?
  @@id([ruleId, deviceId])
  @@index([deviceId])
}
```

The back-relations are `Rule.devices` and `Device.rules`, as `Rule.groups` and `Group.rules` are named. No new enum:
the API's `block` is the hidden rule's `pause` row (`publicDevice` names it).

```ts
// src/server/device-overrides.ts. All use prisma(), so they join an open withTransaction.
export function liveOverride(row: { until: Date | null }, now: Date): boolean; // until null, or after now
export async function clearDeviceOverrides(where: { deviceIds: string[] } | { groupId: string; ruleId?: string }): Promise<number>;
export async function expireDeviceOverrides(now: Date): Promise<void>;
```

```ts
// src/lib/types.ts: every shared type, declared here so later tasks can run in parallel
export type DeviceOverride = { ruleId: string; kind: "allow" | "pause" | "block"; until: string | null; by: Actor };
// Device gains:   overrides?: DeviceOverride[]            live rows only, left out when empty; the hidden rule reads "internet"
// GroupAsk gains: deviceMac?: string                      the one device an ask to unblock is about, when only it is blocked
```

`{ groupId }` means rows of devices now in that group; `ruleId` narrows it to one rule.

- [ ] **Step 1: Write failing tests** in `tests/integration/device-overrides.test.ts`:
  - "deletes rows whose time has passed and keeps the rest": rows ending one minute ago, in one minute, and never; after a sync pass, the last two remain.
  - "ends a device's rows when it changes group": `assignDevice` to another group, and to `null`; 0 rows. Assigning it back leaves 0 rows.
  - "keeps rows when a device is assigned to the group it is already in": 1 row.
  - "ends rows when its group is deleted", "when an import resets devices", "when the device turns out to run FamilyFi": 0 rows each.
  - "ends rows when a rule stops covering the group": `updateRule` with `groupIds` without it; 0 rows for that rule, the device's other rows kept.
  - "deleting the rule or forgetting the device removes the rows": 0 rows.
- [ ] **Step 2:** Run `tests/integration/device-overrides.test.ts`. Expected: FAIL, no `ruleDevice` on the client.
- [ ] **Step 3:** Add the model, its relations on `Rule` and `Device`, and the migration. Implement the module. Call `clearDeviceOverrides` in the same transaction as each `groupId` change listed above, only where the group really changes. Call `expireDeviceOverrides(now)` in `tick` beside the `ruleGroup` expiry.
- [ ] **Step 4:** Run the test file: PASS. Run `make db-drift db-upgrade`: both pass.
- [ ] **Step 5:** Commit: `Record what one device does apart from its group`.

### Task 2: The gateway names devices one by one

**Depends on:** Task 1. **Parallel with:** 3, 5, and then 4, 6, 7, 8.

**Files:**
- Modify: `src/server/unifi/plan-rules.ts`, `src/server/reconciliation.ts` (the `rules` query and `planRulePolicies` input)
- Test: `tests/unit/plan-rules.test.ts`, `tests/integration/reconcile-paths.test.ts`

**Interfaces, produces:** `PlanRule` gains `liftedMacs: string[]` (live rows that lift it: any on an ordinary rule, `allow` on a system rule) and `blockedMacs: string[]` (a system rule's live `pause` rows).

Coverage, for a group-scope rule:
- An ordinary rule: `live` is each covered device whose group is not in `liftedGroupIds` and whose MAC is not in `liftedMacs`.
- A system rule: `live` is the blocked devices, plus, while the rule is enabled and not `paused`, every device not in `liftedMacs`. A blocked device is always live.
- The `rule.system && !rule.enabled` early exit applies only when `blockedMacs` is empty. When the rule is off, `macs` holds only the blocked devices, so other zones get no policy.
- A system rule's policy is `enabled` when `live` is not empty. Ordinary rules keep today's expression.

- [ ] **Step 1: Write failing tests** in `plan-rules.test.ts`, with two devices `…:01` and `…:02` in `g1` (`[enabled, macAddresses]` for each policy):
  - rule with `liftedMacs: [01]` → `[[true, [02]]]`
  - rule with both lifted → `[[false, [01, 02]]]`
  - system rule off, `blockedMacs: [01]` → `[[true, [01]]]`
  - system rule off, nothing blocked → `[]`
  - system rule on, `liftedMacs: [01]` → `[[true, [02]]]`
  - system rule on and `paused` (a break), `blockedMacs: [01]` → `[[true, [01]]]`
  - system rule off, `blockedMacs: [01]`, `02` in `zone-2` → one policy, in `zone-1`
  - `blockedMacs` holding `familyfiMac` → `[]`
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement, and feed both lists from live `RuleDevice` rows. Ignore a row whose device is not in a group the rule covers.
- [ ] **Step 4: Add integration tests** in `reconcile-paths.test.ts` against the mock gateway: a device blocked in a group never blocked before gets one policy with its MAC; when the group's timed pause ends first, the same policy stays with only that MAC and one PUT is sent; when the device's block ends too, the policy is deleted.
- [ ] **Step 5:** Run both files: PASS. Commit: `Lift and block one device on the gateway`.

### Task 3: The device's verbs

**Depends on:** Task 1. **Parallel with:** 2, 5.

**Files:**
- Create: `src/server/device-lifts.ts`, and `route.ts` under `src/app/api/v1/devices/[mac]/` for `unblock`, `unblock/end`, `unblock/extend`, `rules/[ruleId]/pause`, `rules/[ruleId]/resume`, `rules/[ruleId]/extend`
- Modify: `src/server/devices.ts` (`publicDevice` and its queries), `src/server/device-scope.ts`, `openapi/familyfi.v1.yaml`, `docs/api.md`, `tests/integration/authorization-matrix.test.ts`
- Test: `tests/integration/device-block.test.ts`, `tests/unit/device-scope.test.ts`

**Interfaces, produces:**

```ts
// src/server/device-lifts.ts; each returns { device: PublicDevice, change }
export async function unblockDevice(session, action: UnblockAction, mac: string, body: LiftBody);
export async function liftDeviceRule(session, action: "pause" | "resume" | "extend", target: { mac: string; ruleId: string }, body: LiftBody);
```

Behaviour, each in one `withTransaction` that first locks the device's `Group` row `FOR UPDATE`:
- **Block** (`rules/internet/pause`): delete all the device's rows, then write the hidden rule's `pause` row (the API's `block`) with `until`. Create the hidden rule switched off if the group has none, exactly as `liftGroupInternet` upserts it.
- **End a block** (`rules/internet/resume`): delete the `block` row. **More time** (`rules/internet/extend`): add minutes to it.
- **Unblock**: delete the `block` row. Use `unblockTargets` for the group, leaving out rules this device has a `pause` row on. No time: `allow` on each target blocking now until its windows end. With a time: `allow` on every target until then. If the group's pause is set (`pauseOf(...).set`, so also while a yes gives it a break), also `allow` on the hidden rule, until the time, or until the pause's `expiresAt` when no time is given. If only the device's own block was blocking and no time was given, write nothing.
- **Unblock end**: delete the `allow` rows. **Unblock extend**: every timed `allow` row gets the latest end plus the minutes, as the group's does.
- **One rule** (`rules/{id}/pause|resume|extend`): the device's `pause` row, as `liftRule` does for a group.

Errors: 404 `not_found` (device, or a rule that does not cover its group), 409 `no_group`, and the group's own `not_blocked`, `not_unblocked`, `not_paused`, `indefinite`, `rule_off`, `pause_changed`; 400 `invalid_request` for a past `until` or an `askId`.

The new bodies are strict: an unknown field answers 400.

Callers: the same as the group's versions in the authorization matrix, without `app-watch` and `app-controls`. Add one pattern, `DEVICE_BLOCK_VERBS`, to the full app's, `agent:rulesOnly`'s and `agent:full`'s lists, not to `rulesOnly()`.

- [ ] **Step 1: Write failing tests** in `device-block.test.ts` on a group with two devices, an always-on Social rule, a Gaming window on now, and Video as Block button default:
  - blocking one device: its `overrides` equal `[{ ruleId: "internet", kind: "block", until, by }]`, the other device has no `overrides` key, and `GET /groups/{id}` has the same body before and after.
  - unblock with no time: rows on Gaming and Video only, Gaming's `until` is its window end.
  - unblock with a time: also a scheduled rule whose window has not started; never Social, Lock DNS or Block countries.
  - group paused with no end, unblock with no time: `allow` on `internet` with `until: null`, still live an hour later, and the group is still paused.
  - group paused until 6 PM, unblock with no time, then the group's `extend`: the device's `until` is still 6 PM.
  - group's pause on a break until 4 PM, device unblocked until 6 PM: the device's `allow` on `internet` lasts until 6 PM.
  - blocking an unblocked device leaves exactly one row.
  - each error above, once.
  - the response's keys are exactly `device` and `change`.
- [ ] **Step 2:** Run it. Expected: FAIL, 404.
- [ ] **Step 3:** Implement the module, routes, `overrides`, scope pattern, matrix rows and the OpenAPI paths and `DeviceOverride` schema.
- [ ] **Step 4:** Run the two test files, `tests/integration/authorization-matrix.test.ts`, `tests/contract/openapi.test.ts` and `make test-api`. Expected: PASS, no breaking change.
- [ ] **Step 5:** Commit: `Let a device be blocked and unblocked on its own`.

### Task 4: Group actions override

**Depends on:** Task 3 (same test file, contract file and verbs). **Parallel with:** 2, 7.

**Files:**
- Modify: `src/server/group-internet.ts`, `src/server/group-unblock.ts`, `src/server/rule-lifts.ts` (`liftRule` with a `groupId`), and the affected descriptions in `openapi/familyfi.v1.yaml` and `docs/api.md`: group actions clear their devices' own rows, and `not_blocked` means nothing in the group is blocked
- Test: `tests/integration/device-block.test.ts`

**Interfaces, consumes:** `clearDeviceOverrides({ groupId, ruleId? })`.

| Group request | Clears |
| --- | --- |
| `internet` pause, resume, allow, disallow; `unblock`; `unblock/end` | all rows of its devices |
| one rule's pause, resume, allow, disallow | that rule's rows |
| any `extend`; a rule paused for everyone | nothing |

- [ ] **Step 1: Write failing tests:** one case per table row, with one device blocked and one lifted; plus:
  - a group `unblock` when only a device is blocked answers 200, not 409, and leaves no rows
  - a group `unblock` with nothing blocked anywhere still answers 409 `not_blocked`
  - a refused action (`until` in the past) leaves the rows
  - a yes by `askId` to the group's pause clears them
  - a device block and a group block sent together with `Promise.all`, 10 times: afterwards either no row exists, or the device's change has the later revision
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Put each group write in one `withTransaction` that locks the `Group` row first, and clear after the write is accepted, even when the group's own state did not change.
- [ ] **Step 4:** Run it with `tests/integration/asks.test.ts` and `tests/integration/group-detail-api.test.ts`: PASS. Commit: `A group's actions override its devices' own`.

### Task 5: What a device shows

**Depends on:** Task 1. **Parallel with:** 2, 3.

**Files:**
- Create: `src/lib/device-overrides.ts`, `src/lib/device-actions.ts`
- Modify: `src/lib/display.ts` (`cardNoteLine`), `src/lib/group-actions.ts` (`GroupMenuItem`, `groupHeaderActions`), `src/lib/display-vectors.ts`, `src/ui/group-card-controls.ts`, `src/lib/group-ask.ts`, `tests/fixtures/display-vectors.json`
- Test: `tests/unit/device-actions.test.ts`, `tests/unit/display-vectors.test.ts`, `tests/unit/group-ask.test.ts`

**Interfaces, produces:**

```ts
// src/lib/device-overrides.ts
/** The device as a group of one: its rows laid over its group's pause and each rule's lift. */
export function asOwnGroup(device: Pick<Device, "overrides">, group: Group, rules: Rule[], now: Date): { group: Group; rules: Rule[] };
export function ownBlock(device: Pick<Device, "overrides">, now: Date): DeviceOverride | null;
export function ownUnblock(device: Pick<Device, "overrides">, now: Date): GroupLiftState | null; // latest live `allow`

// src/lib/device-actions.ts
export type DeviceStatus = { badge: "blocked" | "unblocked" | "limited" | null; detail: string; change: GroupStatusParts["change"]; note: string };
export function deviceStatus(device: Device, group: Group, rules: Rule[], timezone: string, now: Date): DeviceStatus;
export function deviceHeaderActions(device: Device, group: Group, rules: Rule[], timezone: string, now: Date): { action: GroupActionSpec; more: GroupActionSpec | null; menu: GroupMenuItem[] };

// changed
export function cardNoteLine(group: Group, windows: InternetWindow[], devices?: Device[], now?: Date): string;
// AskSheetRequest in src/lib/group-ask.ts gains { kind: "unblockDevice"; mac: string } (Task 7 sends it)
// groupAskLine and askSheetTitle gain a last, optional devices?: Pick<Device, "mac" | "name" | "hostname">[], for the name
// GroupMenuItem's run gains "unblockDevice", with deviceMac; groupHeaderActions gains a last, optional devices?: Device[]
```

`asOwnGroup`: `block` sets `suspension` to active with the row's end and person, without `resumesAt`, and makes `allowance` inactive, unless the group's own pause blocks now and ends later or never, which then stays (no More time, since it would extend only the shorter block); `allow` on `internet` makes it inactive; any other row becomes that rule's `groupPauses` entry for the group, unless the group's own lift ends later or never. Order for the button: own block, then anything still blocking, then the default lifted for this device alone, then own unblock, then Block. The device's own block alone: Unblock ends it at once (`unblockNow`). Its group's pause: Unblock opens the sheet (`unblock`), even when the pause alone blocks it, since the pause's end is one of its choices. While the lift is the group's, drop "Block <rule> again".

- [ ] **Step 1: Write failing tests.** Add a `devices` section to the vectors, skipped by the watches, and run it from `display-vectors.test.ts`. One vector for each row, with exact text:
  - not blocked: badge `null`, button `Block`, note `Not blocked. Follows Abby’s rules`
  - blocked with its group: `Blocked`, `Until 12:39 PM by Nick`, `Unblock`, note `Blocked with the rest of Cassie’s devices`
  - unblocked on its own: `Unblocked`, `Unblocked until 12:39 PM by Nick`, `Resume`, menu starts `More time`, note `The rest of Cassie’s devices are still blocked`
  - default lifted for it: `Unblocked`, `Streaming TV unblocked until 11:46 AM by Nick`, `Block`, menu starts `More time`
  - blocked on its own: `Blocked`, `Until 11:51 AM by Nick`, `Unblock`, menu starts `More time`, note `Only this device. The rest of Abby’s devices aren’t blocked`
  - its group unblocked: `Unblocked`, the group's line, `Block`, menu without `Block internet` or any `again`
  - a scheduled rule blocking: `Limited`, the group's line, `Unblock`
  - one non-default rule lifted from the dropdown: badge `null`, menu has `Block Social again`
  - In `device-actions.test.ts`: `cardNoteLine` gives `2 devices, 1 unblocked`, `3 devices, 1 blocked`, `5 devices, 1 blocked, 2 unblocked`, and today's text with no overrides; an expired row changes nothing; the group's menu has `Unblock Nintendo Switch` last when the Switch is blocked on its own, and the group's button is unchanged.
  - In `group-ask.test.ts`, for an ask with `deviceMac`: `groupAskLine`: `Asked to unblock Cassie’s iPad`; `askSheetTitle`: `Cassie asked to unblock Cassie’s iPad`; its options are `Unblock` (`unblockDevice`) and Not now, even when the child asked for a length, since ending the device's own block does not bring it back.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement on top of `groupStatusParts`, `groupHeaderActions` and `rulesToUnblock`. Do not copy their conditions.
- [ ] **Step 4:** Run them plus `tests/unit/group-actions.test.ts` and `tests/unit/display.test.ts`: PASS with no existing vector changed. Commit: `Say what one device does, by its group's rules`.

### Task 6: FamilyFi Me

**Depends on:** Tasks 3, 4 (same `group-internet.ts`) and 5. **Parallel with:** 2, 8.

**Files:**
- Modify: `src/server/child-day.ts`, `src/app/api/v1/groups/route.ts`, `src/app/api/v1/groups/[id]/route.ts`, `src/app/api/v1/rules/route.ts`, `src/server/asks.ts`, `src/server/group-internet.ts` (`liftForAsk`), `src/server/device-lifts.ts`, the ask alert copy in `src/lib/alert-copy.ts`, `openapi/familyfi.v1.yaml`
- Test: `tests/integration/asks.test.ts`, `tests/integration/me-device.test.ts`

**Interfaces, consumes:** `asOwnGroup`, `ownBlock`, `unblockDevice`. **Produces:** `askingDevice(pairedDeviceId: string, groupId: string): Promise<Device | null>` in `child-day.ts`, by `PairedDevice.networkMac` (a `me-watch` uses its phone's), null unless that device is in `groupId`; fills `GroupAsk.deviceMac` for parents, never for the child's own reads (`groupForChild` leaves it out), while the asking device has its own live block and nothing blocks its group.

- [ ] **Step 1: Write failing tests:**
  - an unblocked iPad in a paused group: its phone app's `GET /groups/{id}` has `suspension.active: false`; the parent's does not; a shared Thing it reads is untouched
  - a blocked device in an open group: `suspension` active, with the block's end and person; in a group on a break, no `resumesAt` and no allowance; the answer to filing an ask shows the same
  - its `GET /rules` carries the device's lifts in `groupPauses`, and no other device's
  - no matched device, or one in another group: the group's own state
  - asking when only the device is blocked is accepted and closes with the block; the parent's `ask.deviceMac` is it, the child's read has no such field, and the alert names it
  - the parent's `POST /devices/{mac}/unblock` answers it yes; the group's rows and rules are unchanged
  - `resume` on the group's `internet` with that `askId`, with or without `until`, answers 409 `still_blocked`, changes nothing and leaves the ask waiting
  - asking while both the group and the device are blocked: no `deviceMac`; the group's Unblock answers it and clears the device's rows
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. `Ask` gains no column. A device's change prompts its matched phone to read again as a group's change does; test it beside the group's.
- [ ] **Step 4:** Run them with `tests/unit/child-day.test.ts`: PASS. Commit: `Tell a child's phone its own device's state`.

### Task 7: Client requests and sheets

**Depends on:** Task 5. **Parallel with:** 2, 4.

**Files:**
- Create: `src/lib/device-block-writes.ts`
- Modify: `src/lib/group-pause-sheet.ts` (`groupSheet`), `src/lib/pause-sheet.ts`, `src/lib/group-writes.ts` (`answerAsk`)
- Test: `tests/unit/device-block-writes.test.ts`, `tests/unit/group-pause-sheet.test.ts`

**Interfaces, produces:**

```ts
export function deviceSheet(device: Device, group: Group, rules: Rule[], target: GroupPauseSheetTarget, timezone: string, now: Date, recent?: CustomPause | null): ReturnType<typeof groupSheet>;
export function applyDeviceSheet(mutate: Mutate, device: Device, group: Group, target: GroupPauseSheetTarget, request: PauseSheetRequest, timezone: string, now?: Date): ReturnType<Mutate>;
export function runDeviceHeaderAction(mutate: Mutate, device: Device, run: "unblockNow" | "resume" | "resumeRule", ruleId?: string): ReturnType<Mutate>;
```

Choices and times are `groupSheet`'s for `asOwnGroup`, with one more on Unblock while the group's pause blocks the device: first, `Until 12:39 PM` / `when Cassie’s block ends`, or `Until I resume` / `no end time` when any of what blocks it has no end; it sends no `until`. More time reads `Keep ${name} blocked longer?` and `Keep ${name} unblocked longer?`. Copy, with `name` the device's shown name:
- Block: `Block all internet for ${name}?` / `Only this device loses all internet. The rest of ${group.name}’s devices stay as they are.`
- Unblock: `Unblock ${name}?` / `Only this device is unblocked. The rest of ${group.name}’s devices stay as they are.`
- Notices: `All internet blocked for ${name} until 6:00 PM.`, `${name} unblocked until 12:39 PM.`, `${name} unblocked until the block ends.`, each with Undo, except an unblock that ended the device's own block.

- [ ] **Step 1: Write failing tests:** each run sends exactly one request, to a path starting `/api/v1/devices/`, with the group verb's body; `answerAsk` with `unblockDevice` sends `POST /devices/{mac}/unblock` with no body; Undo of a block is `rules/internet/resume` and of an unblock is `unblock/end`; the copy above, for a family and a things group; a group Block or Unblock drops `overrides` from its devices in the store at once, through `mutate`'s `optimistic`.
- [ ] **Step 2:** Run them: FAIL. **Step 3:** Implement. **Step 4:** Run them: PASS.
- [ ] **Step 5:** Commit: `Send a device's block and unblock`.

### Task 8: The web

**Depends on:** Tasks 3, 4, 5, 7, and Task 0 Step 3. **Parallel with:** 2, 6.

**Files:**
- Create: `src/ui/DeviceBlockButton.tsx`, `src/components/DeviceBlockSheet.tsx`
- Modify: `src/ui/GroupDevicesCard.web.tsx`, `src/ui/DeviceDetailContent.tsx`, `src/components/DeviceDetail.tsx`, `src/components/DeviceDetailModal.tsx`, `src/components/GroupDetail.tsx`, `src/components/GroupCard.tsx`, `src/components/PauseSheet.tsx`, `src/ui/GroupCardHeader.tsx`, `src/ui/ExpandingGroupCard.tsx`, `src/ui/GroupCardFrame.tsx`, `src/app/globals.css`
- Test: `tests/browser/device-block.spec.ts`

**Interfaces, consumes:** `deviceStatus`, `deviceHeaderActions`, `deviceSheet`, `applyDeviceSheet`, `runDeviceHeaderAction`. `DeviceDetailContent` and `GroupDevicesCard` take the control through props, so familyfi-mobile, which shares them, shows nothing new until it passes them.

Read the relevant guide in `node_modules/next/dist/docs/` first. The layout is `device-block-v7.html`: badge beside the name, the line under it, then the type; `CardButton` or `CardMenuButton` at the right on a wide screen and under the text on a phone.

- [ ] **Step 1: Write the failing browser test**, at 1280 and 390 wide, for Cassie (family) and TV (things): block one device from its row, see `Blocked` on it and not on its neighbour; reload, still so; Unblock it; use its dropdown without leaving the page; use the button by keyboard; open its page, pop-up and see the same badge and line; block the group and see the device's own state gone; the group card shows `1 blocked` and its dropdown's `Unblock <device>` works. No horizontal scroll at 390.
- [ ] **Step 2:** Run it: FAIL. **Step 3:** Build it. A tap on the button or its dropdown must not follow the row's link, and the dropdown must not be clipped by the card. An unassigned device and FamilyFi's own computer show no button.
- [ ] **Step 4:** Run it: PASS. Look at both sizes, light and dark, against the mocks.
- [ ] **Step 5:** Commit: `Block and unblock a device on the web`.

### Task 9: Docs, version and handoff

**Depends on:** all others. **Parallel with:** nothing.

**Files:** `docs/group-states.md`, `docs/design.md`, `docs/invariants.md`, `docs/architecture.md`, `docs/api.md`, `package.json`, `openapi/familyfi.v1.yaml`, and the `API_VERSION` and `MCP_VERSION` constants

- [ ] **Step 1:** Add a "One device" section to `group-states.md` with the spec's two tables; the badge, button and dropdown decisions to `design.md`; and "a group's action overrides its devices' own" with its tests to the pauses entry in `invariants.md`, keeping the one-line count as `tests/unit/invariants.test.ts` requires.
- [ ] **Step 2:** Raise the four versions to the next 2.4 patch. Run `tests/unit/openapi-version.test.ts` and `tests/unit/openapi-floors.test.ts`: PASS, floors unchanged.
- [ ] **Step 3:** Run what the validate-change skill selects against `origin/release/2.4`, once.
- [ ] **Step 4:** Run `reviewer`, `design-reviewer`, `db-reviewer` and `api-reviewer`; settle findings.
- [ ] **Step 5:** Show Nick the exact database and API changes. Open the pull request into `release/2.4` only after he says yes, with this plan in its description.
- [ ] **Step 6:** Ask Nick before the real-gateway check: one device blocked and unblocked while another in its group is not.
- [ ] **Step 7:** Write the familyfi-mobile plan and the `main` port plan.
