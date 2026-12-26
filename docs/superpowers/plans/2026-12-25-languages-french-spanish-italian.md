# Languages, Stage 6: French, Spanish and Italian Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every FamilyFi app reads in French, Spanish and Italian, and the four languages are ready to release together.

**Architecture:** Each language is a word list and files, added the same way German was, as a draft. No screen or feature code should change; where some must, the cause is fixed for every language.

**Tech Stack:** As stages 3 to 5.

**Spec:** `docs/superpowers/specs/2026-12-25-languages-design.md`. Needs stages 3 to 5 done.

**Not in this plan:** store text and the guide for adding a language (stage 7); regional files such as `fr-CA` or `es-MX`, which come from speakers.

## Global Constraints

- Branches, bases, approvals and test commands are those of stages 3 to 5. Never merge.
- Informal address: tu in French, tú in Spanish, tu in Italian, for parents and children alike.
- Spanish is neutral: words understood in Spain and Latin America, never vosotros or vos.
- French puts a narrow no-break space (U+202F) before `;`, `!` and `?`, and a no-break space (U+00A0) before `:` and inside « ».
- Each language is a draft until Task 5. `docs/voice.md` sets the tone; the word list sets the words.
- Nick approves each language's word list and main screens.
- The API and database do not change.

## Review Focus

1. A name whose first letter is a vowel, or whose gender is unknown ("de Emma" or "d'Emma", "bloqueado" or "bloqueada"): the sentence must be right for any name. (Task 1)
2. French counts 0 as one ("0 appareil"), and all three have a "many" form for millions: no plural form is missing. (Task 2)
3. Lists before a vowel ("e" and "ed" in Italian, "y" and "e" in Spanish) read acceptably for any name. (Task 2)
4. A family with three languages in one house: suggested rules saved in one are recognised in the others. (Task 2)
5. A phone set to `es-419`, `fr-CA` or `it-CH` gets its language, not English. (Task 3)

---

### Task 1: Word lists (familyfi)

**Files:** Create `docs/languages/{fr,es,it}.md`; Modify `src/i18n/languages.ts` (`fr` Français, `es` Español, `it` Italiano, each `draft`)

- [ ] **Step 1:** Write each list in the form of `de.md`, from the English and the screen, not from the German. Each says how a sentence avoids agreeing with a name: "Internet est bloqué pour {{name}}", never "{{name}} est bloqué".
- [ ] **Step 2:** Have a fresh agent check each list against Apple's, Google's and UniFi's own words for their screens.
- [ ] **Step 3:** Give Nick the three lists together, each entry with its English, and wait for his yes.
- [ ] **Step 4: Commit** "Add the French, Spanish and Italian word lists"

### Task 2: The text (familyfi)

**Files:** Create `src/i18n/{fr,es,it}/*.json` and their fingerprints; Modify `known-names.json` (written), vectors; Test `tests/unit/i18n-address.test.ts`

- [ ] **Step 1: Write failing tests:** formal address is not used (`vous`, `votre`, `vos`; `usted`, `ustedes`, `vosotros`, `vuestro`; `Lei`, `Suo`, `Voi`), with a list of allowed keys for a French plural meant for several people; French spacing before `;:!?`; each language's plural forms are those `Intl.PluralRules` names; `suggestedRuleId` finds every suggestion by all five names, and no name belongs to two suggestions.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Translate every area,** one language at a time and one commit per area, then `countries.mjs`, `i18n:accept` and `i18n:check`. A second agent reads each area.
- [ ] **Step 4:** Add vectors in each language: one per function that writes text, and every alert kind.
- [ ] **Step 5: Run** the tests and the check. Expected: PASS, with all three complete.
- [ ] **Step 6: Commit** "Add French, Spanish and Italian"

### Task 3: The web and the apps

- [ ] **Step 1:** Run stage 3's browser tests for each language. They take the language from a list, so this adds three entries. Expected: PASS; fix any page that does not fit.
- [ ] **Step 2:** Pin both apps, make draft builds, and run the native vectors. Add tests that `es-419`, `fr-CA` and `it-CH` choose `es`, `fr` and `it` in the app and in the native files.
- [ ] **Step 3:** Go through stage 4's Task 7 list in each language at normal text, and at the largest text on the watch, countdown, widget and TV.
- [ ] **Step 4:** Show Nick the main screens in all three. After his yes, open the familyfi pull request, then the two app pull requests.

### Task 4: Home Assistant

- [ ] **Step 1:** Add `fr`, `es` and `it` files for the integration and the app, with fingerprints. Run `pytest` and `ruff check`. Expected: PASS.
- [ ] **Step 2:** Look at each language once in a Home Assistant container, as in stage 5's Task 3, Step 5.
- [ ] **Step 3: Commit** to the open German pull request, or a new one if German is already released.

### Task 5: Ready to release

Only when Nick asks for the languages to be released.

- [ ] **Step 1:** Check that stages 2 to 6 are on `main` as well as the release branches, so no household loses its language moving to 3.0, and that the corrections guide is on `main`.
- [ ] **Step 2:** In familyfi set the chosen languages to `released`. Run the check: a released language must be complete.
- [ ] **Step 3:** In each app, move the pin, run `pnpm run i18n`, and commit the native files and declared languages that now appear.
- [ ] **Step 4:** On built, not development, versions run design checks 1 to 10 in all released languages, once.
- [ ] **Step 5:** Open the pull requests with the reviewers' reports. The release itself follows the release playbook: `:next` and TestFlight first, then Nick promotes it.

## Done when

Design checks 1 to 8 and 12 pass for all four languages, and 9 and 10 still hold.
