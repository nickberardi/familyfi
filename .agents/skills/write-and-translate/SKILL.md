---
name: write-and-translate
description: Writes and translates the text families read in FamilyFi. Use when adding or changing words on a screen, in an alert, the wiki, a README, the website, a store listing or release notes, in English or any other language, when correcting a translation, or when adding a language. Not for code comments, developer docs or pull request text.
---

# Write and translate FamilyFi's text

FamilyFi has one voice, in every language. A sentence in the apps or a store listing isn't finished until each language FamilyFi has says it the way a parent there would.

Paths start at familyfi's root, which is `vendor/familyfi/` in the FamilyFi app and FamilyFi Me.

| Task | Read |
| --- | --- |
| Any text | `docs/voice.md`: who reads it, the words to use and what to cut |
| A screen, alert, watch or widget | Copy in `docs/design.md`; Text and languages in `docs/development.md` for keys, placeholders and plurals |
| Text in another language | `docs/languages/<language>.md`: how it addresses people, its word for each thing, and why |
| Correcting a translation for someone who speaks the language | `docs/languages/README.md`, start to finish |
| Adding a language | `docs/languages/adding.md`, start to finish |
| Release notes and What's New | `.agents/skills/release-playbook/notes.md` |
| A store listing | Other languages in `store/README.md`, in the app's own repository |

## Change a sentence

1. New or changed English that a family sees needs the operator's yes to a mock first.
2. Change `src/i18n/en/`, then every other language, in the same change. Text shared by the apps, the watches and Siri lives there too, never in an app.
3. Translate the meaning, not the sentence. Use the words that language's list has already chosen. If you choose a new one, add it to the list with the reason.
4. In familyfi, run `pnpm run i18n`, then `pnpm run i18n:accept <language> <key>` for the entries you added or updated, then `pnpm run i18n:check` until it names nothing. Update the shared examples the text appears in (`docs/testing.md`).

A speaker's correction wins over a word list. Where you had to guess at tone or a regional word, say so in the pull request, so a speaker can check it.
