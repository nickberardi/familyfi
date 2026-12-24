# Group states

What a group card shows and what its button does. Read this before changing a group's badge,
status line, Block/Unblock button, dropdown (with More time) or ask strip on any client, or the same
for one device. It has four parts:

1. **User stories**: what a parent needs from the card.
2. **Design**: the state a group can be in, what the card shows, and a diagram of how the button
   decides what to do.
3. **Spec**: the exact rules, examples that have been checked against the code, and what each
   request does on the gateway.
4. **[One device](#4-one-device)**: the same for a single device in a group.

If the code and this file disagree, one of them is a bug. Fix it, or change both in the same commit.

**A rule goes by its own name.** Every client (the card's status line, schedule and dropdown, the
sheets, asks, the Watch, FamilyFi Me, Home Assistant and phone alerts) calls a rule by the name a
parent gave it ("Streaming TV"), never by the categories, apps or websites inside it ("Video and
Social"): one rule can block several, and a parent knows the rule by its name. An internet rule's
window goes by the window's name ("Dinner"). The category marks and a group's App rules marks are
the exception: they show what is blocked (a category, or the app, "TikTok"), not a rule; their
sheet still names the rule that blocks it ("Turn off Streaming TV"). In the examples below the rules happen to be named Video, Social and
Gaming.

## What "Blocked" means

**A group is Blocked when it is in the state its Block button puts it in.** Without a Block button
default, that is all internet off: the group is paused, or an internet rule blocks it. With a
default, it is also that rule blocking the group: the TV group with **Streaming TV** as its default
is Blocked while Streaming TV blocks it, even though the TV still has the internet. Blocked never
means only "all internet is off".

Every place that says whether a group is blocked follows this one rule, the same way: the card's
badge on the web, the phone and the Watch, the Control Center control, the Quick Settings tile,
Siri's Block, and Home Assistant's Blocked switch and Status. There is no second, internet-only
meaning anywhere. In code it is the badge (`groupStatusParts(...).badge === "blocked"`, 3.2), and
`blockSwitch` (`src/lib/block-switch.ts`) is that badge for every switch.

Turning a switch on makes the group Blocked again (3.2a): while the default is lifted for the group
it puts that rule back, and otherwise it pauses all internet. Turning it off is the group's
Unblock, which lifts the default with everything else blocking. An always-on rule that is *not* the
default is how the group is set up: it never makes the group Blocked, and Unblock never lifts it.

## 1. User stories

The user is a parent who is an administrator, glancing at the card for a few seconds. In the
examples, the TV group has **Video** and **Social** blocked all day, and **Gaming** blocked 10 AM to
12 PM. Sam is the parent.

| # | As a parent, I want to… | So that… | Acceptance (TV example) |
| --- | --- | --- | --- |
| 1 | see at a glance whether a group has the internet, or, with a default, whether its default rule is on | I know if my kid is online, or if the TV can play video | With no default the badge reads **Blocked** only when the internet is off: TV with Video blocked all day reads **Online**, and at 11 AM, while Gaming blocks, **Limited**. With Video as the default the badge follows Video: **Blocked** while it blocks, **Unblocked** while it is lifted for TV, **Limited** while another rule blocks, **Online** otherwise. |
| 2 | block all internet now, for a while or until I say | I can cut it off quickly | With nothing blocking, the button reads **Block**. It opens a sheet, then pauses all internet. The badge becomes Blocked. |
| 3 | unblock with one tap whatever is blocking now, for this group only | I don't have to work out which rule is responsible | At 11 AM the button reads **Unblock**. Its sheet's first choice lifts Gaming for TV until Gaming's window ends. A chosen time (For… or Until…) lifts all of TV's rules until then, except Video and Social. Gaming still applies to every other group. |
| 4 | go back to normal, or give more time | an unblock or block ends when I choose | After an unblock that lifted rules, the button reads **Resume**, which puts them back at once. (Unblocking a pause with nothing else blocking just ends the pause, so the button reads Block.) **More time** extends whatever is timed. |
| 5 | have all-day rules treated as setup, not as a block | a TV that never gets Social doesn't read "blocked" all day | At 9 AM with no default, TV reads Online and the button reads **Block** (all internet). Unblock never lifts Video or Social. |
| 6 | choose one all-day rule that the card's button controls | I can let the TV play video tonight without switching the rule off for everyone | With Video as the **Block button default**: at 9 AM the button reads **Unblock** and opens "Unblock Video for TV?". After an hour's unblock it reads **Block** + More time, and Block puts Video back at once. |
| 7 | still clear everything with one Unblock when a default is set | the default never hides other blocks | With Video as default, at 11 AM Unblock lifts Video and Gaming together. Social stays. |
| 8 | have Block still mean all internet when the default isn't blocking | the button never does nothing | With Video scheduled 7 to 9 PM as the default, at 3 PM the button reads **Block** and pauses all internet, as with no default. The line says when Video blocks next ("Video at 7:00 PM"). |
| 9 | keep blocking all internet one tap away when a default is set | the default doesn't take that away | The dropdown shows **Block internet**. |
| 10 | have a button I can always read the same way | I never have to wonder what it does | The button only ever reads **Block**, **Unblock** or **Resume**. It never names a rule. Only the sheets and the status line name one. |
| 11 | have every Block switch outside the card (Control Center, Quick Settings, Siri, Home Assistant) say and do what the card's badge does | "TV is blocked" means the same everywhere | The switch is on exactly when the badge reads **Blocked**: with Video as the default, at 9 AM it is on. Turning it off sends the group unblock with no time (`POST /groups/{id}/unblock`), which lifts Video too; unlike the card's B1 this is an unblock, so the card then reads Resume. Turning it on puts Video back while it is lifted for TV, and otherwise pauses all internet (3.2a). When nothing can be lifted, Siri offers to lift one all-day rule for a while. |

## 2. Design

### The state a group can be in

| Element | Meaning | Set by | Field |
| --- | --- | --- | --- |
| **Internet rule** | Blocks all internet, in windows or always. | Rules page | `Rule.kind: "internet"` |
| **Scheduled rule** | A category, app or website rule that blocks only in its windows. | Rules page | `kind` ≠ internet, `mode: "scheduled"` |
| **All-day rule** | A category, app or website rule that is always on. It is how the group is set up. | Rules page | `kind` ≠ internet, `mode: "always"` (`standingRule`) |
| **Block button default** | One of the group's own category, app or website rules, picked so the button controls it. Optional. | Group's Edit sheet | `Group.blockButtonRuleId`, read through `blockButtonRule()` |

A category, app or website rule is stored as a filter rule. One that blocks only categories, only
apps or only websites is read here as the category, app or website rule it was, and only such a
rule can be a Block button default. One that mixes them, or turns on Basic filtering or Safe
Search, is a filter rule: it is a scheduled or all-day rule like the others.
| **Pause** | The group's own block of all internet. | Block | `Group.suspension` |
| **Unblock** | Every rule that was blocking is lifted for this group, until a time. They are put back together. | Unblock | `groupPauses` entries of kind `allow` |
| **Rule lift** | One rule is lifted for this group, until a time. | The dropdown's Unblock <rule>, or Unblock on the default | `groupPauses` entries of kind `pause` |

A rule that is switched off or paused for everyone does not block any group, so it is not
blocking (3.1). An internet rule paused for everyone is still reported on the status line (3.5
case 6).

### What the card shows

| Output | The question it answers |
| --- | --- |
| **Badge** | Is the group Blocked, in the state its Block button puts it in? Without a default: is its internet off? (Blocked or Online.) With a default: is that rule, or all internet, blocking it? (Blocked, Unblocked or Online.) Either way, **Limited** while another rule blocks part of it now, so a parent sees it before opening the card. Every Block switch outside the card follows it (3.2a), and only Blocked turns one on. |
| **Status line** | Why it is in that state, and until when. Red means someone blocked the group, green means someone unblocked it, and grey means the rules are running as set up. |
| **Button** | The one thing a parent most likely wants to do next: Block, Unblock or Resume. |
| **More time** | Extends whatever is timed. The first choice in the dropdown, never on the card itself. |
| **Dropdown** | Every other choice: More time, Block internet, Unblock <rule>, Block <rule> again, and Unblock <device>. |
| **Ask strip** | A child's phone (FamilyFi Me) is waiting for an answer: "Asked to be unpaused · 9:40 PM", "Asked for 30 minutes off Bedtime · 9:40 PM". Its Answer opens the answer sheet. |

### How the button decides

"Blocking" means a rule that counts as blocking now (spec 3.1). An all-day rule counts only when it
is the default. "More time" shows only when what it extends has an end time, as the first choice
in the dropdown (3.4); "+ More time" below means that choice.

```mermaid
flowchart TD
  start([Group card]) --> paused{Paused?}
  paused -- yes --> A["<b>Unblock</b> + More time<br/>ends the pause and anything else blocking"]
  paused -- no --> hasD{Default set, and nothing<br/>but the default blocking?}
  hasD -- yes --> dBlocks{Default blocking now?}
  dBlocks -- yes --> B1["<b>Unblock</b><br/>sheet: Unblock Video for TV?"]
  dBlocks -- no --> dLifted{Default lifted<br/>for this group?}
  dLifted -- "yes, and no unblock running" --> B2["<b>Block</b> + More time<br/>puts the default back"]
  dLifted -- otherwise --> any
  hasD -- no --> any{Anything blocking?}
  any -- yes --> C["<b>Unblock</b><br/>sheet: lifts everything blocking"]
  any -- no --> unb{Unblock running?}
  unb -- yes --> D["<b>Resume</b> + More time"]
  unb -- no --> E["<b>Block</b><br/>sheet: pauses all internet"]
```

## 3. Spec

Code: `src/lib/group-actions.ts` (`rulesToUnblock`, `groupHeaderActions`, `groupMenu`,
`groupStatusParts`), `src/lib/group-writes.ts` (`runGroupCardAction`), and on the server
`src/server/group-unblock.ts` and `group-internet.ts`. These functions are
tested through the vectors in `tests/fixtures/display-vectors.json`, which the web, the app, the
Apple Watch (`Display.swift`) and Wear OS (`Display.kt`) all replay. Add a case there, not a separate
test. Change the spec, the code and the vectors together, then port
the change to both watches.

### 3.1 Blocking

A rule is **blocking** a group when all of these hold:

- it covers the group, is enabled, is not built in (Lock DNS, Block countries, quarantine), and is
  not paused for everyone;
- it is not lifted for the group (no unblock and no rule lift);
- one of its windows is active now (an always-on rule's window always is);
- it is not an all-day rule, **unless** it is the default.

In code this is `rulesToUnblock(G)`. The pause is not a rule in this list; it is read from the
group.

### 3.2 Badge

**Blocked** when the group is paused or an internet rule is blocking. With a default, also
**Blocked** while the default is blocking (it is in 3.1's list), and **Unblocked** (green) while the
default is lifted for the group, by its own rule lift or the group's unblock. **Limited** (grey)
while a rule other than the default is blocking (3.5 case 3 with the default not among them): the
group still has the internet, and is not in the state its Block button puts it in (2026-12-08,
Nick). **Online** in every other case, including while only all-day rules other than the default
apply, since they are setup (3.1). (The code has one more path: the status
line's fallback, 3.5 case 7, reads Blocked for an internet window that 3.1 skipped. Only a built-in
internet rule covering the group could reach it, and none does today.) The Block switch outside the app is on
exactly when the badge reads Blocked, so a default blocking turns it on (`blockSwitch`).

### 3.2a Block switch

Every one-tap Block switch outside the card (the iPhone's Control Center control, Android's Quick
Settings tile, Siri's Block and Unblock, Home Assistant's Blocked switch) is the badge as a switch:
**on** exactly when the badge reads Blocked, **off** otherwise (Unblocked, Limited and Online). Its writes
are `blockSwitchWrite`:

| Turning it | When | Request |
| --- | --- | --- |
| Off | Always | `POST /groups/{id}/unblock` with no time: ends the pause and lifts each rule blocking now, the default included, until its window ends |
| On | The default has a rule lift for the group | `POST /groups/{id}/rules/{default}/resume` (the card's B2) |
| On | The group's unblock lifts the default, or a pause is on a break | `POST /groups/{id}/unblock/end` (the card's Resume) |
| On | Otherwise | `POST /groups/{id}/rules/internet/pause` (the card's E) |

So turning it on always leaves the badge Blocked, unless the default's window is not active.

### 3.3 Button

This is the diagram above, as a table. The first matching row wins.

| # | When | Button | Request |
| --- | --- | --- | --- |
| A | Paused | Unblock (+ More time if timed) | Sheet, `POST /groups/{id}/unblock`. If nothing else is blocking, that request is sent at once. |
| B1 | A default is set, nothing but the default is blocking, and the default is blocking | Unblock | Sheet "Unblock Video for TV?", `POST /groups/{id}/rules/{default}/pause` (a rule lift) |
| B2 | A default is set, nothing is blocking, the default has a rule lift, and no unblock is running | Block (+ More time if timed) | At once, `POST /groups/{id}/rules/{default}/resume` |
| C | Anything blocking | Unblock | Sheet, `POST /groups/{id}/unblock` |
| D | An unblock is running | Resume (+ More time if timed) | At once, `POST /groups/{id}/unblock/end` |
| E | Otherwise | Block | Sheet, `POST /groups/{id}/rules/internet/pause` |

With a default set, rows B1 and B2 are the only difference. Every other state falls through to C, D
or E as if there were no default, so the card's Block button means all internet everywhere but B2.

A request from a sheet, and B2, are followed by a notice with Undo. Row A's at-once request and
Resume (D) show "Saved." with no Undo.

**What Unblock lifts** (`unblockGroup`). A rule covering the group is a candidate unless it is:

- switched off or paused for everyone;
- an all-day rule that is not the default;
- already rule-lifted for the group;
- Lock DNS or Block countries.

A rule the group has already unblocked stays a candidate, so its time is renewed.

- **With no time** (the sheet's first choice, Siri, and the switch), it lifts each candidate whose
  window is active now, until that window ends.
- **With a time**, it lifts every candidate until then, including scheduled rules whose window has not
  started yet.

It also ends the pause, and what the group's devices do on their own ([One device](#4-one-device)).
It answers 409 `not_blocked` only when there is no candidate to lift, the group isn't paused and none
of its devices is blocked on its own.

### 3.4 Dropdown

The dropdown appears while a timed block or unblock lasts (rows A, B2 and D with an end time),
while the button acts on the default (rows B1 and B2), while a category, app or website rule
other than the button's is blocking or lifted for the group, or, on the card, while one of its
devices is blocked on its own. Here "blocking" includes all-day rules. It lists:

0. **More time**, first, while what the button ends has an end time. It is never on the card itself.
1. **Block internet**, unless the internet is already blocked, or the button is already Block for
   all internet (row E).
2. **Unblock <rule>** for each rule blocking now, all-day rules included: internet rules first, then
   scheduled rules, then all-day rules (the default among them). Each one lifts only that rule.
   Two rules are left out: the button's own rule, and, when the button's Unblock (row C)
   would lift exactly one rule, that rule, since the button already does it.
3. **Block <rule> again** for each rule with a rule lift, other than the button's rule.
4. **Unblock <device>** for each device blocked on its own, by name. It is that device's own Unblock,
   and never changes the group's button. Only the card has it: the group's page lists each device with
   its own button.

### 3.5 Status line

The first matching case wins.

| # | When | Line | Colour |
| --- | --- | --- | --- |
| 1 | Paused | "Until 6:00 PM by Sam" / "Until you unblock, by Sam" | red |
| 2 | An internet rule is blocking | "Dinner until 8:00 PM" / "Dinner · always" | grey |
| 3 | Anything is blocking | "Gaming blocked until 12:00 PM". Several rules are joined as "Video and Gaming blocked", with the latest end time, and with no time when one never ends. | grey |
| 4 | An unblock is running | "Unblocked until 12:00 PM by Sam" | green |
| 5 | The default has a rule lift | "Video unblocked until 10:00 AM by Sam" / "… until you block it again" | green |
| 6 | Every internet rule that applies is paused for this group; or an internet rule is paused or allowed for everyone and no internet window is in effect | "Internet rule paused until …" / "Internet rule paused for everyone until …" / "Internet rule allowed for everyone until …" | green |
| 7 | Otherwise: the internet schedule | The next internet window ("Dinner at 6:00 PM"), or empty if none. "Allowed until … by Sam" (green) while the schedule is allowed. "No internet rule", or "Internet rule off" when the group's internet rules are all off. With a default and no internet rule, it says when the default next blocks instead: "Video at 7:00 PM" if its next window starts within 24 hours, otherwise "Video not blocked". | grey |

The Edit sheet's choices, the button's sheets, the status line and the dropdown name every rule,
the default included, by the rule's own name ("TV video"), as above.

### 3.5a Ask strip

While the group's latest ask (`Group.ask`) is `waiting` and its `expiresAt` is ahead, the card,
open or closed, and the group's page show a strip under the header (`AskStrip`; its words are
`groupAskLine` in `src/lib/group-ask.ts`, then when it was asked): "Asked to be unpaused · 9:40 PM",
"Cassie asked to unblock it for 2 hours · 9:40 PM" when the child chose a length,
or "Asked for 30 minutes off Bedtime · 9:40 PM" (time off the rule, as the alert says). It never
changes the badge, the status line or the button, which still read Block, Unblock or Resume. Its
Answer opens the answer sheet
(`askSheetChoices`), titled "Cassie asked …" with when it was asked and when it closes:

| Asked about | Choices, in order |
| --- | --- |
| A pause, or a Thing's Block button default | **Unblock**: the card's own Unblock button, as if the parent tapped it. With only the pause blocking it ends the pause at once ("ends the block now"); otherwise it opens the button's sheet, "Unblock Video for TV?" (B1) or the group's unblock sheet, and the time the parent picks there is the answer ("lifts Video, for as long as you choose"). The ask closes yes once nothing it is about blocks the group. When the child chose a length, **Allow 2 hours** comes first: with only the pause blocking, the pause's break ("blocks again at 11:00 PM"; `resume` on `internet` with `askId` and `until`), left out when the pause ends first; otherwise that sheet's own write for that length without opening it ("lifts Video until 11:41 PM"). **Not now** |
| One device: the device the child asked from is blocked on its own, and its group isn't paused (on a Thing, isn't blocked by its Block button default) | **Unblock**: ends that device's own block ([One device](#4-one-device)), at once ("ends its block now"), with no length even when the child chose one (`POST /devices/{mac}/rules/internet/resume`). It lifts nothing else, so a rule that is on, such as Bedtime, still blocks the device. The strip and the sheet name the device: "Asked to unblock Cassie’s iPad". **Not now** |
| A rule's window that is on | **Allow 30 minutes** (the rule's `allow` for the group with `askId`, as the child asked), **Until Bedtime ends** when that is longer, **For…** and **Until…**, **Not now** |
| A rule's window no longer on | **Not now** |

During a pause's break the group reads not paused, with `suspension.resumesAt`, and its allowance
is active until then: the badge says Unblocked and the line "Unblocked until 11:00 PM by Nick, then
blocked again", and the button is **Resume**, which ends the unblock (`/unblock/end`) and so the
break: the pause blocks again at once. A break offers no **More time** (2026-11-22): its length is the
one the person asked for, and the person asks again for more. A parent's own Unblock never gives a break; it ends the pause.

A time past the window's end stops at the end, as the server caps it. **Not now** is the ask's
`decline`, with when the child can ask again (the household's `askWaitMinutes`). An answer takes
the line away at once; one a second parent already gave is refused with 409 `ask_closed`.

### 3.6 Examples (checked against `groupCardControls` and `groupStatusParts`)

The TV group from section 1.

| Default | Time and state | Badge | Line | Button (row) | Dropdown |
| --- | --- | --- | --- | --- | --- |
| none | 9 AM | Online | No internet rule | Block (E) | Unblock Video, Unblock Social |
| none | 9 AM, paused until 6 PM | Blocked | Until 6:00 PM by Sam | Unblock (A) | More time, Unblock Video, Unblock Social |
| none | 11 AM | Limited | Gaming blocked until 12:00 PM | Unblock (C) | Block internet, Unblock Video, Unblock Social |
| none | 11 AM, unblocked | Online | Unblocked until 12:00 PM by Sam | Resume (D) | More time, Block internet, Unblock Video, Unblock Social |
| Video | 9 AM | Blocked | Video blocked | Unblock (B1) | Block internet, Unblock Social |
| Video | 9 AM, Video lifted for an hour | Unblocked | Video unblocked until 10:00 AM by Sam | Block (B2) | More time, Block internet, Unblock Social |
| Video | 11 AM | Blocked | Video and Gaming blocked | Unblock (C) | Block internet, Unblock Gaming, Unblock Video, Unblock Social |
| Video | 11 AM, Video already lifted | Unblocked | Gaming blocked until 12:00 PM | Unblock (C) | Block internet, Unblock Social, Block Video again |
| Video | 11 AM, Video already lifted, then unblocked | Unblocked | Unblocked until 12:00 PM by Sam | Resume (D) | More time, Block internet, Unblock Social, Block Video again |
| Video, scheduled 7 to 9 PM | 3 PM | Online | Video at 7:00 PM | Block (E): pauses all internet | Unblock Social |

### 3.7 What each request does on the gateway

What the requests in 3.3 and 3.4 change in UniFi. Reconciliation writes it; the tests named by the pause invariant in [invariants](invariants.md) hold it.

- **Pause** (`POST /groups/{id}/rules/internet/pause`) blocks all internet for every device in the group now, until a time or until resumed. `internet` is the group's built-in rule, "this group has internet": pausing it enables a hidden always-on internet rule (`Rule.systemGroupId`) whose one unscheduled BLOCK policy exists only while it is enabled (or one of its devices is blocked on its own); resume (or expiry) switches it off and the policy is deleted. It records who paused.
- **Internet rules** are optional, and apply to chosen people and things, never a whole network. Each window of an enabled internet rule is its own UniFi policy carrying that window's recurring `schedule`; UniFi starts and ends it, never a clock-driven `enabled` write. An always-on internet rule is one unscheduled policy that keeps the group offline until it is changed or an allowance lifts it. A group with no internet rule is not limited.
- **An allowance** (`allow` on `internet`) is an allowance lift on each of the group's internet rules that is blocking now, until a time (by default when each rule's active windows end); a second allow gives the lifts a new time: its devices leave those rules' policies. A policy left with nobody keeps its devices and is disabled, so ending the allowance does not create it again. A pause replaces an allowance.
- **A rule pause or allowance** lifts one rule, for every group it covers or for one group alone, until a time. For every group the rule's policies are disabled and keep their devices; for one group that group's devices leave the rule's policies (a policy left with nobody stays disabled with its devices). Pause, resume and extend act on a pause; allow and disallow on an allowance, at either scope.
- **Unblock** (`POST /groups/{id}/unblock`) is an allowance for this group alone on each rule 3.3 lists under *What Unblock lifts*, until a time: the group's devices leave those rules' policies. Resume (`/unblock/end`) puts them all back; `/unblock/extend` gives them a new time.
- **Category, app and website rules** are separate policies, and neither a pause nor an allowance changes them. While an internet window is active they are covered anyway.
- **One device's requests** change which devices those same policies name: see [Architecture](architecture.md#one-device-apart-from-its-group).

## 4. One device

A device in a group can be blocked or unblocked on its own while the rest of the group carries on. It
takes its rules from its group, and is shown as a group of one: the group's pause and rule lifts with
the device's own block and lifts (`Device.overrides`) laid over them, passed through the functions of
section 3.

Code: `src/lib/device-overrides.ts` (`asOwnGroup`, `asShownGroup`, and
`asPhoneGroup` for the phone on the device), `src/lib/device-actions.ts`
(`deviceStatus`, `deviceHeaderActions`), `src/lib/device-block-writes.ts`, and on the server
`src/server/device-lifts.ts`. The vectors `deviceStatus` and `deviceHeaderActions` hold it; the Watches skip them.

### 4.1 What a device shows

| The device is | Badge | Line | Button | Dropdown |
| --- | --- | --- | --- | --- |
| not blocked | none | none on its row; the next window on its page | Block | as the group's |
| blocked with its group | as the group's | as the group's | Unblock | as the group's, without More time |
| unblocked on its own | Unblocked | "Unblocked until 12:39 PM by Nick" | Resume | More time, then as the group's, Block internet included |
| unblocked on its own from the group's Block button default | Unblocked | "Streaming TV unblocked until 11:46 AM by Nick" | Block, which puts that rule back | More time, then as the group's |
| blocked on its own | Blocked | "Until 11:51 AM by Nick" | Unblock | More time, then as the group's |
| in a group that is unblocked | Unblocked | the group's line | Block (all internet) | Unblock <rule> for each all-day rule still blocking |
| partly blocked by a scheduled rule | Limited | as the group's | Unblock | as the group's |

A device's own block or unblock always has an end time, so More time shows whenever that is what the device shows. A device differs from a group in three ways:

- **No Online badge.** On a device, Online already means connected to the network.
- **Unblocked during any unblock.** A group with no Block button default reads Online then.
- **Block, not Resume, while the group's own unblock runs**, or while the group's default is lifted for
  the whole group. Putting that back would act on every device, so the dropdown also leaves out
  "Block <rule> again" for a rule the group lifted.

**The longer one shows.** A device blocked both on its own and by its group's pause shows whichever
lasts longer; with the same end time, its own. A rule lifted for both the device and its group counts as the group's: only the
group can put it back.

**The line about its group** (`note`) is on the device's page and pop-up, never on its row:

| When | Line |
| --- | --- |
| It is the group's only device | "Follows Cassie’s rules" |
| Blocked on its own, the group not blocked | "Only this device. The rest of Cassie’s devices aren’t blocked" |
| Blocked otherwise | "Blocked with the rest of Cassie’s devices" |
| Not blocked, the group blocked | "The rest of Cassie’s devices are still blocked" |
| Unblocked, and so is the group | "Unblocked with the rest of Cassie’s devices" |
| Limited | "Limited with the rest of Cassie’s devices" |
| Unblocked on its own, or with one rule lifted, the group not blocked | "Only this device. The rest of Cassie’s devices still follow every rule" |
| Otherwise | "Not blocked. Follows Cassie’s rules" |

**On the group's card**, the count line says how many devices differ: "3 devices, 1 blocked, 1 unblocked".
A device counts as unblocked while its badge is Unblocked by its own unblock or its lift of the default.
One that something else blocks again, such as a window that started since, does not count. Neither does
one with another single rule lifted. The group's badge, status line and button never change for a device; its dropdown does (3.4).

### 4.2 What its button does

- **Unblock** lifts for this device what the group's Unblock would lift (3.3), and the group's pause,
  which goes on for the others. With no time each is lifted until its end as it is now, and what the
  device is already unblocked from keeps its own end. When any of it has no end, a time is required (409
  `indefinite`): the sheet then offers **For 30 minutes** and **For an hour** in place of its first choice.
  It also ends the device's own block; when only that was blocking it, Unblock with no time does nothing
  else, and the button reads Block again.
- **Block** clears the device's lifts, then blocks all its internet until a time.
- **Every choice has an end.** The sheets are the group's, without **Until I unblock**, **Until I resume**
  and **Until I block it again**: only a group can be blocked or unblocked with no end.
- **Resume** ends the device's unblock, so it follows its group again. **More time** extends its own
  timed block or unblock.
- **Lock DNS, Block countries and quarantine** are never lifted for one device, nor is a rule for whole
  networks. A device in no group, and the computer FamilyFi runs on, have no button.

### 4.3 When it ends

A device's block or lift ends at its time. **Any change a person makes to its group ends it sooner**, whichever client
sends it, and Undo on that action doesn't bring it back:

| On the group | Effect on its devices |
| --- | --- |
| Block, Block internet, Unblock, Resume | every device's own block and lifts are cleared |
| Unblock <rule>, Block <rule> again, or any verb on one of its rules for that group | the same, that rule's or not |
| More time, on the block, the unblock or one rule | the same |
| Allow and Disallow on the group's internet (agents and other API clients) | the same |
| A yes to a child's ask | as the group action it performs |
| A schedule starting or ending | none: it is not an action |

A refused action clears nothing, and neither does a change to a rule for everyone: a pause, More time, an edit or switching it off. Moving
the device to another group, or to none, ends its block and all its lifts; a lift also ends when its rule
stops covering the group or is deleted. What happens to a child's waiting ask is in [Asking for more time](api.md#asking-for-more-time).
