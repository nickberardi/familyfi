# Languages, Stage 7: Store Text and Adding a Language Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The store listings are ready in all five languages, and anyone can add a sixth by following one page.

**Architecture:** Each store file gains one sibling per language, held to the same limits by the same tests. The guide is proved by adding a made-up language with nothing else to go on, then removing it.

**Tech Stack:** Markdown, Vitest, the tools of stages 1 to 6.

**Spec:** `docs/superpowers/specs/2026-12-25-languages-design.md`. Needs stage 6 done.

**Not in this plan:** store screenshots and videos, getfamilyfi.com, the wiki, and uploading anything.

## Global Constraints

- Nothing is entered, uploaded or submitted to a store. That needs Nick to name the store and the action.
- Store text claims only what the app does in that release, follows `docs/voice.md`'s marketing section, and names no price or other product.
- The phrases Apple reserves for its Kids Category are kept out in every language ("für Kinder", "pour enfants", "para niños", "per bambini"), as in English.
- One neutral Spanish text serves Spain's and Latin America's listings.
- familyfi-mobile into `release/2.4`, familyfi-mobile-me into `release/1.4`, the guide into familyfi. Never merge.

## Review Focus

1. A field fits when counted one way and not in the store's count: accents, line ends and emoji. (Task 1)
2. English store text is edited for the next release and the other languages still describe the last one. (Task 1)
3. A quoted Siri phrase or button in the listing differs from what the app says in that language. (Task 2)

---

### Task 1: Tests for every language

**Files:** Modify `tests/unit/store-listing.test.ts` in familyfi-mobile and in familyfi-mobile-me; Create `store/fingerprints.json` in each

**Interfaces:** A translated file is `store/<store>.<language>.md` (`app-store.de.md`, `play.fr.md`, `amazon.it.md`), holding only the fields to enter, under the same headings with the same limits.

- [ ] **Step 1: Write the failing tests.** For every released language besides English and every store file: the same field labels as English; each field within its limit, counted by character after normalising to NFC; each keyword list a comma list with no spaces, no repeats and no word from the name or subtitle, letters with accents allowed; no reserved phrase; and a fingerprint of the English field it was made from, so an English edit fails until the translation is looked at.
- [ ] **Step 2: Run them.** Expected: FAIL, naming each missing file.

### Task 2: The store text

**Files:** Create in familyfi-mobile `store/{app-store,play}.{de,fr,es,it}.md`, in familyfi-mobile-me `store/{app-store,amazon}.{de,fr,es,it}.md` (it has no Google Play text today); Modify `store/README.md`, `store/submission.md`

- [ ] **Step 1:** Write each listing from the English and the word list. Keywords are the words a parent there would search, not translations. The app's name stays "FamilyFi"; the words after it are translated.
- [ ] **Step 2:** Check each button, screen and Siri phrase quoted against that language's files. A second agent reads each listing.
- [ ] **Step 3:** Add to `submission.md` which store language each file goes to: Spanish to both Spain and Mexico in App Store Connect and to `es-ES` and `es-419` in Google Play; French to `fr-FR` and, unless a `fr-CA` file exists, `fr-CA`.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5:** Give Nick each name, subtitle and first lines with a plain English translation, and wait for his yes. **Commit** "Add store text in four languages" and open the two pull requests.

### Task 3: The guide for adding a language

**Files:** Create `docs/languages/adding.md` in familyfi; Modify `docs/languages/README.md`, familyfi-home-assistant's `docs/architecture.md`

- [ ] **Step 1:** Write the steps in the design's order, each with its command and what the check says when it is missed: word list; `languages.ts` as a draft; files by area; `countries.mjs`; `i18n:accept` and `i18n:check`; vectors; each app's plural rules import, pin, `pnpm run i18n` and draft build; Home Assistant's two files; the main screens; store text; marking it released.
- [ ] **Step 2: Try it** (design check 13). Give a fresh agent the guide alone and ask for a made-up language, `eo` with every sentence wrapped in ⟦ ⟧, in throwaway branches of all four repositories. It passes when the language appears on the web, both apps, a watch, a widget, an alert and Home Assistant, and `git diff --stat` shows only language files, lists of languages, plural imports, declared languages, vectors and generated files.
- [ ] **Step 3:** Where it needed anything the guide did not say, fix the guide; where it needed a screen or feature changed, fix the code. Try the changed step again.
- [ ] **Step 4:** Delete the throwaway branches this step made, after `git status` shows nothing else in them.
- [ ] **Step 5:** Run the documentation checks, commit "Explain how to add a language", run the reviewer and open the pull request.

## Done when

Design checks 12 and 13 pass, every store file passes its tests, and `docs/languages/adding.md` is on `main` as well as `release/2.4`.
