# Group states

How a group behaves (pause, break, unblock, rule lifts, allowances, rule pauses and asks), and what
its card shows: badge, status line, button, dropdown, ask strip and every Block switch outside the
card.

**Read this when** you change how a group is blocked or unblocked, on the server or on any client, or
what a group's card, its Block switch, Siri or Home Assistant says about it.

How the card looks (colours, sizes, the dropdown's layout) is [design.md](design.md). What each
request changes on the UniFi gateway is [architecture.md](architecture.md#what-each-group-request-does-on-the-gateway).

- This file is the single source of truth for how groups behave. If the code and this file disagree,
  one of them is a bug: fix it, or change both in the same commit.
- The tables are authoritative. The diagram is only a picture of the button table.
- Code is named by function and file, never by line.
- Every row of the [Examples](#examples) table names its case in `tests/fixtures/display-vectors.json`.
  A new example there needs a new vector case first.

## Glossary

Each concept has one term, used everywhere in this file. Rules in the examples are named Video,
Social and Gaming.

| Term | Meaning | Code name |
| --- | --- | --- |
| **Group** | A person (`family`) or a collection of equipment (`things`) whose devices share network controls. | `Group` |
| **Rule** | Blocks all internet, a category, apps or websites for the groups it covers, always or in windows. | `Rule` |
| **Window** | One stretch of time a scheduled rule blocks in. | `RuleWindow` (`src/lib/rules.ts`), `isWindowActive` in `src/lib/rule-windows.ts` |
| **Internet rule** | A rule that blocks all internet, in windows or always. A group may have none. | `Rule.kind: "internet"` |
| **Scheduled rule** | A category, app or website rule that blocks only in its windows. | `kind` ≠ `internet`, `mode: "scheduled"` |
| **All-day rule** | A category, app or website rule that is always on. It is how the group is set up, not a block on it. | `standingRule` in `src/lib/group-actions.ts` |
| **Built-in rule** | A rule FamilyFi provides: Lock DNS, Block countries, Household protections and quarantine. | `Rule.builtIn` (`dns`, `countries`, `protections`, `quarantine`) |
| **Default** | The group's Block button default: one of its own category, app or website rules, picked so the card's button controls it. Optional. | `Group.blockButtonRuleId`, read through `blockButtonRule` in `src/lib/group-actions.ts` |
| **Pause** | The group's own block of all internet, until a time or until ended. | `Rule.systemGroupId` (the group's hidden block rule), read by clients as `Group.suspension` |
| **Break** | A pause stops blocking until a time, then blocks again until its own end. Given only by a yes to a child's ask for a length. | The block rule's `pauseActive` and `pauseUntil`; `Group.suspension.resumesAt` |
| **Rule lift** | One rule stops applying to one group, until a time or until put back. | `RuleGroup.pauseKind: pause` |
| **Allowance** | One rule stops applying to one group, by default until its active windows end. | `RuleGroup.pauseKind: allow` |
| **Unblock** | The pause ends, and each rule [Unblock lifts](#what-unblock-lifts) gets an allowance, until a time. Resume ends its allowances together; More time gives the timed ones one end. | `unblockGroup` in `src/server/group-unblock.ts`; read by `groupUnblock` in `src/lib/group-actions.ts` |
| **Rule pause** | One rule stops applying to every group it covers, until a time or until ended. | `Rule.pauseActive` with `Rule.pauseKind` `pause` or `allow`; `rulePaused` in `src/lib/rules.ts` |
| **Lifted for the group** | The rule has a rule lift or an allowance for the group. To *lift* a rule is to give it one. | `groupLift` in `src/lib/rules.ts` |
| **Blocking** | A rule that blocks the group now and that its Unblock would lift (see [Blocking](#blocking)). | `rulesToUnblock` in `src/lib/group-actions.ts` |
| **Ask** | A child's request from FamilyFi Me to be unpaused, to unblock a shared Thing, or for time off a rule or one item of a filter rule. | `Ask`, read by clients as `Group.ask` |
| **Blocked** | The group is in the state its Block button puts it in (see [What Blocked means](#what-blocked-means)). | `groupStatusParts(...).badge === "blocked"` |
| **Card** | A group's card on the web, the phone and the Watch, and the group's page, which shares its badge, line and button. | `groupCardControls` in `src/ui/group-card-controls.ts` |

## What Blocked means

- A group is **Blocked** when it is in the state its Block button puts it in.
- Without a default, Blocked means all internet is off: the group is paused, or an internet rule is
  blocking.
- With a default, Blocked also means the default is blocking: TV with Video as its default is Blocked
  while Video blocks it, though the TV still has the internet.
- With a default, Blocked never means only "all internet is off".
- Every surface uses this one meaning: the card's badge on the web, the phone and the Watch, the
  Control Center control, the Quick Settings tile, Siri's Block, and Home Assistant's Blocked switch
  and Status.
- In code it is the badge (`groupStatusParts` in `src/lib/group-actions.ts`), and `blockSwitch` in
  `src/lib/block-switch.ts` is that badge for every switch.
- An all-day rule that is not the default never makes a group Blocked.
- Unblock never lifts an all-day rule that is not the default.

**A rule goes by its own name.**

- Every client (the card's status line, schedule and dropdown, the sheets, asks, the Watch,
  FamilyFi Me, Home Assistant and phone alerts) calls a rule by the name a parent gave it
  ("Streaming TV").
- No client calls a rule by the categories, apps or websites inside it ("Video and Social").
- An internet rule goes by its active window's name ("Dinner").
- The category marks and a group's App rules marks are the exception: they show what is blocked (a
  category, or the app, "TikTok"). Their sheet still names the rule ("Turn off Streaming TV").

## Part 1: How groups behave

### Group controls

Every group control turns a rule on or off, for one group or for every group the rule covers, until
a time.

| Control | What it does | Scope | How it ends | Requests | Code field |
| --- | --- | --- | --- | --- | --- |
| **Pause** | Turns on the group's hidden block rule, which blocks all internet. | One group | At its time; Unblock; `resume` on `internet`; `allow` on `internet` | `POST /groups/{id}/rules/internet/pause`, `/resume`, `/extend` | `Rule.systemGroupId`, `Rule.expiresAt`; `Group.suspension` |
| **Break** | Turns the block rule off until a time; then the pause blocks again until its own end. | One group | At its time; Resume (`/unblock/end`), which puts the pause back at once; a new pause; `resume` on `internet`, which ends the pause; `allow` on `internet` or Unblock with something to lift, which end the pause | `POST /groups/{id}/rules/internet/resume` with `askId` and `until`, only as a yes to an ask | Block rule's `pauseActive`, `pauseUntil`; `Group.suspension.resumesAt` |
| **Unblock** | Ends the pause, and gives an allowance on each rule [Unblock lifts](#what-unblock-lifts). | One group | Each allowance at its time; Resume (`/unblock/end`) ends all of them; More time (`/unblock/extend`) gives every timed one the same new end | `POST /groups/{id}/unblock`, `/unblock/end`, `/unblock/extend` | `RuleGroup.pauseKind: allow` on each lifted rule |
| **Rule lift** | Turns one rule off for the group. | One group | At its time; Block <rule> again or the card's Block (B2), which is `resume`; More time is `extend` | `POST /groups/{id}/rules/{ruleId}/pause`, `/resume`, `/extend` | `RuleGroup.pauseKind: pause` |
| **Allowance** | Turns one rule off for the group. On `internet`, one allowance on each of the group's internet rules blocking now; with a time, also those not blocking now. Rules switched off, under a rule pause or under a rule lift are left out. | One group | At its time, by default when the rule's active windows end; `disallow`; Resume (`/unblock/end`); a pause, for allowances on internet rules | `POST /groups/{id}/rules/{ruleId}/allow`, `/disallow` (`ruleId` `internet` for the internet rules) | `RuleGroup.pauseKind: allow` |
| **Rule pause** | Turns one rule off for everyone it covers. | Every group the rule covers | At its time; `resume` (kind `pause`) or `disallow` (kind `allow`) | `POST /rules/{id}/pause`, `/resume`, `/extend`, `/allow`, `/disallow` | `Rule.pauseActive`, `Rule.pauseKind` |
| **Ask** | A child asks to be unpaused, or for time off a rule. A parent's yes is one of the controls above. The break and a rule's allowance carry the ask's `askId`; an Unblock yes is the card's own Unblock, and the server answers the ask once nothing it is about blocks the group. | One group, or a Thing shared with children | Answered yes or no; `ended` when what it asked about ended first; `timedOut` at `expiresAt` | Filed by FamilyFi Me; `POST /groups/{id}/asks/{askId}/decline` | `Ask` (`state`, `expiresAt`); `Group.ask` |

- An unblock is stored as allowances. The card cannot tell the group's unblock from other
  allowances it has (from an ask, or `allow` on `internet`): `groupUnblock` reads every allowance
  on the group's enabled rules as its unblock.
- Resume (`/unblock/end`) ends every allowance the group has, except on Lock DNS, Block countries and
  Household protections, and ends a break.
- Resume (`/unblock/end`) does not end a rule lift.
- `allow` on `internet` ends the pause and any break: pause and allow replace each other. With no
  time and no internet rule blocking, it answers 409 `not_in_window` and ends nothing.
- A pause ends every allowance on the group's internet rules (`liftGroupInternet` in
  `src/server/group-internet.ts`).
- A pause leaves allowances on category, app and website rules in place.
- A new pause clears a break.
- A yes for a length that reaches the pause's own end ends the pause instead of giving a break.
- The verbs mean the same at both scopes: `pause`, `resume` and `extend` act on a rule lift or a rule
  pause of kind `pause`; `allow` and `disallow` act on an allowance or a rule pause of kind `allow`
  (`liftRule` in `src/server/rule-lifts.ts`).
- `extend` refuses an allowance: 409 `not_paused`.
- `extend` refuses a rule lift or rule pause with no end: 409 `indefinite`.
- `allow` with no time on a rule that is not blocking now answers 409 `not_in_window`.
- Quarantine is paused, never allowed.

### States

A group's state is what its controls leave it in. A group can be in more than one at once (the default
lifted, then the group unblocked): the card reads them in the order of the [button table](#button).

| State | What it is | What enters it | What leaves it | What expires it |
| --- | --- | --- | --- | --- |
| **Normal** | No pause, break, unblock or rule lift on the default. Rules apply as set up; a rule lift on another rule (the dropdown's Unblock <rule>) leaves the group Normal. | Every other state ending | A pause, an unblock, a rule lift on the default | Nothing |
| **Paused** | The pause is on and blocking. `Group.suspension.active` is true. | Block (row E), Block internet in the dropdown, a Block switch turned on while the default has no lift and there is no break, a break's end | Unblock (row A) → Normal or Unblocked; `resume` on `internet` → Normal; `allow` on `internet` → Normal or Unblocked; a yes to an ask for a length → On a break | The pause's time (`Group.suspension.until`) → Normal, or Unblocked if allowances on category, app or website rules outlived the pause |
| **On a break** | The pause is set but not blocking. `Group.suspension.active` is false and `resumesAt` is ahead. | A yes to a child's ask for a length; the card offers it only while only the pause blocks, and the server refuses it (409 `still_blocked`) when a Thing's default blocks too | Resume (`/unblock/end`) → Paused; a new pause → Paused; `resume` on `internet` → Normal; `allow` on `internet` → Normal or Unblocked; Unblock with something to lift → Unblocked | `resumesAt` → Paused |
| **Unblocked** | The group has allowances (`groupUnblock` is not null). | Unblock (rows A and C), a Block switch turned off, a yes to an ask for time off a rule, `allow` on `internet` | Resume (row D) → Normal; a Block switch turned on → Normal when the default has an allowance; the default blocks again and the group stays Unblocked when the default has a rule lift; otherwise Paused. Block internet ends only the allowances on internet rules: the group is Paused, and once the pause ends it is still Unblocked if it has allowances on other rules | The last allowance's time → Normal |
| **Default lifted** | The default has a rule lift for the group. | Unblock on the default (row B1); the dropdown's Unblock <default> while the button is not B1; a yes to an ask on a Thing whose button is row B1 | Block (row B2), the dropdown's Block <default> again, a Block switch turned on → Normal | The rule lift's time → Normal |

### Blocking

A rule is **blocking** a group (`rulesToUnblock` in `src/lib/group-actions.ts`) when all of these hold:

- it covers the group (a group-scoped rule naming the group, `groupScopedRules` in `src/lib/rules.ts`);
- it is enabled;
- it is not a built-in rule;
- it has no rule pause;
- it is not lifted for the group;
- one of its windows is active now (an always-on rule's window always is);
- it is not an all-day rule, unless it is the default.

The pause is not a rule in this list: it is read from the group (`Group.suspension`).

`rulesBlockingGroup` in `src/lib/group-actions.ts` is the same list with all-day rules included. The
dropdown, the group's schedule (`src/lib/group-schedule.ts`), `groupCardStatus` and Siri's Unblock and
Resume answers read it.

### What Unblock lifts

A rule covering the group is a candidate for Unblock (`unblockTargets` in
`src/server/unblock-targets.ts`) unless it is:

- the group's hidden block rule (the pause, which Unblock ends instead);
- Lock DNS, Block countries or Household protections;
- switched off;
- under a rule pause;
- an all-day rule that is not the default;
- under a rule lift for the group.

- A rule the group already has an allowance on stays a candidate, so its time is renewed.
- **With no time** (the sheet's first choice, Siri and the Block switch), Unblock gives each candidate
  whose window is active now an allowance until that window ends.
- **With a time**, Unblock gives every candidate an allowance until then, including scheduled rules
  whose window has not started.
- Unblock always ends the pause.
- Unblock answers 409 `not_blocked` only when it has no candidate to lift (with no time: none whose
  window is active now) and the pause is not blocking. So on a break with no candidate to lift, Unblock is refused.

## Part 2: What the card shows

### User stories

The user is a parent who is an administrator, glancing at the card for a few seconds. The TV group has
**Video** and **Social** all day, and **Gaming** 10 AM to 12 PM. Sam is the parent.

| # | As a parent, I want to… | So that… | Acceptance (TV example) |
| --- | --- | --- | --- |
| 1 | see at a glance whether a group has the internet, or, with a default, whether its default is on | I know if my kid is online, or if the TV can play video | With no default the badge reads **Blocked** only when the internet is off. With Video as the default the badge follows Video. |
| 2 | block all internet now, for a while or until I say | I can cut it off quickly | With nothing blocking, the button reads **Block**, opens a sheet, then pauses. |
| 3 | unblock with one tap whatever is blocking now, for this group only | I don't have to work out which rule is responsible | At 11 AM the button reads **Unblock**, and its first choice lifts Gaming for TV until Gaming's window ends. A chosen time lifts all of TV's rules but Video and Social, and Gaming still applies to other groups. |
| 4 | go back to normal, or give more time | an unblock or block ends when I choose | After an unblock that lifted rules the button reads **Resume**. Unblocking a pause with nothing else blocking leaves it reading Block. **More time** extends whatever is timed. |
| 5 | have all-day rules treated as setup, not as a block | a TV that never gets Social doesn't read "blocked" all day | At 9 AM with no default, TV reads Online and the button reads **Block**. |
| 6 | choose one all-day rule that the card's button controls | I can let the TV play video tonight without switching the rule off for everyone | With Video as the default, at 9 AM the button reads **Unblock** and opens "Unblock Video for TV?". After an hour's unblock it reads **Block**, with More time. |
| 7 | still clear everything with one Unblock when a default is set | the default never hides other blocks | With Video as the default, at 11 AM Unblock lifts Video and Gaming together. |
| 8 | have Block still mean all internet when the default isn't blocking | the button never does nothing | With Video scheduled 7 to 9 PM as the default, at 3 PM the button reads **Block** and pauses, and the line reads "Video at 7:00 PM". |
| 9 | keep blocking all internet one tap away when a default is set | the default doesn't take that away | The dropdown shows **Block internet**. |
| 10 | have a button I can always read the same way | I never have to wonder what it does | The button only ever reads **Block**, **Unblock** or **Resume**. |
| 11 | have every Block switch outside the card say and do what the badge does | "TV is blocked" means the same everywhere | The switch is on exactly when the badge reads **Blocked**. |

### What the card shows

| Part | The question it answers |
| --- | --- |
| **Badge** | Is the group Blocked? Blocked, Unblocked, Limited or Online. |
| **Status line** | Why it is in that state, and until when. |
| **Button** | The one thing a parent most likely wants to do next: Block, Unblock or Resume. |
| **More time** | Extends whatever the button ends. The first choice in the dropdown, never on the card itself. |
| **Dropdown** | Every other choice: Block internet, Unblock <rule>, Block <rule> again. |
| **Ask strip** | A child's ask is waiting for an answer. |

### Diagram

A picture of the [button table](#button). The table is authoritative.

```mermaid
flowchart TD
  start([Group card]) --> paused{Paused?}
  paused -- yes --> A["<b>Unblock</b><br/>ends the pause and anything else blocking"]
  paused -- no --> brk{On a break, and<br/>nothing blocking?}
  brk -- yes --> R["<b>Resume</b><br/>ends the break"]
  brk -- no --> hasD{Default set, and nothing<br/>but the default blocking?}
  hasD -- yes --> dBlocks{Default blocking?}
  dBlocks -- yes --> B1["<b>Unblock</b><br/>sheet: Unblock Video for TV?"]
  dBlocks -- no --> dLifted{Default has a rule lift,<br/>and the group is not unblocked?}
  dLifted -- yes --> B2["<b>Block</b><br/>puts the default back"]
  dLifted -- no --> any
  hasD -- no --> any{Anything blocking?}
  any -- yes --> C["<b>Unblock</b><br/>sheet: lifts everything blocking"]
  any -- no --> unb{Unblocked?}
  unb -- yes --> D["<b>Resume</b>"]
  unb -- no --> E["<b>Block</b><br/>sheet: pauses all internet"]
```

### Badge

Code: `groupStatusParts` in `src/lib/group-actions.ts`. The first matching row wins.

| # | When | Badge |
| --- | --- | --- |
| 1 | Paused | Blocked |
| 2 | On a break, and nothing blocking | Unblocked |
| 3 | An internet rule is blocking | Blocked |
| 4 | The default is blocking | Blocked |
| 5 | The default is lifted for the group (a rule lift, or an allowance from the unblock), and the default is enabled and has no rule pause | Unblocked |
| 6 | Another rule is blocking | Limited |
| 7 | No internet rule is blocking, yet the group's internet schedule reads blocked (status line row 10's fallback) | Blocked |
| 8 | Otherwise | Online |

- Limited means the group still has the internet and is not Blocked.
- An all-day rule that is not the default never changes the badge.
- Badge row 7 is reachable only by a built-in internet rule covering the group, and none does today.

### Block switch

Every one-tap Block switch outside the card (the iPhone's Control Center control, Android's Quick
Settings tile, Siri's Block and Unblock, Home Assistant's Blocked switch) is the badge as a switch.

- It is **on** exactly when the badge reads Blocked (`blockSwitch` in `src/lib/block-switch.ts`).
- It is **off** while the badge reads Unblocked, Limited or Online.

Its writes are `blockSwitchWrite` in `src/lib/block-switch.ts`. The first matching row wins.

| Turning it | When | Request |
| --- | --- | --- |
| Off | Always | `POST /groups/{id}/unblock` with no time: an [unblock](#what-unblock-lifts), the default included |
| On | The default has a rule lift for the group, and is enabled with no rule pause | `POST /groups/{id}/rules/{default}/resume` (the card's B2) |
| On | The default has an allowance for the group (and is enabled with no rule pause), or the group is on a break | `POST /groups/{id}/unblock/end` (the card's Resume) |
| On | Otherwise | `POST /groups/{id}/rules/internet/pause` (the card's E) |

- Turning it off is an unblock, unlike the card's B1: when it lifted a rule, the card then reads Resume.
- Turning it on leaves the badge Blocked, unless the default's window is not active.
- With nothing to lift, Siri offers to give one all-day rule a rule lift for a while
  (`unblockAnswer` in `src/lib/block-switch.ts`; its words are in [design.md](design.md)).

### Button

Code: `groupHeaderActions` in `src/lib/group-actions.ts`, and `runGroupCardAction` in
`src/lib/group-writes.ts` for what a tap sends. The first matching row wins.

| # | When | Button | More time | Request |
| --- | --- | --- | --- | --- |
| A | Paused, and something else is blocking | Unblock | While the pause has an end | Sheet, then `POST /groups/{id}/unblock` |
| A | Paused, and nothing else is blocking | Unblock | While the pause has an end | At once, `POST /groups/{id}/unblock` |
| Break | On a break, and nothing blocking | Resume | Never | At once, `POST /groups/{id}/unblock/end`: the pause blocks again |
| B1 | A default is set, nothing but the default is blocking, and the default is blocking | Unblock | Never | Sheet "Unblock Video for TV?", then `POST /groups/{id}/rules/{default}/pause` (a rule lift) |
| B2 | A default is set, nothing is blocking, the default has a rule lift (and is enabled with no rule pause), and the group is not unblocked | Block | While the rule lift has an end | At once, `POST /groups/{id}/rules/{default}/resume` |
| C | Anything blocking | Unblock | Never | Sheet, then `POST /groups/{id}/unblock` |
| D | Unblocked | Resume | While the unblock has an end | At once, `POST /groups/{id}/unblock/end` |
| E | Otherwise | Block | Never | Sheet, then `POST /groups/{id}/rules/internet/pause` |

- With a default set, rows B1 and B2 are the only difference. Every other state falls through to C, D
  or E as if there were no default.
- The card's Block means all internet everywhere but B2.
- The button's label is only ever Block, Unblock or Resume. It never names a rule.
- A break gives no More time: its length is the one the child asked for, and the child asks again
  for more.
- A parent's own Unblock never gives a break: it ends the pause.

### Notices

What a write says when it is done (`applyGroupSheet`, `applyGroupPause`, `resumeGroupRules` and
`runGroupHeaderAction` in `src/lib/group-writes.ts`).

| Write | Notice | Undo |
| --- | --- | --- |
| Block sheet (row E, Block internet) | "All internet blocked for TV until …" | Yes: `resume` on `internet` |
| Unblock sheet while not paused (row C) | "TV unblocked until …" ("until you resume" with no end), or "TV unblocked until the block ends." for the first choice | Yes: `/unblock/end` |
| Unblock sheet (row A) | "TV unblocked until …", or "TV unblocked until the block ends." | No: Undo cannot bring back the pause the unblock ended |
| Rule lift sheet (row B1, Unblock <rule>) | "Video unblocked for TV until …" | Yes: `resume` on the rule |
| Block (row B2), Block <rule> again | "Video blocked again for TV." | Yes: `pause` on the rule again, until the rule lift's old time |
| Row A at once, Break, Resume (row D) | "Saved." | No |
| Every More time sheet | "Saved." | No |

### Dropdown

Code: `groupMenu` in `src/lib/group-actions.ts`; the clients put More time (`more` from
`groupHeaderActions`) first.

The dropdown has choices while any of these hold:

- the button has More time;
- the button acts on the default (rows B1 and B2);
- a category, app or website rule, all-day rules included, is blocking the group or is lifted for the group.

It lists, in order:

1. **More time**, while the button has it. It is never on the card itself.
2. **Block internet**, unless the group is paused, an internet rule is blocking, or the button is
   already Block for all internet (row E).
3. **Unblock <rule>** for each rule blocking the group now, all-day rules included: internet rules
   first, then scheduled rules, then all-day rules, each tier longest-lasting first. An internet
   rule is named by its window. Each gives that rule alone a
   rule lift, from its sheet.
4. **Block <rule> again** for each rule with a rule lift for the group. Each puts it back at once.

- The dropdown leaves out the default while the button acts on it (rows B1 and B2).
- Unblock <rule> leaves out the one rule row C's Unblock would lift, when it would lift exactly one.
- Block <rule> again lists rule lifts only. An allowance has no Block <rule> again; Resume ends it.
- The group's page shows only More time and Block internet in its dropdown, since it lists each rule
  with its own Pause or Resume.

### Status line

Code: `groupStatusParts` in `src/lib/group-actions.ts`. The first matching row wins.

| # | When | Line | Colour |
| --- | --- | --- | --- |
| 1 | Paused | "Until 6:00 PM by Sam" / "Until you unblock, by Sam" | red |
| 2 | On a break, and nothing blocking | "Unblocked until 11:00 PM by Sam, then blocked again" | green |
| 3 | An internet rule is blocking | "Dinner until 8:00 PM" / "Dinner · always" | grey |
| 4 | Anything is blocking | "Gaming blocked until 12:00 PM" | grey |
| 5 | Unblocked | "Unblocked until 12:00 PM by Sam" / "Unblocked by Sam until you resume" | green |
| 6 | The default has a rule lift | "Video unblocked until 10:00 AM by Sam" / "Video unblocked by Sam until you block it again" | green |
| 7 | Every internet rule that applies has a rule lift for the group | "Internet rule paused until …" / "Internet rule paused until you resume" | green |
| 8 | An internet rule has a rule pause, and no other internet rule applies to the group (`internetWindowsForGroup` is empty) | "Internet rule paused for everyone until …" / "Internet rule allowed for everyone until …" | green |
| 9 | The internet schedule reads allowed (`Group.allowance`) | "Allowed until 1:30 PM by Sam" / "Allowed until you resume the schedule by Sam" | green |
| 10 | The internet schedule reads blocked (badge row 7) | "Dinner until 8:00 PM" | grey |
| 11 | An internet window is next | "Dinner at 6:00 PM", or empty when none | grey |
| 12 | No internet rule, and a default | "Video at 7:00 PM" when its next window starts within 24 hours, otherwise "Video not blocked" | grey |
| 13 | No internet rule | "No internet rule" | grey |
| 14 | The group's internet rules are all off | "Internet rule off" | grey |

- Row 2 names who gave the break from `Group.allowance`, which is active until the break ends.
- Row 9 is reached only when the group's rules carry no allowance for it: an allowance on `internet` is an unblock, so row 5 reads it first.
- Row 4 joins several rules: "Video and Gaming blocked", with the latest end time.
- Row 4 has no time when one of its rules never ends.
- Red means someone blocked the group, green means someone lifted a block, and grey means the rules
  are running as set up (`change` in `groupStatusParts`).
- Every rule goes by its own name, the default included.

### Ask strip

Code: `groupAskLine`, `askSheetChoices` and `askSheetOptions` in `src/lib/group-ask.ts`; `AskStrip` in `src/ui/AskStrip.tsx`.

- The strip shows while the group's latest ask (`Group.ask`) is `waiting` and its `expiresAt` is
  ahead (`waitingAsk`).
- It shows on the card, open or closed, and on the group's page, under the header.
- Its words: "Asked to be unpaused · 9:40 PM", "Cassie asked to unblock it for 2 hours · 9:40 PM"
  (on a shared Thing), "Asked for 30 minutes off Bedtime · 9:40 PM".
- It never changes the badge, the status line or the button.
- Its Answer opens the answer sheet, titled "Cassie asked …", with when it was asked and when it closes.

| Asked about | Choices, in order |
| --- | --- |
| The pause, or a Thing's default, while the button is Unblock with only the pause blocking | **Allow 2 hours** when the child chose a length (a break: "blocks again at 11:00 PM"), left out when the pause ends first; **Unblock** ("ends the block now"); **Not now** |
| The pause, or a Thing's default, while the button is any other Unblock | **Allow 2 hours** when the child chose a length (the button's own sheet answered with that length: "lifts Video until 11:41 PM"); **Unblock** (opens the button's sheet: "lifts Video, for as long as you choose"); **Not now** |
| The pause, or a Thing's default, while the button is Block or Resume | **Not now** |
| A rule whose window is on, or starts within the household's `askAheadMinutes` (default 5) | **Allow 30 minutes** (an allowance for the group with `askId`), left out when it runs past the window's end; **Until Bedtime ends** when that is longer; **For…**, **Until…**, **Not now** |
| One item of an all-day filter rule, with a length | **Allow 30 minutes**, **For…**, **Until…**, **Not now** |
| One item of an all-day filter rule, with no length | **Not now** |
| A rule whose window is not on, or an all-day rule | **Not now** |

- A time past the window's end stops at the end, as the server caps it.
- **Not now** is the ask's `decline`, with when the child can ask again (the household's
  `askWaitMinutes`).
- An ask to unblock closes yes once nothing it is about blocks the group (`answerAsks` in
  `src/server/asks.ts`).
- Not now, the break and a rule's Allow take the strip away at once.
- The Unblock choices, and Allow through the card's sheet, take it away when the server answers.
- An answer a second parent already gave is refused with 409 `ask_closed`.

### Examples

Each row is the TV group from the user stories, and names its case in
`tests/fixtures/display-vectors.json`. Each case is pinned for `groupStatusParts` (badge and line) and
`groupHeaderActions` (button, `more` for More time, and `menu` for the rest of the dropdown), under the name "TV example: <case>". A new example needs a
new vector case first.

| Vector case | Badge | Line | Button (row) | Dropdown |
| --- | --- | --- | --- | --- |
| no default at 9 AM | Online | No internet rule | Block (E) | Unblock Video, Unblock Social |
| no default, paused until 6 PM | Blocked | Until 6:00 PM by Sam | Unblock (A) | More time, Unblock Video, Unblock Social |
| no default at 11 AM | Limited | Gaming blocked until 12:00 PM | Unblock (C) | Block internet, Unblock Video, Unblock Social |
| no default at 11 AM, unblocked | Online | Unblocked until 12:00 PM by Sam | Resume (D) | More time, Block internet, Unblock Video, Unblock Social |
| Video default at 9 AM | Blocked | Video blocked | Unblock (B1) | Block internet, Unblock Social |
| Video default at 9 AM, Video lifted for an hour | Unblocked | Video unblocked until 10:00 AM by Sam | Block (B2) | More time, Block internet, Unblock Social |
| Video default at 11 AM | Blocked | Video and Gaming blocked | Unblock (C) | Block internet, Unblock Gaming, Unblock Video, Unblock Social |
| Video default at 11 AM, Video already lifted | Unblocked | Gaming blocked until 12:00 PM | Unblock (C) | Block internet, Unblock Social, Block Video again |
| Video default at 11 AM, Video already lifted, then unblocked | Unblocked | Unblocked until 12:00 PM by Sam | Resume (D) | More time, Block internet, Unblock Social, Block Video again |
| Video default scheduled 7 to 9 PM, at 3 PM | Online | Video at 7:00 PM | Block (E) | Unblock Social |

A break is pinned by the cases "a pause on a break, from a yes to an ask for a length" (Unblocked,
Resume), "a pause on a break while an internet window blocks" and "a pause on a break while a category
rule blocks" (Unblock, row C).

### Where the code is tested

- `src/lib/group-actions.ts`, `src/lib/block-switch.ts` and `src/lib/group-ask.ts` are tested through
  `tests/fixtures/display-vectors.json`, which the web, the app, the Apple Watch (`Display.swift`) and
  Wear OS (`Display.kt`) all replay.
- Add a vector case there, not a separate test.
- Change this file, the code and the vectors together, then port the change to both watches.

## Decisions

- 2026-11-21, Nick: More time is never on the card itself; it is the first choice in the dropdown, so
  the header keeps one control.
- 2026-11-22: A break offers no More time. Its length is the one the child asked for, and the child
  asks again for more.
- 2026-12-08, Nick: The badge reads Limited while a rule other than the default is blocking, so a
  parent sees it on a closed card.
