# Languages, Stage 5: German in Home Assistant Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Home Assistant set to German shows FamilyFi's integration and app in German, the group status line included.

**Architecture:** Home Assistant's own translation files carry the integration's and app's text. The integration sends Home Assistant's language and country with each request, so the server writes the rest.

**Tech Stack:** Python, Home Assistant's integration and app translation formats, pytest.

**Spec:** `docs/superpowers/specs/2026-12-25-languages-design.md`. Needs stage 3 merged; independent of stage 4.

**Not in this plan:** the blueprints, whose format has no translations; README and docs.

## Global Constraints

- familyfi-home-assistant has only `main`. This repository has no draft status, so its pull request stays open, not merged, until Nick releases German. Everything but `de.json` and `de.yaml` could merge earlier; he may ask for that split.
- An older FamilyFi server ignores the header and answers in English; the integration must work with it.
- German follows familyfi's `docs/languages/de.md`, and Home Assistant's own German words for its parts (Gerät, Entität, Integration).
- Entity ids and unique ids never change: an automation must keep working after the language changes.
- Python files follow this repository's `ruff.toml` and `AGENTS.md`.

## Review Focus

1. A household's automations use an entity id made from an English name; adding German must not rename it. (Task 2)
2. Home Assistant's language changes while it runs: the next read is in the new language, not a kept English answer. (Task 1)
3. Home Assistant has no country set, or a language such as `de-CH`, `zh-Hans` or `en-GB`: the header is valid. (Task 1)
4. An automation tests the status line's text: the line changes language with Home Assistant. Name this in the release notes. (Task 2)

---

### Task 1: Ask the server in Home Assistant's language

**Files:** Modify `custom_components/familyfi/api.py`, `__init__.py`, `config_flow.py`; Test `tests/test_init.py`, `tests/test_config_flow.py`

**Interfaces:** Produces `request_language(language: str, country: str | None) -> str` in `api.py`; the client takes `language: Callable[[], str]`, read for each request.

- [ ] **Step 1: Write the failing tests**

```python
assert request_language("de", "AT") == "de-AT"
assert request_language("de-CH", "DE") == "de-CH"  # a region in the language wins
assert request_language("en", None) == "en"
assert request_language("zh-Hans", "CN") == "zh-Hans-CN"
```

Also: every request, pairing included, carries the header; after the language changes, the next read of a path sends no `If-None-Match` from the old language and its entity shows the new text.

- [ ] **Step 2: Run them:** `pytest tests/test_init.py tests/test_config_flow.py`. Expected: FAIL.
- [ ] **Step 3: Implement** in `_exchange`, where every header is built, from `hass.config.language` and `hass.config.country`. Kept answers are stored with their language.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** "Ask FamilyFi in Home Assistant's language"

### Task 2: Text still in the code

**Files:** Modify `custom_components/familyfi/{coordinator,entity,config_flow,actions}.py`, `translations/en.json`; Test `tests/test_init.py`

- [ ] **Step 1: Write failing tests:** with a German translation loaded, no English is left in a device's model, "Unnamed device" or a refused action's message; an entity set up in English keeps its entity id after the language changes to German.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** A device's model ("Person", "Things", "FamilyFi server") and "Unnamed device" are not covered by Home Assistant's translation files, so they are read with `async_get_translations` from the integration's own `common` section when the device is registered. Text from the server passes through as it is. "Home Assistant", the paired device's name, is a product name and stays.
- [ ] **Step 4: Run them.** Expected: PASS, and English is what it is today.
- [ ] **Step 5: Commit** "Read the last fixed words from translations"

### Task 3: German, and a check that keeps it whole

**Files:** Create `custom_components/familyfi/translations/de.json`, `familyfi/translations/de.yaml`, `tests/test_translations.py`; Modify `.github/workflows/ci.yml` if it lists test files

- [ ] **Step 1: Write the failing test.** Every file beside `en.json` and `en.yaml` has exactly English's keys, the same `{placeholders}` in each entry, no blank entry, and a fingerprint in `tests/translation_fingerprints.json` of the English it was made from. A changed English entry fails with its key and language. `python tests/test_translations.py --accept de [keys]` records them.
- [ ] **Step 2: Run it with an empty `de.json`.** Expected: FAIL, naming each missing key.
- [ ] **Step 3: Translate** both files, with a second agent's read against `de.md`.
- [ ] **Step 4: Run** all tests and `ruff check`. Expected: PASS.
- [ ] **Step 5: See it.** Start a Home Assistant container set to German, connected to the development server's sample family. Check the setup steps, entities, a service form, a refused action, a repair issue, the app's options and a group's status line. Remove the container after.
- [ ] **Step 6: Commit** "Add German", run the reviewer, and open the pull request marked "Merge when German is released".

## Done when

Design check 7 passes, the integration works with the released FamilyFi server in English and German, and checks 9 and 10 hold.

## Then: German can be released

Releasing German on its own, or waiting for stage 6, is Nick's choice. If on its own: set `de` to `released` in familyfi's `languages.ts`, run `pnpm run i18n` in the two apps with their pins moved, port stages 2 to 5 to `main` first, and merge this pull request with that update.
