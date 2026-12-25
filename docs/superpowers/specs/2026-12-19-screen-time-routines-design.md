# Screen Time routines on a child's iPhone: design

Date: 2026-12-19. Owner: Nick (operator). Builds on familyfi issues 573, 575 and 661 (stage 1, Screen
Time profiles, shipped); replaces 661's stage 2 (silent push) and scopes its stage 3 (device settings).
Research behind it: the Screen Time API report delivered in the brainstorming session (Apple
documentation vs developer reports, with 19 device tests); its findings that this design relies on
are restated here.

## Intent

A parent sets up rules like School, Homework and Bedtime once, in FamilyFi on the web or in the
FamilyFi app, and each child's iPhone or iPad follows them every week: the apps and settings each
rule's Screen Time profile names are on or off at the rule's times, at home and away, with FamilyFi Me
closed and with no contact with the server. FamilyFi stays in control: parents never manage this in
Apple's own Screen Time settings. The server's job is to send changes (a pause, a yes to an ask, an
edited window, a new pick of apps), not to drive the schedule.

Why: today the phone plans at most a week ahead (one-shot wakes, re-planned when FamilyFi Me reads
the server), so a phone that is not opened for a few days stops following its rules. And picking apps
in the FamilyFi app shows the parent's own apps, not the child's, so profiles can silently do nothing.

## Goals

1. **Picking apps shows the child's apps.** Apple's picker in the FamilyFi app on a parent's iPhone
   or iPad lists the child's apps, and a pick made there blocks those apps on the child's phone.
2. **The phone runs the weekly schedule itself**, every week, with no server contact and no app
   opening, at the phone's own local time wherever it is.
3. **Changes reach the phone and are confirmed.** A parent's change takes effect no later than the
   next time the child uses the phone, and the parent sees which changes have not reached it yet.
4. **A rule's profile can switch settings as well as apps**, limited to settings that matter while a
   routine is on.
5. **Trust without noise:** the parent sees quietly that a rule took effect, and is told only when
   something failed.

## Non-goals (now)

- Days that break the pattern: holidays, snow days, a school calendar (a follow-up once this lands).
- Settings that are always on whatever the time (passcode, accounts, app removal, ratings, purchases):
  a follow-up stage. The one exception is the automatic date and time lock, below.
- Routines that change as a child grows, or copying routines between children (follow-up).
- Per-device differences: a child's picks follow their Apple Account across their iPhone and iPad.
- Tying rules to house areas: dropped.
- Following the house the phone is at: for now, Screen Time on a phone paired with several houses
  follows the **main (primary) house's rules only** (Nick, confirmed 2026-12-24), since tying a second
  house's rules to the phone is more work. Today it follows the house the phone is in when location is
  always allowed and a House area is set (familyfi-mobile-me phase 6b, `src/houses/`); that switching
  stops for Screen Time, and the pattern, versions and reports are the main house's. FamilyFi Me
  itself still shows the house the child is at, from location or Wi-Fi, so they can ask for that
  house's things, such as its TV. The rest waits for the review below.
- Limits and usage (661 stage 4), Android.

## Anti-goals (a failure even if it works)

- A rule that silently does nothing: a pick that matches none of the child's apps, a schedule Apple
  refused, a change that never arrived, all shown as fine.
- The phone loosening on its own because it has not heard from the server.
- Parents having to manage anything in Apple's Screen Time settings for FamilyFi to work, beyond the
  one-time setup Apple requires.
- Constant "applied" notices that parents learn to ignore.

## Decisions made in the brainstorm

Nick's words where they are his; the rest are proposals he accepted.

- **The schedule belongs to rules; overrides belong to children** (Nick). Rules keep their windows as
  today. A pause, a yes to an ask, and each child's own pick of apps belong to that child.
- **The phone runs the schedule locally, regardless of server communication or app opening** (Nick).
  Following Apple's Screen Time scheduling is fine as long as FamilyFi owns the schedule and parents
  manage it in FamilyFi's apps and web (Nick).
