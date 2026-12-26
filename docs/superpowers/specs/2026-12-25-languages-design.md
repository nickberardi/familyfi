# FamilyFi in French, Spanish, Italian and German: design

Date: 2026-12-25. Owner: Nick (operator). Covers familyfi, familyfi-mobile, familyfi-mobile-me and
familyfi-home-assistant. Prompted in part by familyfi issue 681, where a user asks for German and a
24-hour clock and offers to maintain the German text.

## Intent

A household where a parent or child isn't comfortable in English can use FamilyFi in French, Spanish,
Italian or German on every device it runs on. Each person's device follows its own language, so two
people in one house can use two languages. Adding a fifth language later is routine work: files to add
and checks that say what is missing, with no change to screens or features.

The reason is Claude's reading of the request and issue 681; Nick was shown it and did not correct it.

## Goals

1. The web app, FamilyFi, FamilyFi Me, both watch apps (Apple Watch, Wear OS), widgets, Live
   Activities, Siri and Shortcuts, Quick Settings, alerts, the TV app and the Home Assistant app and
   integration read in all five languages.
2. App Store, Google Play and Amazon text (description, keywords, release notes) is in all five.
3. Every release is complete in every language. A change that adds or edits English without the other
   languages fails a check.
4. Times read as the device or language expects, 24-hour included.
5. Adding a language follows one written guide.
6. A person who speaks a language can correct it, for their region too, with their own AI agent and
   without knowing the code. Nick doesn't speak these languages and relies on FamilyFi's users for this.

## Non-goals

- getfamilyfi.com, the wiki, READMEs, store screenshots and store videos. They stay in English.
- FamilyFi's own release notes shown in Update, which come from GitHub, and the Home Assistant
  blueprints, whose format has no translations.
- Translating what a family typed: group, rule, window, device and people's names.
- A language setting inside FamilyFi, on the phone or the web.
- Right-to-left languages. Nothing here should block one, but none is tested.
- Changing which day a week starts on.
- Server logs, diagnostics exports, the OpenAPI text and what AI agents read over MCP. They stay in English.

## Anti-goals

- A screen that mixes languages in a release.
- The same sentence translated separately in two places, so the phone and its watch disagree.
- Logic that depends on what a label says in English.
- A household having to update everything at once: any mix of app and server versions keeps working.

## Decisions

Nick's (2026-12-25):

- **Claude translates; speakers correct.** New text is translated in the same pull request as its
  English. Corrections from native speakers are welcome at any time and hold up no release.
- **Scope:** the apps and the store text. Not screenshots, videos or the website.
- **Informal address everywhere:** du, tu (French), tú, tu (Italian), for parents and children alike.
- **One shared set of translations** in familyfi (approach 1 below).
- **Built on the 2.4 release and shipped as an update to it.** Work goes into `release/2.4` in familyfi
  and familyfi-mobile, and `release/1.4` in familyfi-mobile-me.
- **A small card in Settings' Household tab** tells people how to correct a language with their own
  agent, against the familyfi repository.

Claude's, shown to Nick in the conversation without objection:

- Each app follows its device's language, and the web app follows the browser's. iOS and Android
  already offer a language per app in system settings, so the apps declare their languages and add no
  setting. Home Assistant uses its own configured language. Any other language gets English.
- Phones follow their 12- or 24-hour setting; the web app follows the browser's language and region.
- German goes through every app first, because a speaker has offered to check it. The other three
  follow before the public release.

## Approaches

1. **One shared set (picked).** familyfi holds one file per language for all shared text. The web app
   and both phone apps read them directly, and a script writes Apple's and Android's own formats for
   native code. Each sentence is translated once and a new language is mostly new files. The cost is
   maintaining the script; the apps get new shared text when they next re-pin, as they do now.
2. **Separate translations in each app.** Each platform's usual tools from start to finish and no
   script, but shared sentences are translated up to four times and can drift, and each new language
   repeats the work in every app.
3. **The server sends translated text for everything.** Ruled out: phones write their own alerts, the
   push relay carries only codes, and watches and widgets draw text with no server in reach.

## How it works

### The files

- familyfi `src/i18n/<language>/<area>.json`, English included. English is the source. Keys are named
  for where the text is used (`group.status.pausedUntil`), never the English sentence itself.
