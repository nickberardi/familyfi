# Design

How FamilyFi is experienced and how it looks: who it is for, the path a household takes from finding FamilyFi to living with it, every place it shows up, and the design system each of those places is built from. It covers the web here and the native apps ([familyfi-mobile](https://github.com/nickberardi/familyfi-mobile) and [familyfi-mobile-me](https://github.com/nickberardi/familyfi-mobile-me)), which read this file from their `vendor/familyfi` submodule. With its reference pages it is sufficient alongside tracked source for UI work in a fresh clone.

This file is a framework: the rules a new page is built from, and the way to choose when two paths look right. It is not a list of pages. How one surface applies the rules, with its exact words, sizes and the date each was decided, is recorded in the reference pages under [design/](design/), which are part of the design system:

| Reference page | What it records |
| --- | --- |
| [shared-components.md](design/shared-components.md) | Which components the web and the apps share, and the parts map: which part to reach for before drawing a control |
| [interaction.md](design/interaction.md) | The Devices list, devices that run a paired app, the Screen Time card and profiles |
| [dialogs.md](design/dialogs.md) | Choice sheets on each platform, the category sheet, the pairing sheets |
| [forms.md](design/forms.md) | Choosing a UniFi site, first-time setup's login step |
| [pages.md](design/pages.md) | The Setup page, the assistant sign-in page, phone navigation |
| [cards.md](design/cards.md) | The group card, rule editor, settings cards, houses, alerts, categories, content filtering |
| [copy.md](design/copy.md) | Alert wording, a child's day and asks, the heads-up, Pair FamilyFi Me, FamilyFi Me on a TV |
| [brand.md](design/brand.md) | The SVG masters, the lockup, each app's icon, the apps' setup steps |
| [phone-and-watch.md](design/phone-and-watch.md) | Both watch apps, Connection, the Block switch, Siri, countdowns, FamilyFi Me outside the app |
| [states.md](design/states.md) | How blocked, open and a countdown look on every surface, for a parent and for a child |

Read this file before any UI work, then the reference page for the surface you are changing. A rule that holds everywhere goes in this file; how one surface applies it goes in its reference page. [Voice and tone](voice.md) holds the voice, and [Group states](group-states.md) what a group card says and does.

## Who it is for

| Person | What they want | Where they meet FamilyFi |
| --- | --- | --- |
| **A parent who is an administrator**, or whoever looks after the home network. Comfortable with apps, may never have opened UniFi's firewall settings, reads in a hurry and often on a phone ([voice](voice.md#who-reads-it)) | To see who is online, and to block or unblock in a couple of taps | The web, the FamilyFi app, a watch, system controls, Home Assistant, an AI assistant or agent |
| **A child or teen** | To know what is blocked, why and until when, and to ask for more time | FamilyFi Me on their phone, watch or a shared TV. They see only their own group and the Things a parent shares, and change nothing |
| **Any other family member** | | Their devices follow their group's rules. They have no login |

Only administrators use FamilyFi. A family member card does not imply a login ([product context](../AGENTS.md#product-context)).

## What a household can count on

Each line is something FamilyFi already promises a household, in the [README](../README.md#how-it-works) or in the rules below. Check a design against them first.

- **Rules are in the family's words.** A rule goes by the name a parent gave it, and a household page never asks a parent to think in policies ([Copy](#copy)).
- **The gateway keeps the rules.** A schedule still starts on time while FamilyFi restarts or updates.
- **FamilyFi changes only what it made.** It never changes, turns off, deletes or reorders a policy the household set up in UniFi.
- **It stays at home.** There is no FamilyFi cloud account. Alerts and Finding home each have a switch and a closed **What leaves your home** disclosure that lists exactly what leaves ([Cards](#cards)).
- **A screen says what is true now.** Saved, applied and observed are shown apart; unknown is never drawn as open; the apps disable a stale screen's controls instead of queuing a tap ([Interaction rules](#interaction-rules), and familyfi-mobile's [philosophy](https://github.com/nickberardi/familyfi-mobile/blob/main/docs/philosophy.md#invariants)).
- **One meaning everywhere.** Blocked, a rule's name, a time and an ask mean the same on the web, a phone, a watch, a TV, Siri and Home Assistant ([Group states](group-states.md#what-blocked-means)).

## The household's path

The stages a household meets, from finding FamilyFi to living with it. First-time setup and the Setup page each end on a plain statement that it worked and what comes next.

| Stage | What the parent does | Where | Its guide |
| --- | --- | --- | --- |
| Find out | Reads what FamilyFi does and walks through a simulated household | [getfamilyfi.com](https://getfamilyfi.com), [the demo](https://demo.getfamilyfi.com), the [README](../README.md) | |
| Install | Starts FamilyFi with Docker on a computer at home that stays on, or installs FamilyFi for Home Assistant | The README's Install, [familyfi-home-assistant](https://github.com/nickberardi/familyfi-home-assistant) | [Install](https://github.com/nickberardi/familyfi/wiki/Install) |
| First-time setup | Six steps: save the admin sign-in, connect the gateway, pick networks, add the household, create a login, turn on suggested schedules | The web's setup steps | [First-time setup](https://github.com/nickberardi/familyfi/wiki/First-time-setup) |
| Finish setup | Works through the steps left. Setup leads the navigation until each is done or skipped | The [Setup page](design/pages.md#setup-page) | |
| Sort devices | Puts each device in a family member's group or a Things group, and decides whether new devices stay offline until assigned | Devices | [Family, Things and devices](https://github.com/nickberardi/familyfi/wiki/Family-Things-and-devices) |
| Set rules | Blocks all internet, a category, apps or websites, always or at named times, and reads what will change on the gateway before saving | Rules and the rule editor | [Rules, schedules, block and unblock](https://github.com/nickberardi/familyfi/wiki/Rules-schedules-pause-and-allow) |
| Pair | Chooses how devices reach home, then pairs the FamilyFi app, FamilyFi Me for a child, a TV, Home Assistant or an AI agent | Pair Device, Pair FamilyFi Me, Pair Agent | [Phone and Watch app](https://github.com/nickberardi/familyfi/wiki/Phone-and-Watch-app), [FamilyFi Me](https://github.com/nickberardi/familyfi/wiki/FamilyFi-Me) |
| Every day | Glances at a group card, then Block, Unblock, Resume or More time; answers a child's ask | Family and Things, on any surface | |
| Hear about it | Gets an alert for what needs them: a new device, a gateway FamilyFi can't reach, an ask, a Checkup problem, an update | The FamilyFi app's alerts | |
| Keep it healthy | Reads Checkup, installs updates, downloads a backup | Checkup, Sync, Diagnostics, Settings | [Checkup](https://github.com/nickberardi/familyfi/wiki/Checkup), [Updates and backups](https://github.com/nickberardi/familyfi/wiki/Updates-and-backups) |
| Get help | Reads the guide, emails support or opens an issue | The [user guide](https://github.com/nickberardi/familyfi/wiki), [getfamilyfi.com/support](https://getfamilyfi.com/support/), GitHub issues | [Troubleshooting and FAQ](https://github.com/nickberardi/familyfi/wiki/Troubleshooting-and-FAQ) |

A child's path is shorter. A parent pairs FamilyFi Me for them; the child scans or pastes the code, checks it is their family's FamilyFi and trusts it. From then on the app opens on one answer about right now, with today under it, a way to ask for more time, and the Things a parent shares. A notice comes before a block starts or ends, and the parent's answer to an ask comes back to the phone.

## Where FamilyFi shows up

| Surface | For | What it is for | Who decides how it looks |
| --- | --- | --- | --- |
| The web | Administrators, at home | Everything, and the only place for first-time setup, the UniFi key, setting up remote access, and connecting an agent | This file |
| The FamilyFi app on a phone | Administrators, anywhere | The three daily destinations (Family, Things, Devices) and More | This file for shared cards and meaning; [familyfi-mobile](https://github.com/nickberardi/familyfi-mobile) for native navigation, controls and layout |
| The FamilyFi app on an iPad, a Mac or an Android tablet | Administrators | The same pages behind a sidebar | familyfi-mobile |
| The FamilyFi app on Apple Watch and Wear OS | Administrators | A group's status, block and unblock, and what changes next | [Phone and watch](#phone-and-watch) |
| System surfaces: the Block switch in Control Center and Quick Settings, Siri and Shortcuts, Home screen shortcuts, a countdown on the Lock Screen, alerts | Administrators | One action or one fact without opening the app | [Phone and watch](#phone-and-watch) and [its record](design/phone-and-watch.md), drawn with the platform's own components; their words come from `src/lib` |
| FamilyFi Me on a phone, a watch and a TV, with its widget, countdown and the screen over a covered app | A child or teen | Their day, an ask, a heads-up | This file's [Copy](design/copy.md), [Brand](design/brand.md) and [Phone and watch](design/phone-and-watch.md) records, with words from `src/lib`; [familyfi-mobile-me](https://github.com/nickberardi/familyfi-mobile-me) for what the app decides itself |
| Home Assistant | Administrators | The Blocked switch, rules, asks, Checkup and updates inside Home Assistant | Home Assistant's own interface; state and words come from the server's group card status |
| An AI assistant or agent | Administrators | Reading and changing the household in conversation, within the access it was paired with | The assistant |
| getfamilyfi.com, the user guide, store listings, release notes | A parent deciding or stuck | Explaining FamilyFi | [Voice and tone](voice.md); the site's own design |

The same household meaning reaches every row; only the presentation changes. A change to a shared component or a display function in `src/lib` changes every surface that draws it.

## Choosing between two paths

When two designs both look right, choose in this order:

1. **The one that keeps a promise** under [What a household can count on](#what-a-household-can-count-on).
2. **The one the shared code already draws.** A shared primitive, action or display function before a new one ([Shared components](#shared-components)).
3. **The platform's own component**, where the surface is native: its navigation, sheets, menus, pickers, switches and symbols, at their default size and style unless a recorded decision says otherwise (2026-12-07, Nick).
4. **The one with one primary action** a surface ([Buttons](#buttons)).
5. **Neither, yet.** Where the code and this file disagree on a look nobody has decided, list it under [Open differences](#open-differences) for the operator. Anything a family sees is shown to the operator as mocks before it is built ([agent rules](agent-rules.md#design)).

## Source and sync

**This file is the source of truth** for look, voice and component behaviour: every agent (Claude, Codex, Grok or any other), CI and contributor can read it, and each rule here is tied to the code that carries it out ([agent rules](agent-rules.md#design)). The Claude artifact **FamilyFi Design System** (`fa9992dc-3b2c-4880-8b6b-75be3dad2d39`), called the project below, is the workspace where Claude draws mocks; it follows this file, and only Claude sessions with the operator's login can reach it. It replaced a claude.ai/design project in December 2026.

- **Last synced:** 2026-12-25, this file to the project: the parts under [the parts map](design/shared-components.md#the-parts-map), [state on every surface](design/states.md), the grey Limited badge, and the project's components, colours and samples that had fallen behind this file. The project keeps the log of each sync in its `github.md`. It draws its brand pictures from the SVG masters in `brand/` alone, and holds no PNG or JPEG copies.
- **Keeping the two matched** is the [design-sync skill](../.agents/skills/design-sync/SKILL.md): it pulls the project into this file, and turns a design decision made in a pull request into a change for the project. A UI decision is not finished until both agree.
- **Who wins.** This file. A look the operator approves in the project counts once it is written here, in the pull request that builds it. Where the code and this file disagree on a look and the operator has not decided, it is listed under [Open differences](#open-differences); never settle it silently in either direction.
- **Review.** Before a pull request that changes UI, the `design-reviewer` subagent (`.claude/agents/design-reviewer.md`, `.codex/agents/design-reviewer.toml`) checks the diff against this file. See [Pull requests](../AGENTS.md#pull-requests).
- Local `designs/` exports (`Web Design.dc.html`, `Sign In.dc.html`, `_ds/`) are optional references and never committed. This file and the project take precedence over them.

## Ownership

| Concern | Authoritative location |
| --- | --- |
| Web colour, typography and spacing tokens | [globals.css](../src/app/globals.css); font loading in [layout.tsx](../src/app/layout.tsx) |
| Reusable controls and marks | [src/ui](../src/ui) and [src/components/ui](../src/components/ui); compose these before introducing a new primitive |
| Brand artwork and its composition | The SVG masters in [brand](../brand), rendered by `scripts/brand/render.mjs` through `brand/assets.json` (`public/brand` is their output), and [Logo.tsx](../src/components/ui/Logo.tsx) |
| Access labels, schedules and actions | [display.ts](../src/lib/display.ts), [group-actions.ts](../src/lib/group-actions.ts), [pause-sheet.ts](../src/lib/pause-sheet.ts), [rule-actions.ts](../src/lib/rule-actions.ts), [day-timeline.ts](../src/lib/day-timeline.ts), [group-schedule.ts](../src/lib/group-schedule.ts), [internet-zone.ts](../src/lib/internet-zone.ts), a child's day in FamilyFi Me ([child-day.ts](../src/lib/child-day.ts); at large text the time heads each block of the day instead of a side column) and [shared vectors](testing.md#display-vectors) |
| Components shared with the native app | [src/ui](../src/ui): React Native components the web renders through react-native-web; see [shared components](#shared-components) |
| Rule and resolver verdicts | [rules.ts](../src/lib/rules.ts), [upstream.ts](../src/lib/upstream.ts) and [DNS categories](dns-categories.md) |
| Native typography, navigation and adaptive layout | [familyfi-mobile's components and design](https://github.com/nickberardi/familyfi-mobile/blob/main/docs/architecture.md#components-and-design-srccomponents-srcdesign); read its current sources for platform details |

Shared meaning must survive platform adaptation: Pause blocks all internet for a group and names that scope, an internet rule is optional, time follows the household timezone, and unknown observations remain unknown. Native
controls, fonts and navigation can differ; web CSS dimensions are not a native layout specification.
Record deliberate web choices here and native choices there, with links rather than mirrored claims.

## Non-negotiables

- **Never restyle a verdict.** See [Colour](#colour).
- **Accent blue is interaction only**, never a verdict. Its uses as state are named exceptions: the internet rule (its band on the day timeline and its Internet mark), CHANGE in an editor's write preview (2026-12-07, Nick), and a Filter rule's "Turned on for …" line under the switch the editor turned on for a pick (2026-12-11, Nick; the canvas "Content rule mock-ups", Requires board); the Connection diagram's node glyphs are the one drawing in it (see Connection, below). Nothing clickable takes the brand cyan.
- **Everything sits on a card.** Hairlines do a shadow's job; only sheets, toasts, dropdowns and popovers (with `--ff-shadow-toast`), switch knobs, the phone's card stack and a row being dragged into order lift.
- **14px is the floor** for anything a person reads. The exceptions are the 10 / 9 caption and state word under a `Mark`, the letters and glyphs inside a mark (monograms at 9 to 12px, the More mark's count and a checkbox's check at 10px; 2026-12-07, Nick), and the web navigation's footer line at 11px (see [Type](#type)); the logo tagline is artwork.
- **Voice:** second person, sentence case, no exclamation, no emoji. Destructive copy states the consequence in one sentence before the button.
- **Flat backgrounds.** No gradients, imagery or illustration; the only blur is the header wash (`--ff-blur-header`), on both Apple Watch apps the state tint described under [Phone and watch](#phone-and-watch), and the child drawing on the brand navy of FamilyFi Me's widget and countdown card, of a parent's ask alert held open (2026-12-03, Nick; under Alerts and FamilyFi Me outside the app), of Pair a TV's check card (2026-12-19, Nick; under FamilyFi Me on a TV), of FamilyFi Me's TV app and of its covered screen.
- **Motion is near-instant.** Nothing bounces except the phone's card stack settle.

## Shared components

`src/ui` holds the components the web and the native apps draw from one source. They use React Native primitives (`View`, `Text`, `Pressable`) and `aria-*`/`role` props, which react-native-web renders as DOM, and their logic lives in `src/lib`. Where the web needs something react-native-web cannot give it, a `.web.tsx` beside the component keeps the same exports. Platform controls (a text field, segmented control, switch, time and day pickers, select, link, confirmation and copying to the clipboard) come from `UIContext`: the web passes its own in `DefaultUI.web.tsx`, and each native app its platform's. Build a screen both clients show from these before writing a web-only or app-only one.

- Colours come from `useUI().color("<token>")`, never a literal: the web's `DefaultUI.web.tsx` returns `var(--ff-<token>)`, and native clients supply the palette for their appearance through `UIProvider`. Glyphs come from `useUI().Icon` (Phosphor's `Icon` on the web), and form controls from `useUI().TextField` and `useUI().Segmented`: the web passes its own input and segmented control (`src/components/ui`), so a shared form's fields are the web's own elements, and native clients pass their platform controls.
- react-native-web resets `line-height`, so every shared `Text` sets its own: 20px at 14px, as the web's `leading-5` (2026-12-07, Nick), and 1.5× its size elsewhere. Pressed controls use `PRESS_OPACITY`, the web's `--ff-press-opacity`.
- A web-only concern (a Next `Link`, a DOM sheet) stays in the `src/components` wrapper around the shared component and reaches it through a prop or slot, such as the group schedule's `footer`.
- Before drawing a control, look in the [parts map](design/shared-components.md#the-parts-map): each part the product draws in four or more places, its code and its rules.

In full: [design/shared-components.md](design/shared-components.md).

## Interaction rules

- Present the household task and its result in plain language. Keep gateway implementation details in diagnostic views where they help an operator act.
- Reuse the shared action and display functions so cards, details and sheets agree on labels and available actions. Do not infer actions from colour or duplicate schedule calculations in a component.
- Show saved configuration separately from enforcement progress. Use the existing mutation feedback and per-action change tracking described in [key flows](architecture.md#key-flows).
- Distinguish initial loading, an empty household, a failed request and an unknown measurement. A retained result after a failed refresh is not evidence of a fresh observation.
- Preserve keyboard access, accessible names and visible focus when composing controls. Verify desktop and phone layouts, including relevant loading, empty, pending and failure states.

In full: [design/interaction.md](design/interaction.md).

## Type

**Inter** carries every UI size and **JetBrains Mono** the machine column — MAC addresses, IPs, policy names, endpoints, timestamps. Both are loaded by `next/font` in `src/app/layout.tsx`, which downloads them at build time and serves them from the deployment, so a household gateway never reaches Google Fonts at runtime. `--ff-font`, `--ff-font-display` and `--ff-font-mono` are the only names to use; `@theme` forwards Tailwind's `font-sans`/`font-mono` to them, so `font-mono` on an identifier is correct and a hand-written stack is not.

**Size ramp:** 26 stat · 21 page title · 17 object title on web, 19 on phone (group card, rule card, `EditorSection`) · 17 sheet and dialog title · 16 input and phone action · 15 sidebar wordmark · **14 body, the floor**. Labels, chips, segmented controls, the On/Off pill, time fields, day letters, section labels, tags, notes, table headers and the write-preview verbs are all 14px. Only the `Mark` caption (10px) and its state word (9px), the letters and glyphs inside a mark (monograms at 9 to 12px, the More mark's count and a checkbox's check at 10px; 2026-12-07, Nick), and the web navigation's footer line (11px: the version, Star us and Report issue, with GitHub's logo at 11), are smaller. The footer is a quiet colophon under the account card, set at 11px by the operator (2026-11-30, Nick); it is not a pattern for other text.

- **Card titles have two tiers.** Panel headers on settings-style cards (Settings, Pair Device, Resolver, Updates, Diagnostics, Checkup) are 14px/600. Object and section titles (group card, rule card, `EditorSection`) are 17px/600 on web and 19px on phone.
- Weights are 400, 500, 600 and 700. Titles and monograms track at -0.01em. Body leading on 14px text is 20px everywhere, web and shared components alike (2026-12-07, Nick).
- **Numbers and identifiers are mono:** MAC addresses, IPs, policy names, endpoints, timestamps, console IDs. A placeholder for a missing value ("—", "No key saved") is not mono.

## Colour

- **Never write a raw colour literal.** Every colour is a `--ff-*` token in `src/app/globals.css`; add a token rather than inlining `rgba(...)` or a hex. The exceptions are `themeColor` in `src/app/layout.tsx`, which the browser reads before CSS exists, and the shared palette `src/ui/palette.ts`, which spells each token for native clients that have no stylesheet (`tests/unit/ui-palette.test.ts` keeps its light values equal to `globals.css`).
- **Palette.** Ink `#1c1c1e` on page `#f5f5f7`, cards pure white. Accent `#0066cc` is the only interactive colour. Semantics: on `#1e7a34`, paused `#c04c00`, danger `#c8100a`, now-marker `#ff9500`, upstream `#5854d6`. Alpha ink tints (`--ff-ink-2/3/4`) carry hierarchy instead of extra greys. Transparency is for ink hierarchy and row tints, never glassy decoration.
- **The verdict palette is one system.** Five states — `rule`, `blocked`, `partial`, `open`, `unknown` — each with an ink, a fill and a line under `--ff-verdict-*`. The colour answers *who* is blocking, which is why none of them borrows the accent. Never restyle a verdict locally and never reuse those colours for something that is not a verdict. One exception, decided on purpose: a group's status badge (`StatusBadge`) is a state, not a verdict, and draws its green "Online", grey "Limited" and red "Blocked" through its own `--ff-status-*` tokens, which share the `open` and `rule` values (Limited the ink tints); a verdict never uses the `--ff-status-*` tokens. `unknown` means we could not look; it must never read as `open`.

| State | Colour | Meaning |
| --- | --- | --- |
| `rule` | red ink on light red | A FamilyFi rule is blocking it right now. Always wins the display over an upstream verdict. |
| `blocked` | white on medium purple | Fully blocked upstream by DNS |
| `partial` | purple on light purple | Partially blocked upstream by DNS |
| `open` | green on light green | Measured all-clear |
| `unknown` | grey on grey | Never checked; never the same as open |

A mark's state word renders even when blank (as a non-breaking space) so a row of marks keeps one baseline. Notice tones (info, success, warning, danger) answer *who is speaking* and never borrow verdict colours.

## Spacing, radii and widths

- **Spacing.** 18px card padding, 24px page padding on web (16px on narrow screens and on phone), 16px between cards, 14px mark gutter. Rows are 12–14px vertical. These are the product's values, not a 4/8 grid.
- **Radii.** Chips 6, controls and fields 7 (`--ff-radius-control`), buttons 9 (`--ff-radius-button`, every button including card-foot buttons), tiles 10, cards 12 and up, pills 999. Group and network marks are rounded squares at 25% of their size.
- The Card System's density ladder is 44 / 32 / 24 px marks — comfortable, compact, dense. Never a fourth size. (The 22px filter mark and the 34px category and Internet tile are marks of their own kind, not density steps.)
- **Widths** are content widths; padding is extra. Detail pages 960, editors 760, confirm dialogs 400, form dialogs 520.
- **Touch targets** are at least 44px on phone; a tight row's remove `x` has a 32px target on web.
- Prefer a shared primitive in `src/ui` or `src/components/ui` over a fourth copy of the same control. If you are writing a segmented control, a mark, a day picker or a pill, one already exists.

## Buttons

- **A button's role decides its look**, never the page it sits on. `primary` is the one main action, filled in the accent; `secondary` an alternative, accent text on a light accent wash with an accent hairline; `destructive` removes or turns something off, filled red, and always asks first; `cancel` backs out in grey text with no border; `quiet` is a tertiary action inside a row or card. Shared components take the role from `Button` (`src/ui/Button.tsx`), web components from `src/components/ui/buttons.ts`. A disabled filled button fades to `--ff-disabled-opacity-filled` (0.6), any other control to `--ff-disabled-opacity` (0.4). Button corners are `--ff-radius-button` (9px), field and select corners `--ff-radius-control` (7px).
- **Choosing the role**, by what the button does: `primary` (the one action the surface exists for), `destructive` (deletes or pulls a live policy, always names its object, "Remove device", "Delete rule", and always opens or sits inside a confirm), `secondary` (a real alternative, a write that isn't the primary such as "Keep it" on Checkup, and "Check now" (small) on every surface, Diagnostics included), `cancel` (always labelled "Cancel", never "Never mind"), `quiet` (a tertiary action inside a row or card).
- **Order:** Cancel left, primary right-most. Labels name the verb and its object, never "OK" or "Submit". While busy, both lock and the primary shows its progressive form ("Saving…").
- **In-card single actions stay filled** (Unblock, Resume, Export household, Replace key, Save timezone).
- The one exception to "Cancel is left-most": an edit dialog may carry one "Delete…" as red text on the far left of its footer. The rule editor's header "Delete rule…" is a red fill. In tight rows (the Devices list) remove is a red Phosphor `x` that always opens the confirm.
- **The delete row** ends an edit page in the apps (a group, a rule, a watch, the phone's own connection), and the Screen Time profile form everywhere; a web dialog or editor uses the bullet above instead. It reads "Delete group…" in danger ink on `--ff-danger-fill`, full width, 44 tall, radius 9. It always opens a confirm, whose own button is the red `destructive` one.
- Hover darkens the accent (`--ff-accent-hover`) or warms a row tint; press drops opacity to `--ff-press-opacity` (0.72). No scale transforms.

## Dialogs

- **One dialog frame.** Every web dialog is `Modal` (`src/components/ui/Modal.tsx`), usually through `SheetFrame`: a 400px `confirm` for a question, a 520px `form` for something to fill in. It takes focus, keeps Tab inside, closes on Escape (the topmost only) and on the scrim, and returns focus to its opener. The title is 17px semibold, the consequence under it 14px grey; the footer is right-aligned with Cancel left of the action and the main action right-most. Shared dialog content draws the same with `DialogHeader` and `DialogFooter` (`src/ui/DialogParts.tsx`), which stack full-width buttons, main action first and Cancel last, once there is more than one action. The cancel label is always "Cancel".
- **Ask with the styled confirm, never the browser's.** `useUI().confirm` on the web is `askConfirm` (`src/components/ui/ConfirmHost.tsx`), drawn by the `ConfirmHost` the root layout mounts. Pass `destructive: true` when the step removes or turns something off. Browser tests answer it with `tests/browser/confirm-dialog.ts`.
- **Sizes.** `confirm` (400) for any decision about something that already exists: delete group, delete rule, remove device, remove login, revoke, sign out everywhere, turn off resolver checking, remove the DoH override. `form` (520) for creating or editing, Create login included, up to **six controls**. A form that outgrows that is an `EditorPage`.
- **Anatomy.** Title 600 with no footer divider. A failed save shows as a danger `Alert` above the footer, never only in a toast behind the scrim.
- **Destructive confirms.** The consequence goes under the title in one sentence naming everything that is lost: deleting a group also deletes the rules only it uses; removing a login signs the person out and removes their phones, Watches and agents. Then Cancel, then a red filled button naming the object. A red-filled button always opens a confirm.
- **Choice sheets** (Pause, Block, Unblock, a child's ask, and a category or app rule's sheet) are the 400 frame with option rows in the padded body, never a stack of full-width buttons. Every title is a question, and the option with no end time is always last. On the web Cancel sits alone at the right of the footer; the apps draw no Cancel row, and each platform closes the sheet its own way, by Apple's and Google's sheet guidelines.
- On the phone the same content is the app's `Sheet` (familyfi-mobile), with the same anatomy and footer rules except a choice sheet's way out.

In full: [design/dialogs.md](design/dialogs.md).

## Notices

- **A notice that asks for attention is an `Alert`** (`src/ui/Alert.tsx`): `warning` for a condition or consequence to know about, `danger` for an error, `info` and `success` for news; `role="alert"` for an error that just happened. An explanation that asks nothing of anyone stays a plain grey note.

- An `Alert` has a tone icon, an optional 14px/600 title in the tone's ink, a 14px body in `--ff-ink-2`, and at most one accent text action. Its tint is painted over the card colour so it looks the same on the page and inside a card. One shared component for web and phone.
- It sits above what it is about and stays until the condition clears. Warning and danger take no dismiss. One alert per condition, at most two per page. A static caution about a consequence (the Lock DNS caution) is a warning too.
- A **Toast** sits top-centre, one at a time, for about 6 seconds (`NOTICE_MS`, longer with an action): a receipt that may carry Undo, or an error's message with Dismiss and, when the server names one, its link (2026-12-07, Nick: the code's toast stands). A failed save inside a dialog still shows as a danger `Alert` above its footer, never only in a toast behind the scrim.
- **An error may carry one outbound link** under its message, when the server's error names somewhere to go next (`error.link`, such as the demo's "Set up your own"): the shared `ExternalLink` in accent 14px/600 with its out-arrow, on its own line, with a 44pt touch target in the phone app (on the web the anchor's own box is its target). It is drawn by `ErrorNote` (`src/ui`, on shared and web-only cards alike, announced as an alert), as a danger `Alert`'s one action (an `href` action, which is a link, not a button), and under the toast's message, never in its action slot.
- The **status cards** in the rail and on More (`src/ui/StatusCards.tsx`: sync status, devices to assign, the signed-in account; update available) are not `Alert`s.

## Forms

- **Fields** use `.ff-input` (in `globals.css`): 16px text, the input line, and an accent border with a 3px focus ring. Labels over a field are 14px semibold in `--ff-muted`, on the web and in the app (`FieldLabel`, `FormField`, and the sheets' own label markup).
- `Field`, `TextField`, `TimeField` and `TogglePill` are in `src/components/ui/Controls.tsx`; shared forms get their fields through `useUI()`. `Field` stacks the label over its control in every sheet. Never `outline: none` without a replacement focus style.
- **Filter chips** ([FilterChips](../src/ui/FilterChips.tsx)) narrow a list on the page: pills in a wrapping row, 14px semibold, the picked one in the accent fill and line, the first showing everything. The Rules page has one row of groups, starting with All, each chip a link. Pair Device, Pair Agent and Pair FamilyFi Me sit them above their paired devices or agents card in two rows, people (Everyone, then each adult a device acts as or the person FamilyFi Me is for) and access (Any access, then each access tag the list has), narrowing in place; a row with one choice is left out (2026-11-30, Nick: the Rules page's filtering for paired devices).
- **Segmented** (`src/components/ui/Segmented.tsx`; Always | Scheduled, Person | Network) is a white chip on the field trough, 14px at every size. In the apps, from large text (`STACK_AT`) a segmented control becomes a list of choice rows ([ChoiceList](../src/ui/ChoiceList.tsx)), at least 44pt each, the chosen row checked at its end on both platforms, because the platform control keeps its labels small and three can't share a row at that size.
- **DayPicker** (`src/components/ui/DayPicker.tsx`) is seven 32px day toggles with 14px letters, accent fill when selected; it wraps on very narrow screens (about 320px).
- **TimeField** ("Offline", "Back on") has its 14px label inline to the left, in `--ff-muted` like a label over a field, and a 14px value. The pause sheet's inline "Until", "hr" and "min" are the same.
- **Every switch is the On/Off pill** (14px). A control that turns something on or off is a real switch, never a button labelled with its state. Quarantine's pill reads Enforced / Off.
- **Tick** (`src/ui/Tick.tsx`) is an 18px box for choosing several rows of a list, with a dash on the header's box while only some are chosen. The row is the checkbox. A setting is a switch, never a tick.
- **CopyRow** (`src/components/ui/CopyRow.tsx`) is a labelled mono value on the field ground with a secondary **Copy**, which reads "Copied" for a moment. The value breaks anywhere, so it is never cut off.
- **Disclosure** (`src/ui/Disclosure.tsx`) is a hairline box, closed until asked, titled with what is inside ("What leaves your home"), never "More". It never hides a consequence, an error or an action the page needs.
- Disabled is 0.4, or 0.6 on filled buttons, and nothing else.

In full: [design/forms.md](design/forms.md).

## Pages and navigation

- **PageHeader** (`src/components/PageHeader.tsx`): sticky 21px title, a subtitle that is one plain line with no full stop, and at most one accent action. Every detail page has one that names the item (device and category pages included). An editor's Save is that one action; there is no pinned footer. Its actions sit right-aligned in one group (a lesser one first, the accent one right-most); the title block keeps at least 16rem, so on a phone the actions wrap under the title, still right-aligned, rather than squeezing it to a word a line (2026-11-20).
- **Back links** (`src/components/ui/BackLink.tsx`) sit under the page header, beside the editor's Unsaved changes note, in one style (2026-12-07, Nick): "← Label", 14px semibold accent. A rule opened from a group reads "← Rules for <name>". ‹ is retired.
- **Loading** shows the page header, never a blank page. A real not-found is the header and back link, then an `EmptyCard` saying so. A failed load is a danger `Alert` with "Try again", never "not found".
- **EmptyCard** (`src/ui/EmptyCard.tsx`; not found is `src/components/ui/NotFound.tsx`) is the one-line "Nothing here yet." in a card's place.
- **Web navigation**: the rail on the left, 232px wide (`--ff-rail-width` in the project, `.ff-shell` here; the project's old 220 is gone, 2026-12-07) with four groups (Household, Network, Pairing, System), and while the household has [Setup](design/pages.md#setup-page) steps left, Setup first in Household with their count as a calm (`paused`) badge; Pairing holds Pair Device, Pair Agent (web only) and Pair FamilyFi Me; its section headings are the only uppercase labels in FamilyFi. On narrow screens the rail becomes a drawer behind a top bar, page padding drops to 16px and auto-fit grids collapse to one column under 768px; the top bar holds the menu and the page's name, the stacked lockup heads the drawer, and the web never draws the phone's card stack (2026-12-07, Nick).
- **Phone navigation**: the tab bar holds only the three daily destinations (Family, Things, Devices) plus **More**, and never a fifth tab, except **Setup** first while the household has [Setup](design/pages.md#setup-page) steps left. A new page is one entry in More, pushed full-screen with a back button. The iPad's, Mac's and Android tablet's sidebar uses More's groups.
- **The Setup page** finishes setting a household up after first-time setup. While any step is left it leads the navigation and is the page FamilyFi opens on; once every step is done or skipped it leaves the navigation and FamilyFi opens on Family.

In full: [design/pages.md](design/pages.md).

## Cards

- **Card** (`Card` in `src/components/ui/Controls.tsx`) is the white ground with a hairline border (`--ff-hairline-card`). Padding goes through `className`: card padding for content, none for flush row lists.
- **CardHead** heads every settings-style card: a 14px/600 title in ink over one muted 14px line, 18px sides, a hairline (`--ff-hairline-card`) under it, and at most one thing at its right (a switch, a status, a small button or a count).
- **ListRow** is a row in a card: a 32px circle with a 17px glyph (as `src/ui/ScreenTimeCard.tsx` draws it), a 14px/600 title with its tags beside it, 14px lines in `--ff-ink-2`, then what the row does. A row that opens a page is one target ending in a chevron; a row with its own button has none. The circle is grey (`--ff-field`), the accent tint for a step to do and the paused tint for something that needs attention, as on Setup and Checkup. A group or person leads with its `Mark`.
- **CardFoot** (`src/ui/CardFoot.tsx`) is the one foot for the group card and the rule card: the state lines on their own row when the card has them, then a row of outlined buttons (white, hairline-card border, radius 9, 14px semibold, ink text). The strong action (Resume, Unblock) stays a filled primary. The item's own page (Details on a group card, Edit on a rule card) sits left on its own; the other actions sit right, the primary right-most. At large text (font scale 1.35 and up, `STACK_AT` in `src/ui/use-large-text.ts`, the one threshold for every shared stacking) the buttons stack. "More time" is a button here on the rule card; on a group card it leads the dropdown instead. `ActionRow` is retired.
- **GroupCard** (`src/components/GroupCard.tsx`, with `src/ui/GroupCard*.tsx` and `ExpandingGroupCard.tsx`) opens and closes. Closed: identity, caret, Internet mark, divider, one fitted line of categories, and a waiting ask from FamilyFi Me as the ask strip under the header. Open: the group's one button (Block, Unblock or Resume) in the corner, today's schedule, categories, app rules, then a `CardFoot`. What its badge, line and button say and do is [Group states](group-states.md). A device in a group has the group's own badge, line, button and dropdown, never a style of its own.
- **SectionLabel** (`SectionLabel` in `src/ui/CategoryMarks.tsx` for shared components, and a web copy in `src/components/FilterMarks.tsx`) is 14px, 600, `--ff-ink-2`, sentence case: group card sections, table headers, Sync stat tiles, release notes, Running / Newest, Checkup heads, "How to fix".
- **Tag** (`src/ui/Tag.tsx`) is a grey square, sentence case, 14px: "Built-in", "Experimental".
- **Day timeline** (the project's `ScheduleBar`; `src/ui/DayTimeline.tsx`, inside `src/ui/GroupSchedule.tsx`) is the 24-hour strip: every rule on one bar (internet in accent, others in `--ff-schedule-1…5-fill` and `-line`), the orange hairline is now, 14px hour labels (12 AM, 6 AM, Noon, 6 PM). When large text leaves too little room, the labels drop to 12 AM, Noon, 12 AM, then to the two ends (`timelineHours` in `src/lib/day-timeline.ts`), never wrapping or overlapping.
- **RuleCard** (`src/ui/RuleCard.tsx`, listed by `src/components/rules/RulesList.tsx`) is one card for every rule, standard or built-in. Built-in rules (Quarantine, Lock DNS, Countries, later SafeSearch) differ only by the "Built-in" tag and list first, in that fixed order; then the household's rules in the order they were made, which is also the order that colours a group's schedule. Its foot reads Edit, then More time, then Resume. Its title is the rule's own name; its single-app mark shows what the rule blocks, the app's name, falling back to the rule's name (never "App"); a rule blocking several apps shows the rule's own name. Monograms are word initials for two or more words ("Kid apps" → KA), otherwise the first two letters (TikTok → TI). Captions cap at two lines with an ellipsis.
- **A new built-in rule** defines its id and Phosphor glyph, its "Blocks" summary, its Applies to wording, its switch words if On/Off would mislead, what a pause lifts, its own page, and its Checkup entry. Built-ins are never deleted or renamed and never appear on a group's schedule.
- **Editor pages** (the `EDITOR_PAGE` layout in `src/components/ui/BackLink.tsx`, sections from `src/ui/EditorSection.tsx`) are the long-form destination: 760 wide, Save in the page header, the write preview always visible, and leaving with unsaved changes asks first.
- **Write preview.** NEW / CHANGE / DELETE / KEEP stay uppercase mono at 14px, each a tinted fill with coloured text (NEW in the on green, CHANGE in the accent, a named exception to it being interaction only, DELETE in the danger red, KEEP on the field fill in `--ff-ink-3`; 2026-12-07, Nick), in a fixed-width column. They are not Tags. Rows sit directly in the editor card.
- **Settings cards** (Settings, Pair Device, Resolver, Updates, Diagnostics, Checkup) carry a 14px/600 panel header. The Alerts card and the Finding home card each hold one switch, one muted line and a closed **What leaves your home** disclosure that lists exactly what leaves, in plain words.
- **Card stack** (phone Family, Things and Rules): closed cards tuck 8px under the one in front; tapping a head opens it, cards above fold to peeks and cards below follow. Close by tapping the head, dragging down (commit past 90px, or 12px faster than 800px/s), Back or Escape. Layout comes from `src/lib/card-stack.ts`; the motion is familyfi-mobile's `src/design/motion.ts`.

In full: [design/cards.md](design/cards.md).

## Copy

The product writes like a careful sysadmin explaining something to their spouse: plain, second person, no exclamation, no emoji. Match the voice already in `src/lib/*-copy.ts` and the shared display functions rather than inventing copy. [Voice and tone](voice.md) holds the voice behind these rules, the words to use and avoid, and the house style for the wiki.

- **You, not we.** The app describes what it did to your network, not what it feels.
- **Sentence case everywhere.** The rail's section headings are the only uppercase labels (and the write-preview verbs, which are not labels).
- **Plain household pages.** Family, Things, Rules, Devices, Categories, Checkup, the rule editor and its write preview, and every sheet use plain words and keep "gateway". "UniFi policy", "reconcile", "desired state" and "DPI" appear only on Sync and Diagnostics, and in one note by the operator's choice (2026-12-07, Nick): a custom category on Categories reads "Custom category — report-only, no UniFi policy" (`src/lib/upstream.ts`). The sync button is "Sync now" / "Syncing…".
- **Rule, not schedule.** "Rule" is the noun for what a household makes; "schedule" is only the time view: "+ Add a rule", "Pause or change rules →", "Edit rule and schedule". Header buttons say "New X" and match their sheet's title. Apps are blocked with "Block an app".
- **Lists** read "A, B and C", with no "only": "YouTube, Roblox and TikTok · everything else stays on".
- **Status lines** (the round Online / Blocked badge and the line under it are the operator's choice, which the project now draws too, 2026-12-07). On a group card the badge says Online, Limited or Blocked (or Unblocked, for a group with a Block button default or a pause on a break, "Unblocked until 11:00 PM by Nick, then blocked again"; see [Group states](group-states.md)) and the line under it starts as a sentence. "No internet rule" only when the group really has none (its device line is then just the count, "4 devices"); "Internet rule off"; "Internet rule paused for everyone until <time>".
- **State is named, not decorated.** "Paused until 6:00 PM", "Blocked upstream", "Unknown — quarantined". Never "Oops!" or "All good 🎉".
- **This device, not this phone.** The app calls what it runs on "this device": the same app runs on a phone, a tablet and a Mac. The exception is what only a phone can do, such as setting up a Watch (`src/lib/watch.ts`).
- **Consequences up front.** Destructive copy says what will actually happen, in one sentence, before the button.
- **Alerts are written on the phone.** A push carries only codes; the words are `alertText` in `src/lib/alert-copy.ts`. A title names the event in two or three words (a child's ask and its answer name the child and what was asked), and the body is one sentence that says what to look at.
- **A child reads what a parent reads.** FamilyFi Me calls a pause what the parent's button and badge call it, **Blocked**, and names the person who blocked them by the name FamilyFi recorded, never an account. A parent's card, sheet and alert use the same words for the child's ask.

In full: [design/copy.md](design/copy.md).

## Brand

The mark is **artwork, not geometry**. `src/components/ui/Logo.tsx` composes `public/brand/shield-family.png` (the shield with the family inside), `shield-check-light.png` / `-deep.png` (the small check shield that dots the **i** of Fi, cut once per ground so it never traps the wrong colour) and `app-icon.png` (the shield on its navy tile, also the favicon and the web manifest icon). Only the wordmark is live text, so it can invert; the outlined `brand/wordmark-*.svg` are for use outside the code. **Never redraw or approximate the shield** — place the file rendered from `brand/shield-family.svg`, never a separate cut. The check shield is never higher than the dot of Family's **i**: the top of its outline is level with it, its foot 0.329em above the baseline (2026-12-07, Nick). The wordmark keeps `WORDMARK_PAD` (`src/lib/logo.ts`) at its sides and below, so neither the check shield, which reaches past the ı, nor the y's tail below the line is ever clipped by a parent.

- **Agents and people: use the SVGs, never a PNG (2026-12-07, Nick).** To place, crop, resize or recolour any brand picture (the shield, the parents, man, woman, each child with a phone or a book, the check shield, the wordmark, tagline or lockup), start from its SVG master in `brand/` and render it with `scripts/brand/render.mjs` through a manifest entry. Never edit, re-cut, trace or upscale a PNG, render one PNG from another, or redraw the mark in code: a PNG is only ever output. `tests/unit/brand-assets.test.ts` fails when a committed PNG differs from its render.
The brand ground is a separate palette from the product UI: deep navy `--ff-brand-deep`, azure `--ff-brand-cyan`, declared under the brand-layer comment at the foot of `:root` in `globals.css`. It belongs to the mark, the app icon, the splash and marketing, and, with the icon's child, to FamilyFi Me's widget and countdown card, its covered screen and its TV app, a parent's ask alert held open (2026-12-03, Nick) and Pair a TV's check card (2026-12-19, Nick). The accent blue stays the only interactive colour; nothing clickable may take the brand cyan.

- **Each app has its own icon**, cut from the family artwork and never redrawn: the web keeps the shield on its navy tile, the FamilyFi app shows the two parents, and FamilyFi Me the child.
- **The apps' setup steps are the one exception** to the product palette: they draw on the brand navy whatever the appearance, and their secondary actions take the brand cyan.
- **Where the logo goes.** Web: the stacked lockup heads the rail, sign-in and every setup step (centred, the welcome line under it). Phone: the inline lockup without tagline rides above the title on root tabs only; pushed pages drop it. The stacked signature appears once, at the foot of More. On the brand navy ground the wordmark inverts and the dot shield swaps to its navy cut.

In full: [design/brand.md](design/brand.md).

## Iconography

FamilyFi's own iconography is typographic — monograms inside `Mark`, chevrons — and that covers everything the product invented. Everything the world already named (a phone, a printer, a gear, and the categories: a play button for Video, a group of people for Social, `CURATED_SLOT_ICONS` in `src/lib/rules.ts`) comes from **Phosphor Regular**, imported once in `src/app/layout.tsx` from the `@phosphor-icons/web` package rather than a CDN.

`src/components/ui/Icon.tsx` is the only place that may write a `ph ph-…` class, and `IconName` in `src/lib/icons.ts` is the closed set of glyphs it accepts. A name Phosphor does not have renders as *nothing at all*, which is why the union is checked against the shipped stylesheet in `tests/unit/icons.test.ts`. Do not mix in a second icon pack, and do not hand-draw a replacement for a glyph Phosphor has. Named apps keep short monograms rather than real logos — a licensing decision, not a style one. Emoji are never used.

- Typed glyphs stay: ☰ × + – and the back link's ←. Phosphor covers device types, categories and the red remove `x` in tight rows. "Fewer" uses an en dash on purpose.

## Motion

0ms for state flips, 120ms for hovers (`--ff-duration-fast`), 180ms for sheets (a project value with no token here yet), easing `--ff-ease-standard` (`cubic-bezier(.32,.72,0,1)`). Nothing slides in decoratively; the gateway is the slow part, never the interface. The phone's card stack is the one element that overshoots (520ms settle, 200ms with Reduce Motion; these springs live in familyfi-mobile's `src/design/motion.ts`). Respect `prefers-reduced-motion`.

## Phone and watch

The native app keeps the shared meaning above and adapts the presentation to each platform; its own choices are recorded in [familyfi-mobile's components and design](https://github.com/nickberardi/familyfi-mobile/blob/main/docs/architecture.md#components-and-design-srccomponents-srcdesign) and checked by its own `design-reviewer`. The design system fixes these for phones:

- Same cards and verdict colours; 16px page padding; object titles 19px.
- The tab bar holds Family, Things, Devices and More, never a fifth tab, except Setup first while it has steps left.
- The Apple Watch and Wear OS show a child's waiting ask as plain secondary text under the group's status lines, not as the ask strip: it is read-only there, and answered on the phone.
- Dialogs are the app's own `Sheet` (in familyfi-mobile) with the same content and copy as the web's `Modal`.
- The card stack replaces the card grid on phones.
- **A one-tap Block switch** (Control Center, Quick Settings, a widget, Siri, Home Assistant) is another surface for group status: it is on exactly when the card's badge reads Blocked ([group states](group-states.md#what-blocked-means)).
- **A watch never reads as open once what it holds is old.** The FamilyFi and FamilyFi Me watch apps, on Apple Watch and Wear OS, say "Not up to date" once their 24-hour plan or day runs out, and a parent's watch also once it has not read FamilyFi for two hours.
- **A countdown outside the app** (a timed block, FamilyFi Me's heads-up before a block) is drawn by one shared module, `native/familyfi-countdown`, in both apps.
- **FamilyFi Me outside the app** (its widget, its countdown's Lock Screen card, the screen over a covered app, a TV) wears the app icon's brand: the brand navy ground with the icon's child.
- **A state reads the same everywhere**, the TV included: colour is never the only sign, an answer too old to trust never looks open, and red is a parent's colour, never FamilyFi Me's word for a block ([state on every surface](design/states.md)).

In full: [design/phone-and-watch.md](design/phone-and-watch.md).

## Enforcement

- Accessibility: contrast at least 4.5:1; nothing a person reads is under 14px except the exceptions under [Type](#type), and no text under 14px is drawn below 0.7 alpha. `tests/unit/mark-contrast.test.ts` checks colour tokens and `tests/browser/accessibility.spec.ts` runs axe (WCAG 2.1 A and AA) on every page in both viewports, with no exceptions.

`tests/unit/naming.test.ts` fails the build on a raw colour literal, an abbreviated product prefix, a misnamed file, an unprefixed env var of ours, a `var(--ff-…)` reference with no declaration, and a Phosphor class written outside `Icon`. `tests/unit/icons.test.ts` fails it on a glyph name the installed icon font does not have, and `tests/unit/mark-contrast.test.ts` on a verdict, accent, status or text colour under 4.5:1. These rules were written down once before and drifted anyway — the tokens existed while 71 literals sat in components — so treat the tests as the contract and this section as their explanation. Extend both together.

The `design-reviewer` subagent covers what the tests cannot: role, size, copy and layout choices in a diff, checked against this file.

## Open differences

Places where the code and a rule in this file disagree and the operator has not yet decided. The table is a record of known drift, not a complete inventory: a review judges only the code a change adds or alters, by the rule, and never reports untouched code. The reviewer reports a change that widens one; the design-sync skill lists new ones here.

| Topic | The rule | Code today |
| --- | --- | --- |
| Width tokens | `--ff-width-detail` (960), `--ff-width-editor` (760) | Literal `max-w-[1008px]` and `max-w-[808px]` (padding included); no tokens |
| Shared section label | One `SectionLabel` | Two copies, `src/ui/CategoryMarks.tsx` and `src/components/FilterMarks.tsx` |
| Card head | 14px/600, one shared component | Drawn by hand in each card; 16px in `CheckupContent.tsx`, 15px in `DiagnosticsCards.tsx` |
| List row and delete row | One shared component each | Copies in `PairedDevices.tsx`, `ScreenTimeCard.tsx`, `CheckupContent.tsx`, `ConnectionCards.tsx` and `SettingsCards.tsx`; delete rows in `ScreenTimeProfileForm.tsx` and four familyfi-mobile screens |
| Rule card title | 17px on the web, as a group card's | 16px in `RuleCard.tsx` |
| Button corners | 9 on every button | 8 on the group card's button and split button (`CardActions.tsx`) and on the small buttons of Rules, Categories, Settings, Sync, Update, Quarantine and pairing |
| Disabled filled button | 0.6 | 0.4 in `SettingsCards.tsx`, `QuarantineCard.tsx`, `PairingSheet.tsx` and `UpdateContent.tsx` |
| 15px titles | The ramp gives 15 to the sidebar wordmark alone | 15px/600 on the choice row (`ChoiceRows.tsx`) and on the rows of Setup, Checkup and the private address steps |
| Countdown's bar | One direction everywhere. The heads-up's Lock Screen bar "fills as the start comes" ([Copy](design/copy.md), The heads-up before a block); a timed block's empties ([Phone and watch](design/phone-and-watch.md)) | Both empty on the Lock Screen and in the Dynamic Island (`CountdownViews.swift`); so does the countdown the iPhone hands Apple Watch's Smart Stack. The watch apps' own bars and rings fill, on Apple Watch and Wear OS |
| The TV out of reach | An answer too old to trust never looks open ([State on every surface](design/states.md)) | The TV keeps its last answer with no age limit, "isn't blocked" in the open green included, over "Can't reach FamilyFi right now…" (`src/tv/TvApp.tsx` in familyfi-mobile-me) |

Deliberate differences, not open: token names are the repository's (the project's `--ff-radius-lg` and `--ff-radius-md` are `--ff-radius-button` and `--ff-radius-control` here, and its `--ff-disabled-opacity-button` is `--ff-disabled-opacity-filled`); fonts are self-hosted through `next/font` and Phosphor comes from the `@phosphor-icons/web` package, so a household gateway never reaches a third party at runtime. The project loads Inter and JetBrains Mono from Google Fonts for its previews and carries its own copy of Phosphor 2.1.2 for every preview and design canvas, which can't reach a CDN (2026-12-07, Nick); that changes nothing here.