- **When a change has not arrived, the phone keeps the last schedule it had** (Nick agreed). It never
  loosens on its own. One-off changes (a pause until 7 AM, extra time) carry their own end and expire
  on the phone by themselves.
- **"The next time the child uses the phone" is fast enough for a pause** (Nick).
- **Blocks follow the phone's clock wherever it is** (Nick): Bedtime at 9 PM means 9 PM where the
  child is, not in the household's time zone.
- **Picks follow the child's Apple Account, not the device** (Nick): one pick covers the child's
  iPhone and iPad.
- **A new or reset phone** is set up again, or migrated if Apple allows it (Nick).
- **The block screen names the rule and its schedule** that is blocking the app (Nick).
- **Overlapping rules: the strictest wins** (Apple's own behaviour). A pause lifts only the rule it
  pauses; anything else on stays on, and the parent's view says so ("Homework paused. Bedtime is still
  on.").
- **Knowing it worked: quiet when it works, loud when it fails.** A muted line on the child's page;
  an alert only for a change not delivered or a rule that did not take effect. Nick: needed for
  trust, but must not annoy parents.
- **Settings for routines first, everything Apple offers eventually** (Nick: "any available settings
  Apple gives us", the plan already has design mocks for extra parent capabilities; the
  schedule-related ones first).
- **The 20-schedule limit is not assumed** (Nick). It comes from a 2022 quote of Apple's docs that
  the current page no longer carries. A device test measures it; the design must not depend on it.
- **The picker setup:** Nick's children are Family Sharing child accounts, and FamilyFi Me was
  allowed in Screen Time on their phones with his Apple Account approving. He turned off Screen Time
  for FamilyFi on his own phone during the brainstorm. He also found App & Website Activity turned off
  for one child, whose Screen Time page in Settings was reduced as a result.

## Approaches considered (for the on-phone schedule)

1. **One daily-repeating schedule per distinct window time, the phone checks the day itself
   (chosen).** Each distinct window (08:00–15:00, 16:00–18:00, 21:00–07:00) is one Screen Time schedule
   that repeats every day. Every time Screen Time wakes FamilyFi Me's monitor extension, it reads the
   rules and overrides stored on the phone and works out the whole state from scratch: today's weekday,
   the phone's clock, any pause or extra time. Rules that share a window time share a schedule. Uses
   the fewest schedules, so it holds whatever Apple's real limit is, and recovers from a missed wake at
   the next one. Cost: weekday logic is FamilyFi's, and weekend days still wake the extension (which
   then changes nothing).
2. **One weekly-repeating schedule per window per weekday.** Apple handles the weekday (it has no
   "Monday to Friday" option for apps; a schedule repeats daily with a time only, weekly with a weekday
   and time, and Monday-start Friday-end is one long block). School + Homework + Bedtime would take 17
   schedules, so a fourth rule may not fit. Rejected: runs out of room fast, and the limit is unknown.
3. **One Apple settings store per rule, switched on and off (`isActive`, iOS 26.5).** Tidy per rule,
   but Apple's "strictest wins" across stores means pauses and overlaps still need the whole state
   worked out, and it needs 26.5. Rejected: a second moving part for no gain. (Revisit if per-rule
   stores make shield behaviour simpler on a device.)

Change delivery had one sensible way given "next time they use the phone": a visible, quiet
notification whose notification service extension stores the change on the phone, applied at the next
wake, app open or blocked-app tap. A silent push is rejected: Apple's engineers call it unsuitable for
this, it is throttled, and it never wakes an app the child swiped away.

## What Apple gives us (from the research; device tests confirm)

Labels: **[doc]** Apple documentation, **[staff]** an Apple engineer on the forums, **[dev]** developer
reports, **[inf]** inference.

- Picker on a parent's device lists only apps of **authorized child devices** in the Family Sharing
  group; on an individually authorized device it lists that device's own apps **[doc]**. A child's apps
  appear only when the child device authorized as `.child` **[staff]**. The parent device needs no
  FamilyControls authorization **[inf, dev]**. Whether App & Website Activity must be on for a child's
  apps to sync to the parent's picker is undocumented **[inf]**. The parent's picker merges all
  children's apps into one list **[staff]**.
