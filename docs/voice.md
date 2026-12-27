# Voice and tone

How FamilyFi reads, in every place a household reads it: the web app and the apps, alerts, the
[user guide](https://github.com/nickberardi/familyfi/wiki), the README, release notes,
getfamilyfi.com, store listings and replies on GitHub. The [design system's Copy rules](design.md#copy)
and [their record](design/copy.md) hold the exact wording of screens. This page is the voice behind them, and the house style for the
wiki. When the two differ, [design.md](design.md) decides what a screen says.

## Who reads it

A parent, or whoever looks after the home network. They are comfortable with apps and may never have
opened UniFi's firewall settings. They read in a hurry, often on a phone, often in the middle of
something else: a child asking for more time, a TV that stopped working, a phone that can't reach
home. Write so they can act on the first sentence they read.

## The voice

The product writes like a careful sysadmin explaining something to their spouse
([design.md](design.md#copy)):

- **Plain words.** The word a parent would use, not the network term. Keep a technical name only where
  the reader has to type it or find it on another screen (`http://app:7002`, **Service URL**).
- **"You", present tense, active voice.** "You can pause Bedtime for tonight", not "Bedtime can be
  paused". "FamilyFi blocks their devices", not "their devices will be blocked".
- **Short sentences, one idea each.** If a sentence needs a semicolon or a dash, it is usually two
  sentences.
- **What happens first, then why**, and the why only when the reader needs it to decide something.
- **Sure of itself.** State what FamilyFi does. Hedge only when something really is uncertain, and
  then say what is unknown ("FamilyFi can't see inside your Cloudflare account").
- **Calm.** No exclamation marks or emoji. No hype or jokes.
- **Sentence case** for headings, buttons and labels, except where [design.md](design.md#copy) says otherwise.
- **"You" and "FamilyFi".** Say what FamilyFi does, not what "we" do. Outside the screens, "we" is
  only the project asking for help ("tell us so we can add it").

## Words

| Say | Not | Why |
| --- | --- | --- |
| your child, your kids, a name; family member, your family | person, user | About children (FamilyFi Me, asks for more time, bedtime, homework, sharing the TV), say your child, your kids, children or their name. Where it could be an adult (a group, an account, the household as a whole), say family member, your family or someone in your family. On its own, "person" reads sterile, and a bare "someone" reads cold. Marketing and help pages say FamilyFi Me is for your child. The pairing screens and the App Store listing stay neutral (family member), because an adult can have it too. A label or message you quote from a screen stays exactly as it reads, the roles **Child**, **Teen** and **Adult** and Apple's "a child in your Family Sharing group" included. Changing what a screen says goes through [design.md](design.md#copy). |
| Claude | claude.ai | Claude is the product. The address is not its name. |
| source-available | open source | FamilyFi is under the Business Source License ([licensing](licensing.md)). |
| select | click, hit, press | The web and the apps use the same guide. Say **tap** only for something only a phone does. |
| rule | schedule, policy | "Schedule" is only the time view. "Policy" is UniFi's word, used only for what FamilyFi puts on the gateway, as Checkup's leftover policies are. "UniFi policy" appears only on Sync and Diagnostics ([design.md](design.md#copy)). |
| gateway | router, firewall, console | Unless the reader is in UniFi's own settings. |
| block, unblock, pause, resume, allow | disable, turn off internet, kill | The verbs on the buttons. |
| devices | phones | For anything paired, as a group. Say phone only when only a phone does it, and agent where a screen does. |
| AI assistant | AI, bot, LLM | An assistant runs on its maker's servers (Claude, ChatGPT). |
| AI agent | | An agent runs on your own computer (Claude Code, Codex). |
| Unassigned | quarantined | For a device waiting to be put in a group. **Quarantine** stays the name of the built-in rule, and a state quoted from a screen stays as it reads. |
| sign in | log in, login (as a verb) | "Login" is the noun for an account. |

Name every button, field, page and message **exactly as it appears**, in bold, and check it in the
code before you write it ([below](#facts)). The wiki writes menu paths with arrows: **Settings → Gateway**.

## What to cut

These are the habits that make writing read as machine-made: AI speak. Cut them on sight, everywhere
a household reads, marketing pages included.

| Habit | Instead of | Write |
| --- | --- | --- |
| A label before the point | "The catch: the address changes every time FamilyFi restarts." | "The address changes every time FamilyFi restarts." |
| "Not X" when nobody thinks X | "Checkup reads your settings, not your traffic." | "Checkup reads your settings." Keep a "not" only where readers really do get it wrong ("Point it at 7002, not 7001"). |
| Telling the reader it's fine | "That's intentional." "That's expected." "By design." | Say what they should see, and stop. |
| Software with feelings | "FamilyFi doesn't take Cloudflare's word for it alone." | "FamilyFi checks each request itself." |
| Slogans for headings | "Least access kept." "One version, checked." "The one rule:" | A plain heading, or none. |
| Clipped two-beat lines | "Bedtime is a rule. The gateway keeps it." "They ask. You answer." | One natural sentence: "Set bedtime once, and your gateway keeps it every night." |
| Bold slogan lead-ins | "**It stays at home.** Home Assistant talks…" | Start with the fact, without the bold line. A bold feature name in a list ("**Alerts.**") is fine; a bold claim is not. |
| Jokes and cute lines | "It just doesn't speak household." "instead of arguing about it" | Say the plain thing, or cut it. |
| Threes for rhythm | "No account, no domain, no router change." | Name the thing that matters, or list them plainly. |
| Repeating the reassurance | The same "your website stays at home" in every section | Say it once, in **How it's protected**. |
| Throat-clearing | "This page explains how…", "In short", "Good to know:" | Start with the fact. |
| Filler words | simply, just, easily, seamlessly, powerful, robust, ensure, leverage, peace of mind, simple, in plain words | Drop the word. |
| Dashes for drama | "Nothing is opened — ever." | Full stops. Use a dash only inside a quoted message. |

A test for any line: would you say it out loud to a friend? If it sounds like a tagline, rewrite it as
the sentence you would say.

## Marketing pages

getfamilyfi.com, the top of each README (down to the setup steps) and the store listings are there to
win a parent over. They may be warmer than the user guide:

- Talk to the parent, and lead with what they get.
- Open with a real moment: "Dinner's ready and Sam is still on their tablet."
- Name who you mean, as the [Words](#words) table says. A bare "someone" or "person" reads cold.
- Write a headline as one natural sentence a person would say: "Set bedtime once, and your gateway
  keeps it every night."
- Store listings may keep their headings in capitals, since the stores can't style text. The words
  are still plain: "RULES", not "SCHEDULES THAT RUN ON THEIR OWN".

Everything else on this page still applies: every claim true and current, labels exact, the word
table, no "we", no exclamation marks, emoji or hype words such as "best" or "revolutionary", and none
of the AI speak above. Once a marketing page gets to steps, troubleshooting or privacy, it reads like
the user guide.

## The wiki

The wiki is the user guide. Every page keeps to the voice above, and to this shape:

1. **The first sentence says what the page is for**, in the reader's terms. On a page that is one of
   several choices (remote access), follow it with **Pick this if** and **Not for you if**.
2. **What you need**, as a short list, with how long it takes.
3. **Steps**, numbered, one action each, starting from where the reader already is. Bold the exact
   label they look for. Put what they type in `code`.
4. **Check it works**: what they should see when it worked.
5. **Troubleshooting**: each entry starts with the symptom in bold, in the reader's words or as the
   exact message in quotes, then the cause in one sentence and the fix.
6. **Switching away or turning it off**, where something is left behind.
7. **How it's protected**, where it matters: plain bullets, one fact each, with no bold lead-in on each bullet.

Show a flow with a [Mermaid](https://mermaid.js.org) diagram, which GitHub draws, never with ASCII
art. Keep a diagram to the few boxes the reader needs, labelled in the reader's words.

Wiki screenshots come from the [live demo](https://demo.getfamilyfi.com) or a local `FAMILYFI_MODE=demo`
build, never a real household.

Another company's screens (Cloudflare, Tailscale, UniFi, an assistant's settings) change without
notice. Name their labels as they are today, and say where to look if they move.

## Facts

Never guess. Every label, message, number and limit in user-facing writing comes from the code or the
API contract, and changes when they do:

- Screen copy lives in `src/i18n/en/`, with every other language beside it. The functions in `src/lib`
  and the components in `src/ui` and `src/components` choose which text shows.
- Numbers (a code's lifetime, how often FamilyFi syncs, a limit) come from the constant that sets
  them, not from another page.
- Rewording a page never changes what it says is true. If a fact looks wrong, check it in the code and
  fix it. If you can't check it, leave it and say so in the change.

## Elsewhere

- **Release notes** open with what changed for a household, in a sentence or a short list.
- **Issues, pull requests and comments** in public repositories say what a change does and why. They
  never mention costs, prices or other private details.
