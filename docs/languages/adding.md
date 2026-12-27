# Adding a language

Steps for a developer or an agent, from the word list to the release. They use Swedish, `sv`. Put your
language's tag in its place, always the plain one: a region such as `sv-FI` comes later, as a
[correction](README.md#3-ask-whether-it-is-for-the-language-or-one-region).

The text lives in familyfi. The two apps, familyfi-mobile and familyfi-mobile-me, take it from `vendor/familyfi`,
and familyfi-home-assistant has its own. Set up each one you change: familyfi as [CONTRIBUTING.md](../../CONTRIBUTING.md#run-from-source) says,
familyfi-mobile as its `CONTRIBUTING.md` says (the Wear OS tests need `JAVA_HOME`), familyfi-mobile-me with the commands in its `AGENTS.md`, and
familyfi-home-assistant with the ones under Checks in its `AGENTS.md`, which make `.venv`.

**A language is a draft until step 9.** The web, the server and the apps show a draft only in development. Every
built release answers in English. Home Assistant has no drafts: its next release shows what is merged.

## What goes wrong

Settle these in the word list, before you translate:

- **A family types a rule's name.** With a rule called "Games", "Games is blocked again" can say the opposite of the
  truth. Say "the rule" before the name.
- **A name's gender, number and first letter are unknown.** The sentence must be right for Emma, Oskar, The girls and TV.
- **A count needs every plural form of the language,** `_many` included: French has `days_one`, `days_many` and `days_other`.
- **One o'clock may take its own article,** as in Spanish: "a la 1 PM", "a las 2 PM". If yours does, write the entries for
  the other hours and add the language in three places: `src/i18n/words.ts`, `FFWords.swift` and `FFWords.kt`
  (`native/familyfi-words`). No check knows this, so add its case beside the Spanish one in `tests/unit/i18n-words.test.ts`,
  and raise the number of patterns the next test there expects.
- **Long words break small places:** buttons, menus, the rail, a watch. Choose a short word for each now. `me.tileAsk`, a watch button
  in FamilyFi Me, holds 12 letters, which only that app's tests check.

## 1. Write the word list

Create `docs/languages/sv.md` with the sections of [the French one](fr.md): how FamilyFi speaks to people, names, times,
tight places, then the word for each thing and why. Nothing checks that it is there. Every later step reads it.

## 2. List the language as a draft

Add it at the end of `LANGUAGES` in `src/i18n/languages.ts`, with its name in itself:

```ts
  { tag: "sv", name: "Svenska", status: "draft" },
```

The unit tests read this list, so they fail for `sv` until step 5 is done. A wrong name fails "names sv in itself".

## 3. Translate the text

Write `src/i18n/sv/<area>.json` for each file in `src/i18n/en/` except `countries.json`, with the same keys and
placeholders. Then write the countries, and read them:

```bash
node scripts/i18n/countries.mjs sv
```

Where people use a shorter name than Unicode's, add it to `SHORTER` in that script and run it again. Without the file, or
with one name for two countries, `i18n-address.test.ts` fails at "each has a name of its own in sv".

Import every file in `src/i18n/tables.ts` and add the language to `FILES`, as the others are. A file left out fails "has every
file in src/i18n, so none is translated but never shown".

## 4. Check it

```bash
pnpm run i18n
pnpm run i18n:accept sv
pnpm run i18n:check
```

The first adds the names of FamilyFi's own rules to `known-names.json`. The second records the English your text was made from.
The third names no problem when all is well. Otherwise it says:

| It says | Do this |
| --- | --- |
| `sv rules.listTitle: missing` | Translate it. An area a draft hasn't begun isn't named. |
| `sv lengths.hours: plural form "one" is missing` | Add `hours_one`. |
| `placeholder {{length}} is missing` or `is not in the English` | Spell it as the English does. |
| `no record of the English it was made from` | Run `i18n:accept`. |
| `bedtime lacks "Läggdags"` | Run `pnpm run i18n`. |
| `names bedtime and homework` | Give one of the two rules another name. |

If the language has a formal address FamilyFi avoids, or marks of its own, add them to `tests/unit/i18n-address.test.ts`.

## 5. Write the shared examples

The apps' TypeScript, Swift and Kotlin are tested against the same examples, in `tests/fixtures/*-vectors.json`:

```bash
node scripts/i18n/vectors.mjs sv
python3 scripts/test.py run --layer unit
```

Read the new examples with `git diff tests/fixtures`: they show your sentences with names and times in them. Correct the text, not the
examples, and run the script again. Without them the tests fail at "has a case in sv for every function that writes text".

Some tests use Dutch (`nl`) or Portuguese (`pt-BR`) as a language FamilyFi lacks. If you add one of those,
`git grep -nwE "nl|nl-NL|pt-BR" tests` finds where to name another.

## 6. Look at the web

Set `FAMILYFI_MODE=dev` and `DB_MODE=memory` in `.env`, run `make dev`, and open <http://localhost:3000> in a browser set to the
language. Restore `AGENTS.md` before you commit, since `next dev` adds to it. Look at Family, a person, Rules, a rule, Devices, Settings and Setup, at a phone's width too. The
browser writes the names of days and months, so a language it lacks shows them in another.

`tests/browser/language.spec.ts` visits every page in every language on the pull request. It fails on English left
behind (`shows no English of FamilyFi's own`) and on text that is `cut` or `broken` over two lines. Go by its run on GitHub: letters are
wider in Linux's fonts than on a Mac. Two things in it are written by hand:

- `faultsOf` lists the words for "device" that must stay on a line with their number. Add yours.
- The clock test expects 20:00 and `21:00–07:00` in every translation. Change it if your readers expect 8 PM, or your `time.range` differs.

Shorten the text before you change a screen, and add what you chose to the word list.

## 7. Add it to the apps

In each app, move `vendor/familyfi` to your familyfi commit. Then make these changes:

| Change | FamilyFi | FamilyFi Me | If you miss it |
| --- | --- | --- | --- |
| Import the plural rules, `locale-data/sv.js` | `src/i18n/app-words.ts` | `src/i18n/app-words.ts` | "are loaded for every language familyfi has" fails |
| Add the app's areas to its table | `src/i18n/app-table.ts` | `src/i18n/me-tables.ts` | "is familyfi's own table for those areas" fails |
| List each file as used or not | `tests/unit/shared-lib-boundary.test.ts` | | "classifies every familyfi src/i18n file" fails |
| Add the tag to the watch tests | `CompiledWords.swift` and `RenderedWords.kt`, in `tests/` | | `pnpm run test:watch` and the Wear OS tests fail on the `sv` examples |
| Where `time.am` or `time.pm` isn't "12:00 AM" and "9 PM" | `ClockTests.swift` and `ClockTests.kt`, in `tests/` | | The same tests fail at "12:00 AM" |

`app.config.ts` declares the languages from familyfi's list, so it needs no change. Write the native files and run the tests:

```bash
pnpm run schema   # FamilyFi only
pnpm run i18n
pnpm run i18n:check
pnpm test
```

In FamilyFi, also run `pnpm run test:watch` and `tests/wear/gradlew -p tests/wear test`.

The committed native files hold no draft, except the names of FamilyFi's own rules in FamilyFi's `targets/ask-alert/FFKnownNames.swift`, which you commit.
So make a development build that does:

```bash
FAMILYFI_DRAFT_LANGUAGES=1 npx expo prebuild --clean   # add --platform android or ios for one of them
pnpm run ios      # or: pnpm run android
pnpm run i18n     # afterwards: takes the draft out of the committed files again
```

For the Wear OS app, also run `./gradlew :wear:assembleDebug` in `android/`; a watch shows only "Set up on phone" until it is paired. The next build
holds the draft too, until you run `prebuild --clean` without the variable.

Set the phone to the language. Look at the main screens, a watch, a widget, an alert and, on an iPhone, Siri's shortcuts, at the
largest text size too. If you skip the last command, `i18n-native.test.ts` fails at "holds no draft language".

## 8. Add it to Home Assistant

In familyfi-home-assistant, translate `custom_components/familyfi/translations/en.json` to `sv.json`, and
`familyfi/translations/en.yaml` to `sv.yaml`. Use the word list, and Home Assistant's own words for its screens. Leave a text
that is only a placeholder, such as `{title}`, as it is.

Home Assistant shows English for a regional tag it lists that has no file, even beside its language. That is why
`es-419` stands beside `es`. If it lists one for your language, add both files for it too:

```bash
.venv/bin/python -c "from homeassistant.generated.languages import LANGUAGES; print(sorted(LANGUAGES))"
.venv/bin/python tests/test_translations.py --accept sv
.venv/bin/python -m pytest -c tests/pytest.ini tests
```

Add each tag to the list in `test_every_language_is_checked`, which fails until you do, and what Home Assistant should say to
`SAID` in `tests/test_languages.py`, which nothing asks for. Without `--accept`, the check says "English changed" for every entry.
Merge this when the language is released, since Home Assistant would show it before FamilyFi does.

## 9. Write the store text and release it

Write `store/<store>.sv.md` beside each English listing in both apps: `app-store.sv.md` and `play.sv.md` in FamilyFi,
`app-store.sv.md` and `amazon.sv.md` in FamilyFi Me. Keep the English headings, and quote buttons and Siri's
phrases as the app says them in the language. Then, in each app:

1. Add the language to `RULES` in `tests/unit/store-listing.test.ts`: its quotation marks, and its words for "children" and "for", since Apple
   keeps "for kids" for itself. Without it every listing fails at "add the language to RULES". Add its words for "price" and "free" to `PRICE`.
2. Run `pnpm run store:accept app-store.sv.md`, and the same for the other listing, to record the English they were made from.
3. Run `pnpm test`. It names a field that is too long, missing, or older than its English.
4. Say which store language each file goes in: in FamilyFi's `store/submission.md` and FamilyFi Me's `store/README.md`.

Entering the text in a store is the operator's step.

When every step above is done and the operator has chosen the release:

1. Set the language's `status` to `"released"` in `src/i18n/languages.ts`, and take "draft" out of its word list.
2. Run `pnpm run i18n` and commit the native files it adds. Without them "matches the committed files" fails.
   `pnpm run i18n:check` now names every entry still missing, in any area.
3. Add the tag to the released languages in `tests/unit/i18n-languages.test.ts`, which are listed by hand so that none is released
   by accident. The first language released also changes `i18n-render.test.ts` and `translation-help.test.ts`, which expect a release to be in English alone.
4. In each app, move `vendor/familyfi` again and run `pnpm run i18n`. Its native files now hold the language. Tests that expect a
   release to hold English alone, such as `i18n-native.test.ts`, fail until you change what they expect.