- Tokens are usable by devices in the same Family Sharing group **[doc]**; revoking authorization voids
  them **[doc]**. The picker returns new token values on every Done, and stale tokens still shield
  **[dev]**: store whole selections, never compare or key on tokens. iOS 26.5 adds token expiry notices
  and `refresh(_:)` **[doc]**.
- `Label(token)` draws an app's real icon and name; nothing lists a phone's apps (outside an EU-only
  iOS 26.4 API) **[doc]**. The picker can carry our title and header/footer text (26.2), not our styling
  **[doc]**. There is no API for Settings' "Always Allowed" flat list **[doc]**.
- A schedule is a start, an end and a repeat switch; the repeat period follows the components given
  **[doc]**. Callbacks fire only "when the device is in use": an interval starts at the first use inside
  it **[doc]**. Starting to monitor inside an interval calls `intervalDidStart` at once **[doc]**.
  Minimum 15 minutes, maximum a week **[dev]**. Overnight windows are undocumented **[dev: mixed]**.
  Missed callbacks are widely reported (iOS 16, 17, 26) **[dev]**.
- Up to 50 named settings stores, shared with extensions; "the most restrictive setting always wins"
  **[doc, WWDC22]**. Shields hold up to 50 app tokens, 50 website tokens, 50 categories **[doc]**. Apps
  on Apple's own Always Allowed list escape category shields but not app-token shields **[dev]**.
- No API lets a server or a parent's phone change a child's restrictions. Silent push is best-effort,
  2–3 an hour, and dropped after a force-quit **[doc, staff]**. A notification service extension runs
  for every visible alert push, force-quit included, for about 30 seconds **[doc]**, but not if the
  child turns notifications off for the app **[doc]**. Writing ManagedSettings from it failed for one
  developer without the Family Controls entitlement **[dev]**; FamilyFi Me's has only the App Group.
  The shield action extension can open FamilyFi Me from iOS 26.5 **[doc]**.

## The design

### Part 1: picking the child's apps (familyfi-mobile, familyfi, familyfi-mobile-me)

