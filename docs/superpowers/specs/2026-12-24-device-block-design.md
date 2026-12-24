# Block and unblock one device: design

Date: 2026-12-24. Owner: Nick (operator). Ships in 2.5.0, on `main` (Nick).

> **Partly replaced.** Nick's later rules replaced parts of this design: a change to one device always
> has an end, and every change to a group clears its devices' own changes. How it works now is in
> [Group states](../../group-states.md#4-one-device). The rest stays here as the record.

## Intent

A parent can block or unblock one device while the rest of its group carries on as it is: Cassie's iPad
is open for homework while her Kindle stays blocked, or the Nintendo Switch is off while the Xbox works.
Today the only ways are to unblock the whole group or to move the device to another group and back.

## Goals

1. Every device in a group, family or things, can be blocked and unblocked on its own.
2. A device's badge, status line, button, dropdown and sheets follow the group card's rules
   (`docs/group-states.md`), in layout, wording and behaviour.
3. An action on the group overrides what was done to its devices one by one.
4. A child's phone running FamilyFi Me is told what applies to that phone, so an unblocked iPad is
   really usable and a blocked one says so.

## Non-goals

- Rules or schedules for one device. A device still takes its rules from its group.
- Devices with no group (Unassigned). Quarantine stays as it is.
- The Watch apps, Control Center, Quick Settings, Siri and Home Assistant. They stay group switches.
- Lifting a rule that covers whole networks for one device: the gateway policy names no devices. Groups
  have the same limit.

## Anti-goals

- A request meant for one device that changes its whole group, on any server version.
- A device that reads Unblocked while something FamilyFi controls still blocks its internet.
- A second set of status words or button rules, kept apart from the group's.

## Decisions

Nick's:

- A device's unblock ends like a group's: at a time, or when the current block ends. Then the device
  follows its group again.
- What a device is excused from is remembered rule by rule.
- The controls are on each device's row and on the device's own page.
- They use the group's button, and follow the group's rules for layout, wording and function, for family
  and things groups.
- A device can be blocked as well as unblocked.
- "Group actions override single device actions."
- The group card's dropdown offers "Unblock Nintendo Switch" for a device blocked on its own. The group's
  button does not change for it.
- A child can ask to unblock their own device when only that device is blocked, and a yes unblocks only it.

- It goes on `main`, not the 2.4 branch.

Everything else here was proposed to Nick with this document.

## Approaches

**What a device remembers**

1. **For each rule (Nick's choice).** One row per device and rule. It matches a group's Unblock exactly:
   scheduled rules lifted, all-day rules kept, one rule at a time from the dropdown.
2. One "unblocked until" time on the device. Less to store, but it cannot lift one rule, and it would
   either lift all-day rules or need its own exceptions.
3. Move the device to a temporary group. No new storage, but its rules, history and FamilyFi Me would
   follow the wrong group.

**Where a device's block is kept**

1. **The same table, on the group's hidden pause rule (proposed).** One table for both directions, and one
   gateway policy per zone however many devices are blocked.
2. A hidden rule for each device, as each group has. No new kind of row, but one more policy per zone for
   every blocked device.

**How a client asks**

1. **The device's own addresses (proposed)**, such as `POST /devices/{mac}/unblock`. A server without this
   feature answers 404 and changes nothing.
2. A `device` field on the group's requests. No new routes, but released servers drop fields they don't
   know, so "block this iPad" would block the whole group. Rejected for that reason.

## What a parent sees

The last round of mocks from the brainstorm is the reference: `device-block-v5.html` and its `v5-*.png` images, in
`/Users/nick/Projects/familyfi-workspace/.superpowers/brainstorm/65996-1798126482/content/`. The device is treated as a group of one: the
group's rules and pause with the device's own rows laid over them, passed through the same functions
(`groupStatusParts`, `groupHeaderActions`).

| The device is | Badge | Line | Button | Dropdown |
| --- | --- | --- | --- | --- |
| not blocked | none | none on the row; the next window on its page | Block | as the group's |
| blocked with its group | as the group's | as the group's | Unblock | as the group's |
| unblocked on its own | Unblocked | "Unblocked until 12:39 PM by Nick" | Resume | More time, then as the group's |
| unblocked from the group's Block button default | Unblocked | "Streaming TV unblocked until 11:46 AM by Nick" | Block, which puts that rule back | More time, then as the group's |
| blocked on its own | Blocked | "Until 11:51 AM by Nick" | Unblock | More time, then as the group's |
| in a group that is unblocked | Unblocked | the group's line | Block | rules only |
| partly blocked by a scheduled rule | Limited | as the group's | Unblock | as the group's |

Three differences from the group card:

- **No Online badge.** On a device, Online already means connected to the network.
- **Unblocked during any unblock.** A group with no Block button default reads Online then.
- **Block, not Resume, while the group's own unblock runs.** Resume would act on every device. This also
  holds while the group's default is lifted for the whole group: Block then blocks this device's internet.

**The dropdown acts on this device alone.** It leaves out "Block <rule> again" when the group, not the
device, has that rule lifted, since a device cannot put back a rule its group has lifted. While the group's
own unblock runs, "rules only" means Unblock <rule> for each all-day rule still blocking.

**One rule lifted from the dropdown** reads as it does on a group: no badge for it, not counted on the
group card, and "Block Social again" in the dropdown. Only the Block button default's lift, or an unblock,
reads Unblocked.

**Rows.** The device's name and badge, the status line, then the device type. The button sits at the right
on a wide screen and under the text on a phone. Selecting it never opens the device.

**Device page and pop-up.** A section under the connection card has the same badge, line and button, and one
grey line about the group: "The rest of Cassie's devices are still blocked", "Blocked with the rest of
Cassie's devices", "Only this device. The rest of Abby's devices aren't blocked", or "Not blocked. Follows
Abby's rules".

**Sheets.** The group's sheets with the device's name: "Block all internet for Cassie's iPad?", "Unblock
Cassie's iPad?". The choices and times are the same. The body says that only this device changes. When the device is blocked with its group, Unblock's
first choice is until that block ends. Notices
and Undo match the group's: "Cassie's iPad unblocked until 12:39 PM." with Undo.

**The group card.** Its count line says how many devices differ from the group: "2 devices, 1 unblocked" or
"3 devices, 1 blocked". Its badge, status line and button do not change. Its dropdown
gains "Unblock <device>" for each device blocked on its own, after the group's rules, and shows for that
alone if it has nothing else. It opens the device's own Unblock.

**The phone apps.** familyfi-mobile shows the same on the group's device list and the device's screen, with
its native controls. Those screens are mocked for Nick before they are built. The server and web work does
not wait for them.

## How it behaves

**Unblock** lifts, for this device, exactly what the group's Unblock would lift (`unblockTargets`). It also
lifts the group's pause for this device without ending it, until the time chosen, or until the pause ends
when no time is given. If the device has its own block, Unblock ends that too. When the device's own block
was the only thing blocking it, Unblock only ends it, and the button reads Block again.

**Block** turns off all internet for this device until a time or until unblocked. It clears the device's
lifts first.

The end of a block is read once, when Unblock is selected, and stored as a time. If the group is blocked
until 6 PM and its block is then extended to 8 PM, the device is blocked again at 6 PM.

**Resume** removes the device's lifts, so it follows its group at once. **More time** extends the device's
own timed block or unblock.

**Group actions override.**

| On the group | Effect on its devices |
| --- | --- |
| Block, Block internet, Unblock, Resume | every device's own block and lifts are cleared |
| Unblock <rule>, Block <rule> again, or Pause and Resume on one of its rules | every device's lift of that rule is cleared |
| Allow and Disallow on the group's internet (agents and other API clients) | as Unblock and Resume |
| Allow and Disallow on one rule | every device's lift of that rule is cleared |
| More time | none: it changes when the group's state ends, not what the state is |
| A yes to a child's ask | as the group action it performs |
| A schedule starting or ending | none: it is not an action |

The server accepts a group Unblock while the only blocks are on single devices, and clears them, rather than
answering 409 `not_blocked`. The group's switches (Siri, the Watch, Home Assistant) still read the group's
own state, so they may say there is nothing to unblock and send nothing.

These hold whichever client sends the action, the Watch, Siri and Home Assistant included, because the
server clears the rows in the same transaction. Undo on a group action undoes the group's part only; it
does not bring back devices' own blocks and lifts. Pausing or switching off a rule for everyone leaves
devices' rows alone.

**A device's rows also go** when it changes group or becomes unassigned, and when the rule stops covering
its group or is deleted.

**Two rules at once.** A device blocked on its own stays blocked when a schedule ends. A device unblocked
until 8 PM is blocked by a window that starts at 7 PM only if that rule was not lifted. With a chosen time
every rule is lifted, as for a group.

## Data

One new table. The names are the builder's.

| Column | Meaning |
| --- | --- |
| rule, device | the key; both cascade on delete |
| kind | the existing `RuleLiftKind`: `allow` (the device's Unblock) or `pause` (one rule lifted). On the group's hidden pause rule, whose pause blocks, `pause` is the device's own block. The API calls that `block` |
| until | when it ends; empty for no end |
| by account id, by name | who did it, as named then |

- **Why can't `RuleGroup` serve?** Its key is rule and group, so it cannot name one device.
- **Why can't `Device` columns serve?** A device can be excused from several rules with different ends.
- **Client:** the web and familyfi-mobile, on the device row and device page.

A row exists only while it applies. The sync pass that ends pauses deletes the rows whose time has passed;
reads ignore an expired row before then. The household export leaves these rows out, as it does pauses.
The hidden pause rule is created, switched off, if a device is blocked before its group ever was.

## Where it lands

Nick first asked for it on 2.4, where it was built and reviewed, then moved it to `main` because the change
had grown. It ships in 2.5.0 and never on the 2.4 line.

- An app offers the buttons on a 2.5.0 server or later. No 2.4 server has these routes.
- On `main` a child's phone also gets its Screen Time routine from FamilyFi, so what its device does apart
  from its group is part of that routine. While it is unblocked from its group's pause, the phone is told
  when that pause is back.

## Gateway

Policies already list devices by MAC address, so a device is left out of a rule's policies while its row
lifts that rule. The planner decides this today by group and must decide it by device: in
`src/server/unifi/plan-rules.ts` for rules that block all internet, and in
`src/server/plugins/filter/plugin-rules.ts` for category, app and website rules, both fed by
`reconciliation.ts` and `rule-plan.ts`.

The hidden pause rule has policies while the group is paused **or** any of its devices has its own block.
They name every device in the group without a lift when the group is paused, and only the blocked devices
otherwise. When nobody is left to block, the existing handling applies: a rule's policy is kept and
switched off, and the hidden rule's policy goes.

The computer FamilyFi runs on is never named, as now (`docs/invariants.md`).

## API

Additive, in 2.5.0.

| Request | Mirrors |
| --- | --- |
| `POST /devices/{mac}/unblock`, `/unblock/end`, `/unblock/extend` | the group's |
| `POST /devices/{mac}/rules/{ruleId}/pause`, `/resume`, `/extend` | the group's; `internet` is the device's own block |

- Bodies and error codes are the group's. A device with no group answers 409.
- Each answers with the changed device and the change, nothing else.
- `Device` gains one optional list, its live rows: rule id (or `internet` for the group's pause and the
  device's own block), kind, until and by. It is left out when empty.
- **Why can't existing routes serve?** See Approaches: a new field on the group's routes would change the
  whole group on a released server.
- Who may call them: whoever may call the group's versions, except the Watch and system controls, which
  have no device screens. An agent with the Rules only scope may.
- An app hides the button when the server does not have the routes (see Where it lands).

## FamilyFi Me

A child's phone reads its group and rules from the server, and Screen Time follows them. If nothing
changed, unblocking Cassie's iPad would open the network but leave every app shielded on it.

So when a child's phone is matched to a network device (`PairedDevice.networkMac`), the server answers its
reads of its own group with that device's rows laid over the group's, in the fields it already reads
(the group's `suspension` and each rule's `groupPauses`). FamilyFi Me needs no update. A phone that is not
matched to a device gets the group's state, as now. A change to a device sends that phone the same prompt
to read again that a group change does.

**Asking.** FamilyFi Me offers Ask to unblock on any block, so the server accepts it when only the child's own
device is blocked. The parent's alert and answer sheet name the device ("Cassie asked to unblock Cassie's
iPad"), and the answer is that device's Unblock. It offers no time, even when the child asked for a length: ending a device's
own block does not bring it back later. The device is the one the asking app
is matched to, so `Ask` needs no new column. A yes to such an ask never changes the group, including from an
older FamilyFi app that knows only the group's answer: the server refuses it and the ask keeps waiting. When the
group is blocked too, the ask is about the group, as now. Unblocking the device any other way answers its waiting ask yes, as a group's Unblock does.

## Testing

- The shared display vectors (`tests/fixtures/display-vectors.json`) gain device cases for each row of the
  table under "What a parent sees". The Watches skip them.
- The planner (on `main`, both): a device lifted, a device blocked in an open group, a device lifted from a paused group,
  every device lifted, a device in another zone, and no policy naming FamilyFi's computer.
- Group actions: each one in the override table, including that a refused action clears nothing.
- The new routes: every verb, expiry, a device with no group, and a device moved mid-block.
- A child's phone: matched and unmatched, blocked and unblocked; an ask about its own device, answered by a
  current and an older app.
- On the real gateway: one device blocked and unblocked while another in its group is not.

## Left to the builder

Names, file layout, how the overlay is built, and how the work is split into pull requests. The schema and
API go to `db-reviewer` and `api-reviewer` before any code, and Nick sees their exact shape before a pull
request.