- Text that only one phone app shows lives there too, in areas of its own. familyfi-mobile and
  familyfi-mobile-me are private repositories, so text kept in them could never be corrected by a user.
  The cost is that new app-only text needs a familyfi change and a re-pin. Home Assistant keeps `translations/<language>.json` and `.yaml`, its own standard, in its own
  public repository.
- A region has its own file only for text that differs (`de-AT`, `fr-CA`, `es-MX`). Anything missing
  comes from the language, then English. The checks require completeness of languages, not regions.
- Whole sentences only. No joining translated fragments: word order and gender differ, so code such
  as `cardNoteLine` that builds a line from pieces gets one entry per form it can take. Independent
  facts joined by "·" may stay separate entries.
- Placeholders are named (`{{time}}`), and counts use plural forms.
- FamilyFi, FamilyFi Me, UniFi, Home Assistant and other product names are never translated.

### Shared code

- The library is i18next, which runs in Next.js, React Native and plain Node. Keys are typed from the
  English files, so a wrong key fails the type check.
- Modules in `src/lib` read text when a function is called, never when the module loads. Today's
  constant tables of words (device kinds, `HEADS_UP_WORDS`, the navigation) become functions or hold keys.
- Shared functions are given their language as an argument, a `Words` object, the way they are given
  `now` and the time zone today. There is no "current language" to read: the server draws pages for
  several people at once, and Next.js offers no safe way to set one around a page's rendering, so one
  person's language could reach another's page. Screens get their `Words` from a React context.
- While stage 2 moves the English, the argument defaults to English. The default is removed at the end
  of stage 2, so the type check finds any caller that forgot it.
- The web page is drawn on the server in the browser's language. The server sends that language's text
  with the page, so the browser draws the same words and loads no other language.
- Logic that reads English labels is changed first to read a code. Known today: `NOT_A_COMPUTER` in
  `device-list.ts`, the device-kind test in `checkup.ts`, `action.label !== "Unblock"` in
  `group-ask.ts`, the "Household" tests in `nav.ts` and `SetupHousehold.tsx`, `PHONE_KINDS` in
  `paired-app.ts`, the default agent name in `ConnectAgentSheet.tsx`, and `setup.ts` finding the rules
  it suggested by their names (about line 343). Find the rest before translating.
- FamilyFi Me imports a short, explicit list of familyfi modules. It should bundle only the areas it uses.

### Names FamilyFi creates

- **Built-in rules** (Quarantine, Lock DNS, Block countries) are shown in each device's language, from
  the rule's `builtIn` value, never its stored name. Home Assistant already names them this way.
- **Suggested rules** (setup's Children's bedtime and Homework, the one-tap presets) are saved in the
  language of the parent who adds them. From then on the name is the family's own: everyone sees it as
  saved and it can be renamed. Setup recognises its suggestions whichever language saved them.
- **UniFi policy names** stay in English, since background sync writes them for the whole house.

### Dates, times and numbers

- `formatClock`, `formatHhmm`, `daysLabel` and `zonedFormat` take their language and 12- or 24-hour
  choice from the same argument. Household time zones work as they do now.
- English output stays byte for byte what it is today on a 12-hour device.
- Sorting and searching names use the current language. Country names come from a file per language,
  generated from Unicode's CLDR data, because not every platform can supply them.

### Native code

- A script in familyfi (`scripts/i18n`), run by each app as `render.mjs` for brand art is today,
  writes `.xcstrings` for each Apple target and `values-<language>/strings.xml` for each Android
  module. The output is committed, and CI fails when it is out of date.