**Parent's phone holds no Screen Time permission.** The FamilyFi app's picker module
(`familyfi-mobile/modules/familyfi-app-picker`) stops calling
`requestAuthorization(for: .individual)` and opens Apple's picker directly. If the parent's phone is
still set up as an individual from earlier, FamilyFi detects it (which apps the picker lists can't be
read, but `AuthorizationCenter.authorizationStatus == .approved` on the parent's phone can) and tells
the parent how to undo it (Settings, Screen Time, Apps With Screen Time Access,
FamilyFi off; reinstall if that is not enough, per device test 1).

**The child's phone tells FamilyFi how it is set up.** FamilyFi Me reports, with the `protection` it
already sends, whether Screen Time was allowed as a child or as the person's own device. Today it
falls back to `.individual` when Apple refuses `.child` with `invalidAccountType` (a teen's or adult's
own account); that fallback stays, since it is the only way such a phone can block apps, but FamilyFi
now knows and says so: for such a phone the parent's picker cannot show its apps, and the child's
Screen Time card says profiles can't be picked for that phone yet. *My call (builder check):* picking on
such a phone behind a parent check (issue 575's second path) is a follow-up, since it needs a new write
from a child's device, which the invariants forbid today and Nick would have to approve. Nick's
children are child accounts, so it does not block them. *Builder's call:* the field's shape.

**FamilyFi checks App & Website Activity.** If device test 2 shows the picker depends on it, the
child's Screen Time card says how to turn it on for that child when their apps are missing. *Left to the
builder* how to detect it; if it cannot be detected, the card's line says it is needed.

**Each pick is recorded per child.** The picker merges children's apps, so a pick is stored on the
child it was made for (as today: profiles are per child). A rule can follow one profile per child
(today's model), so School can be one rule with a pick for each child.

**The phone confirms each pick.** When FamilyFi Me receives a pick it checks whether its apps resolve
on that phone (`Label(token)` renders, or an equivalent check found in device test 4) and reports
"works on this phone" or "doesn't match this phone's apps". The parent's profile page says so. Picks
made before this fix are flagged the same way, so the parent picks again.

**Showing the chosen apps in FamilyFi's design.** On the iPhone and iPad app, a profile's Apps and
websites section and the Always allowed page list the chosen apps with their real icons and names
(Apple draws them via `Label(token)`), each row with a remove button, and an **Add apps** row that
opens Apple's picker with our title and a line of our words. The web and Android keep counts. Mocks
come first (the design system's Screen Time canvas) and need Nick's yes before build.

### Part 2: the phone runs the weekly schedule (familyfi-mobile-me, familyfi `src/lib`)

**What the phone stores** (App Group, written by the app, the notification service extension and the
shield action extension; read by the monitor and shield extensions):

- The child's **routine pattern**: for each rule that covers the child and either has a profile for
  them or blocks all internet, its windows (weekdays, start, end as local wall-clock times) or that it
  is always on, and what it does on the phone: its profile (mode, pick, settings), or, for an internet
  rule with no profile, every app covered but always-allowed ones, as today's `covered`. *My call
  (builder check):* a scheduled internet rule such as Bedtime turning off all internet keeps blocking
  every app away from home, as it does today; dropping it would be a quiet regression.
- The child's **overrides**: a pause of the child's group, a rule paused or lifted for this child
  until a time, extra time from an ask, each with its absolute end (or none, until the next change).
- **Always allowed** pick.
- A **version** for each change received, and the last one applied.

**What Screen Time is asked to watch:** one daily-repeating `DeviceActivitySchedule` per distinct
window (start, end) time across the pattern, named deterministically from the times. Plus one-time
wakes (`scheduleWakes`) for the moments an override changes things: a pause on a break coming back, a
lift or extra time running out, and a pause ending, so apps open on time with FamilyFi Me closed
(the operator's decision, 2026-12-24). At most 8, the wakes that block first: a pause's
end that finds no place is honoured at the next wake (any window edge, app open or blocked-app tap).

**On every wake** (monitor `intervalDidStart`/`intervalDidEnd`, app open, notification service
extension after storing a change, shield action), the phone computes **the whole state for now** from
the stored pattern and overrides: which rules are on now at the phone's local time and weekday, less
those paused or lifted for this child; then writes one settings store from scratch (today's
`ShieldPlan.apply` shape: everything covered by an internet block, else the union/intersection of the
on profiles' picks, always-allowed apps exempt, plus the on profiles' settings). This is state-based,
not edge-based, so a missed wake is corrected at the next one.

**Re-registering schedules:** when the pattern's distinct window times change (a change received), the
phone stops schedules no longer needed and starts new ones. If Apple refuses one (`excessiveActivities`
or another `MonitoringError`), the phone records which rule it could not schedule and reports it; the
parent sees "Dinner isn't scheduled on Sam's phone: too many different times". FamilyFi never drops a
rule quietly.

**Overnight windows** (21:00–07:00): one schedule if device test 7 shows Apple handles it, else two
(21:00–23:59 and 00:00–07:00), with the state computation making the minute between seamless.

**Local clock:** the pattern holds wall-clock times, and the phone evaluates them in its current time
zone. `lib/rule-windows.ts` and the child's day (`child-day.ts`, `shield-plan.ts`, `profile-day.ts`)
take the phone's zone where they compute what the phone enforces and shows, instead of the household's.
*Builder's call:* where the household zone still matters (the parent's view of when Bedtime ends for a
travelling child shows the child's local time, labelled).

**Clock lock:** whenever any rule has a scheduled window for this child, the settings store also sets
`dateAndTime.requireAutomaticDateAndTime`, so changing the clock is not a way out. Whether it also stops
time-zone changes is unknown (device test 12); if not, the setup note tells parents to lock time zone in
Apple's Screen Time.

**The block screen** names the rule and its schedule ("Off during Bedtime · until 7:00 AM"), from the
same stored state, in place of today's covered screen subtitle where a profile is what covers the app.
Words per `docs/voice.md`; mocks first.

**What goes away:** the week-ahead plan's one-shot wakes, `PLAN_DAYS`, `PLAN_MAX_WAKES` and the plan's
horizon; "Not up to date / Open FamilyFi Me to update" in the Next change widget no longer means the
plan ran out (the widget reads the stored pattern). The K5 test schedule stays only if still useful.

### Part 3: changes reach the phone and are confirmed (familyfi, getfamilyfi.com/push, familyfi-mobile-me)

**What the server sends.** After any write that changes what a child's phone should do (rule windows,
mode, enabled, a rule's cover of the child, a pause or lift for the child, an answered ask, a profile
or its pick or settings, always allowed), the server sends that child's FamilyFi Me phones a push of a
new FamilyFi Me alert kind, collapsed per phone, carrying a version number. It rides
`PushRegistration.supportedKinds`, so older FamilyFi Me versions never get it. `docs/invariants.md`
(FamilyFi Me registers for `ask.answered` only) and `docs/api.md` change; the authorization matrix
stays (no new route if the phone fetches with its existing reads).

**How the phone takes it.** The push is a visible, passive notification (`mutable-content`, interruption
level passive, a short line in FamilyFi Me's voice, *words left to the builder per voice.md*). The
notification service extension cannot hold a session, so either:

- **(a)** the push carries the change itself, sealed to the phone's alert key like `ask.answered`
  today, small enough for a push; or
- **(b)** the push carries only the version, and the change is fetched at the next app open or
  blocked-app tap.

*Builder's call after device tests 14–15*, preferring (a) for pauses and asks (small) and (b) for picks
(too large for a push). Either way the extension writes what it has to the App Group and, if it holds
the Family Controls entitlement and device test 15 shows it can, applies the state at once; otherwise
the change is applied at the next wake, app open or blocked-app tap. The shield action and shield
configuration extensions apply pending changes before drawing or acting, so a child who taps a blocked
app sees the new state ("next use").

**Confirmation.** The phone reports "received" and "applied" per version, through the device report it
already sends (`PATCH /paired/devices/{its id}`, today `protection` only), at the next point it can make
a request (the app, or a background URL session if device tests allow). The parent's group view shows a
change not yet applied on a child's phone ("Paused for tonight · not on Sam's phone yet"); once applied
it says nothing extra. *Builder's call:* how long before "not yet" becomes an alert (alongside the
existing `me.quiet` "not checking in" alert).

**If the child turns off FamilyFi Me's notifications,** changes arrive only at app open; the phone
reports its notification permission and the parent sees it, as with Screen Time off today.

### Part 4: settings while a routine is on (familyfi, familyfi-mobile-me)

A profile gains settings, each on or off, applied while the profile is on:

- **No new app installs** (`application.denyAppInstallation`): a blocked app can't be swapped for
  another.
- **No multiplayer games, no adding friends** (`gameCenter.denyMultiplayerGaming`, `denyAddingFriends`).
- **No Siri** (`siri.denySiri`), for Bedtime.
- **Web filter** (`webContent.blockedByFilter`): off, adult sites, or only chosen websites (for School).
  Apple's filter takes plain domain names, not picker tokens. *My call:* the parent types the domains on
  the profile; the mocks decide the exact form.

Nick's earlier shortlist included in-app purchases; Apple's settings make it a fit for the always-on
follow-up, so it moves there unless Nick wants it per routine. Every other ManagedSettings setting
(the full list is in the research report) waits for the always-on stage. Apple offers nothing for
AirDrop, the camera or FaceTime beyond shielding them as apps. Settings follow "strictest wins" across
on profiles. Columns per setting on the profile (as 661 stage 3 planned), mocks first, and the
always-on stage's mocks already exist in the design project.

### Part 5: device tests before the build (Nick's phone and his children's)

A throwaway test build, in the order that decides the most:

1. Parent's phone with no Screen Time permission (and, if needed, FamilyFi reinstalled): the picker
   shows the children's apps, not the parent's.
2. Turn App & Website Activity off for one child: do that child's apps leave the parent's picker?
3. A pick made on the parent's phone, sent through the server, blocks those apps on the child's phone.
4. `Label(token)` draws the child's app names and icons on the parent's phone and on the child's.
5. One pick covers the child's iPhone and iPad.
6. A child's reinstall of FamilyFi Me (and, if possible, a new device): do saved picks still work?
7. A 21:00–07:00 daily repeating schedule: one interval each night, `nextInterval` as expected.
8. How many schedules Apple accepts before refusing, on the current iOS.
9. FamilyFi Me not opened for 8+ days: the schedule still applies each day.
10. Phone powered off across a window start: state is right at the next use.
11. A 3-day schedule window and the weekday check: weekends change nothing.
12. `requireAutomaticDateAndTime`: clock and time-zone changes blocked?
13. Shield wording: the block screen shows the rule name and end from stored state.
14. Notification service extension runs for the new kind with the app swiped away and the phone
    locked; how large a sealed change can be.
15. With the Family Controls entitlement on the notification service extension (a development build,
    where it needs no grant): can it write the settings store? If yes, Nick asks Apple for Family
    Controls distribution for `com.getfamilyfi.me.alerts` (Nick, 2026-12-19); if no, it is skipped and
    changes apply at the next use.
16. Apps on Apple's Always Allowed list vs a category shield and an app-token shield.
17. Two profiles on at once (block + allow-only): the combined shield is what FamilyFi computes.
18. A pick of more than 50 apps: what Apple does.
19. The token expiry notice on iOS 26.5+: when it fires and whether `refresh` works for a child's pick.

*My call (builder check):* the tests run first, on Nick's phone and his children's (only he can run
them), and the build plan is written after, so it has no forks. Results go into this document before
the build plan, and any that contradict a decision come back to Nick.

## Constraints

- Repository rules: mocks before anything a family sees, Nick's yes before build; API changes follow
  `docs/api.md` and the OpenAPI coordination rules (the apps adopt the change with their next real change;
  `x-min-me` if a route FamilyFi Me reads changes incompatibly); invariants updated with their tests;
  reviewers per AGENTS.md (reviewer, design-reviewer, api-reviewer, db-reviewer as touched).
- The relay (`getfamilyfi.com/push`) deploys on merge and waits for Nick.
- FamilyFi Me's version lines follow the server's (Me 1.3 with FamilyFi 2.3); this is pre-release work.
- iOS minimum stays where FamilyFi Me is today; features that need 26.2 / 26.5 (picker title, shield
  opening the app, store `isActive`, token refresh) degrade gracefully below.
- A child's device stays within what it may do (invariant: reads its own group, reports its own
  state); nothing here lets it administer.

## Left to the builder

- Field shapes: the phone's report (authorization kind, notifications, received/applied versions,
  refused rules), the stored pattern's format in the App Group.
- How the server computes "what changed for this child's phone" and the version scheme.
- (a) vs (b) delivery per kind, after tests 14–15.
- Copy for every new line (voice.md), all through mocks.
- Splitting the work into pull requests across familyfi, familyfi-mobile, familyfi-mobile-me and
  getfamilyfi.com, in an order that keeps each shippable (likely: device tests; picker fix; on-phone
  schedule; change delivery; settings).

## To review: Screen Time at a second house

Not part of these stages. Nick wants to see what this looks like before anything is built. Until then,
a yes from a parent at the second house opens that house's Wi-Fi, but not apps that the main house's
rules cover at that moment.

- **Whose rules:** at the second house, do its rules replace the main house's on the phone, add to
  them, or only its extra time and pauses count?
- **A yes at the second house:** should it open apps the main house's rules cover?
- **Profiles and picks:** each house has its own. Does a parent at the second house pick apps again?
- **Telling where the child is:** location all the time, Wi-Fi, or a choice by hand; and what applies
  between houses, or when the phone can't tell.
- **Changes sent to the phone:** a push doesn't say which house sent it, and the phone has one alert
  key for every house. A key for each house would tell them apart.
- **What each parent sees:** what the second house's Screen Time card says while the child is at the
  main house, and the other way round.