- The Swift and Kotlin code that writes its own words (FamilyFi's watch apps, alerts, intents,
  countdowns, the Screen Time shield's own lines) reads those resources instead of its literals. Each
  Apple extension needs the file in its own bundle.
- FamilyFi Me's watch apps, its widget and part of its shield show sentences its phone app wrote and
  saved, so those follow the phone's language and clock. The app writes them again when it next runs
  after either setting changes. Only the watch apps' own fixed words come from their resources.
- The alert fallback line (`A0`) and permission prompts are translated through Expo's config.
- Siri phrases are written per language, not translated word for word, since they are what people say.
- `display-vectors.json`, `alert-vectors.json` and `ask-card-vectors.json` gain cases in every
  language, so the TypeScript, Swift and Kotlin versions are held to the same words.

### Text the server writes

Error messages, an error link's label, a Checkup message's `text`, a group's `status.line`, filter
category names, sync issues, a change's error, and the results of route, gateway, Checkup and update
checks come from the server. They follow the request's standard `Accept-Language` header, and
the response names its language in `Content-Language` and adds `Accept-Language` to `Vary`. Without the
header, or for an unsupported language, the server answers in English as today.

- This replaces what Nick was told in the conversation, that the server would send a message name for
  the app to look up. The header adds no field to any response, covers Home Assistant (which shows
  `status.line` as sent), and lets a server newer than the app still explain an error in the right
  language. Codes and Checkup's keys stay as they are.
- `ApiError` holds a key and its values, and the text is written when the response is made. Logs get English.
- Some errors are saved and shown later: `SyncRun.error`, `ChangeResult.error`,
  `Household.connectionError`, `checkupError` and `updateError`, and a route's `checkMessage`. Each is
  saved in its existing text column as a key and its values, and written out in the reader's language
  when read. Text saved before this work is shown as it is. No column is added, but what these columns
  hold changes, so the change goes through `db-reviewer` and Nick's yes like any database change.
- Times in this text follow the language and region sent: `en-US` gives 8:00 PM, `de` and `en-DE` 20:00.
- An iPhone's networking sends `Accept-Language` by itself, so an app older than this work may show a
  German error on an otherwise English screen. That is accepted. No client may match on message text.
- `openapi/familyfi.v1.yaml` and `docs/api.md` describe some of this text as English; they change too.
- The API change goes through `api-reviewer` and needs Nick's yes before it is coded, and again,
  with its exact impact, before its pull request.

### Home Assistant

The integration gains translation files for each language and sends Home Assistant's configured
language and country as `Accept-Language`. Home Assistant's 12- or 24-hour choice belongs to each of its
users, so the group status line can't follow it. The app's option text gains files the same way.

### Stores

`store/` text gains one file per language and store. The store-listing tests check each store's length
limits in every language. One neutral Spanish store text serves both Spain's and Latin America's listings.
Uploading store text is a submission step and still needs Nick to name it.

## Wording

- familyfi `docs/languages/<language>.md` holds each language's word list (block, pause, rule, group,
  ask, Unassigned and the rest of `docs/voice.md`'s table), its informal address and its habits. The
  same word is used in every app.
- Translations carry the meaning and tone of `docs/voice.md`, not its English phrasing. Where UniFi,
  iOS or Android has its own translated name for a screen, use that name.
- Mocks: Nick approves each language's word list and screenshots of the main screens, rather than
  every sentence.

## Corrections from speakers

**The card.** "Help improve translations" is a settings card at the end of Settings' Household tab on
the web. It isn't in the phone apps, since the prompt is for an agent on a computer, but it covers their text.

```
Help improve translations
FamilyFi's translations are written with AI. If something reads wrong in your
language or region, your own AI agent can send a correction.

1. Copy this prompt into an agent such as Claude Code or Codex.
2. Tell it what reads wrong and what it should say.
3. Check the correction, then let it send it. You need a GitHub account.

[ Help me correct FamilyFi's German (de-AT) text. Read …  ]  [Copy]

No agent? Report it on GitHub
```

- The prompt names the language and region the browser asked for and links to one guide,
  `docs/languages/README.md` on familyfi's `main`, so the steps can improve without a release. In
  English it says "a language I speak".
- The prompt holds nothing about the household, and the card needs no API and no FamilyFi access for the agent.
- "Report it on GitHub" opens a new issue form that asks for the language, region, screen, what it says
  and what it should say.
- The card appears for everyone once a language other than English is released, and in development before that.

**The guide** tells the agent to: find the text by what the person saw; ask whether the correction is
for the whole language or one region; change only that language's files; keep placeholders and the word
list, or propose a word list change; run the checks; include no household names, addresses or
screenshots; show the person the change and the contributor terms in `CONTRIBUTING.md`, and open a pull
request only after they agree. Home Assistant's own text goes to its repository.

**Accepting one.** Nick can't judge the wording, so each correction's pull request shows the old and
new text with a plain English translation of each and the reason. Claude's review, run when Nick asks,
checks that independently: same meaning as the English, informal address, word list, no
advertising, links or insults. CI checks placeholders. When two speakers disagree about one region, the
pull request stays open for others to comment and Nick decides. Nick merges, as always.

`AGENTS.md` asks for mocks and reviewer agents, which would stop a user's agent. A short exception for
language corrections is needed there, and is a separate change for Nick to approve.

## Checks

One script, run in CI in familyfi:

- every key is in every language, with the same placeholders and the plural forms that language needs;
- a translation is out of date when its English changed after it was made (a fingerprint of the
  English is kept beside each translation);
- no user-facing literal text in a file whose text has moved. Moved files are listed, the list only
  grows, and it holds every screen by the end of stage 2. Other work isn't held up before its file moves;
- generated native files match their source, checked in each app repository.

German and French run longer than English. Screens are checked in German at a phone's width and at
large text, plus the watch, widgets, Live Activity, buttons and TV, where space is tightest.

## Order of work

Each stage is its own plan and pull requests. Stages 1 and 2 change nothing a family sees.

1. **Foundation:** the files, the language module, the checks and the native script, proved on one
   small area on the web, an iPhone, an Android phone and a watch. This settles whether React Native's
   engine handles plurals (`Intl.PluralRules`) on both platforms or needs a polyfill; sources disagree.
2. **Move the English** into the files, one area per pull request, to limit conflicts with other work.
3. **German on the web and server,** with the API change, the corrections card, its guide and issue form.
4. **German in both apps,** watches, widgets, alerts, Siri and TV.
5. **German in Home Assistant.**
6. **French, Spanish and Italian** everywhere.
7. **Store text,** and the guide for adding a language, tested by following it for a throwaway language.

The one list of languages marks each as **draft** or **released**. A draft language is offered only in
development; every built release, a GitHub pre-release included, answers it in English, by the server
too. So a 2.4 update can ship while a language is unfinished. Native files hold no draft language, so a
phone can't pick one by itself. Once marked released, a language reaches households on `:next` and
TestFlight first, before Nick promotes that update to everyone.
The missing-text check covers released languages in full, and an unreleased one for the areas
already translated. German is marked released once stages 3 to 5 are done, or with the other three in
stage 6, as Nick chooses. Nick chooses the releases.

### Reaching main

`main` is already on 3.0, and its wording and native code differ from 2.4. After each stage merges into
2.4, the same work is ported to `main` in its own pull requests, with `main`'s own new text translated.
Otherwise a household moving from 2.4 to 3.0 would lose its language.

## Adding a language later

1. Add its word list and its files in familyfi and Home Assistant.
2. Add it to the one list of languages in familyfi, not yet released, and to each app's declared languages.
3. Run the script to write the native files, and fix what the checks report.
4. Check screenshots of the main screens, then add its store text and mark it released.

## Left to the builder

The split into areas, key names, how i18next is wired into React, where the fingerprints are kept,
the layout fix for each long label, and the order of areas in stage 2.

## Definition of done

Claude runs these against the development server's sample family, simulators and emulators. Each
stage's plan names the ones it must pass.

What a family sees:

1. Every web page, with the browser in each language, shows no English but names the family typed and
   the exceptions under Non-goals. The Block button and status line are translated.
2. A German and an English browser open on one household each stay in their language, after a refresh too.
3. Both apps, widgets, watches and TV are translated in every language, with nothing cut off, German at
   large text included.
4. Switching a phone between 12- and 24-hour time changes 8:00 PM to 20:00 everywhere in the app.
5. One alert for a child's request arrives in German on a German phone and English on an English one.
6. A failed sync reads in German to a German reader and English to an English one.
7. Home Assistant in German shows German entities, messages and group status lines.
8. Dutch shows English. Austrian German shows its own wording where there is some, German elsewhere.

What must not change:

9. English screens and text are the same before and after, but for the new card.
10. The released apps work with the new server and the new apps with the released server. An older
    iPhone app may show a translated error.
11. A public build made while German is unfinished shows English to a German browser and phone.

What keeps it working:

12. Adding English without translations, editing English, and removing a placeholder each fail the
    check, which names the text and language.
13. A made-up fifth language, added with only the guide, appears in every app with no screen or feature
    code changed.
14. A fresh agent given only the card's prompt and one wrong German word changes only that word, shows
    the translation and the terms, and stops for a yes before sending.

Not covered: whether wording sounds natural, which only speakers can judge; and Siri's understanding of
spoken phrases, Screen Time's block screen and alerts through Apple and Google, which need Nick's devices.
