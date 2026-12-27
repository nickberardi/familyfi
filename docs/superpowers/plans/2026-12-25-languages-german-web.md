# Languages, Stage 3: German on the Web and Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A German browser shows FamilyFi's web app and everything its server says in German, times follow the browser's region, and a speaker can send a correction with their own agent.

**Architecture:** The server writes each response's text in the language its request asks for. Errors hold a key and values instead of a sentence, and saved errors are stored that way and written out when read. German files are added area by area. A Settings card holds a prompt that points an agent at a guide in this repository.

**Tech Stack:** TypeScript, Next.js 16 route handlers, i18next, PostgreSQL through Prisma (no migration), OpenAPI, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-25-languages-design.md`. Needs stage 2 (`2026-12-25-languages-english.md`) merged.

**Not in this plan:** anything drawn by the apps or Home Assistant (stages 4 and 5). German stays a draft, so no built release offers it.

## Global Constraints

- familyfi only, into `release/2.4`, branches from `origin/release/2.4`. Never merge.
- The proposal below is what may change in the API and in saved text. Anything beyond it goes to Nick first.
- Without `Accept-Language`, or for a language not offered, every response is what it is today, byte for byte, but for the two headers.
- Codes, Checkup keys and response fields do not change. No client may match on message text.
- Logs, diagnostics exports, OpenAPI text and MCP answers stay English.
- UniFi's own words inside an error are passed through as a value, untranslated.
- German: du, the tone of `docs/voice.md`, the word list in `docs/languages/de.md`, UniFi's and the platforms' own German names for their screens.
- The page and its first browser draw use the same words and the same clock.
- An English page in a region that uses a 24-hour clock (`en-GB`) shows 20:00 from this stage on. This is the one thing English households may notice; name it in the pull request and release notes.
- `AGENTS.md` is not touched here (see "For the operator").
- Tests run through `scripts/test.py run <path>`.

## Review Focus

1. Text saved before the update, or a sentence that happens to start with `{`, is shown as it is, never as an error. (Task 3)
2. Two people with different languages ask for the same path with the same `If-None-Match`: neither is told "not modified" for the other's language. (Task 2)
3. The request's `Accept-Language` is missing, `*`, very long or nonsense: English, never a 500. (Task 2)
4. A German reader opens Sync after a refused API key: the card names that cause and its own fix, not the general one. (Task 3)
5. A long German label on a phone-width page is cut off or pushes a button off the screen. (Task 8)

## The approved proposal

`api-reviewer` and `db-reviewer` cleared this version, and Nick approved the `failure` field on 2026-12-26. Before the pull request, the exact list of changed operations and columns goes to Nick for a second yes.

### API

**Scope.** Every operation that answers with FamilyFi's JSON, its `Error` included, may be sent the standard `Accept-Language`. Its response adds `Content-Language`, and `Accept-Language` in `Vary`. Not `/mcp`, which stays English, and not `/oauth/*`: the token and register answers are OAuth's own format, and the authorize page stays English in this stage.

**Fields whose text follows it:**

- Errors: `error.message`, `error.link.label`.
- Groups: `status.line`. A `Message`'s `text`.
- Sync and changes: `issues[].message` and `lastRun.error` on `SyncStatus`; a `Change`'s `error`; `ConnectionStatus.unifi.error` and `lastChange.error`; `UnifiSettings.connectionError`.
- Health: `gateway.devicesError`.
- Connections: `RouteReachability.message`; `RemoteAccess.error`.
- Checkup: `CheckupState.error`; `details.policies[].copyOf` when it names something in FamilyFi's own words: "a group", or a built-in rule. `details.drift.rule.name` stays as sent: clients, and the server in the finding's own `message.text`, name a built-in rule from its id.
- Updates: `UpdateRun.error`.
- Categories: `label` on `UpstreamCategory` and `UpstreamCheckRow` for `source: seed` only; `costNote`; `reason` on the household and group resolvers and on each of their `networks[]`; `networks[].error` and `networks[].servers[].error` on a check.

**Text that stays as it is:** `Health.error`, `UpdateCheck.error` and a category check's top-level `error` (no client draws them), "Recovery admin", the saved device name "Shortcuts and controls", the two errors the remote-access gateway writes itself, `curated.candidates[].label` on `/dpi/categories` (no client reads it), UniFi's own catalog names and words, a household's own category names, and anything a family typed.

**Why can't existing parts serve?** Codes cover few of the sentences, and an app older than the server has no words for a new code. No path or verb is added.

**Compatible:** additive; no `x-min-*` floor changes; no `breaking_api` label. An older iPhone app already sends the header, so it may show a German error on an English screen once German is released. Accepted in the design.

**Who reads it:** the web now, the apps in stage 4, Home Assistant in stage 5.

#### One new field: why the last sync failed

`SyncStatus.lastRun` gains an optional `failure`: string, `x-extensible-enum: [untrusted_certificate, unreachable, cloud_unreachable, gateway_error, timed_out, key_rejected]`. It is left out when there is no failure or no known cause.

- **The problem.** `syncProblem` (`src/lib/sync-copy.ts`), drawn on the web and in familyfi-mobile, picks the Sync card's title, message and fix by comparing `lastRun.error` with six English sentences. In German none match, so the reader gets the general title and general advice with the right German reason beneath it. That advice can contradict the reason: "a short outage clears by itself" under a refused API key.
- **The server** works out `failure` in the same place as `error`, since `error` can also come from `Household.connectionError` or a write issue. A run saved before the update has none.
- **The client** uses `failure` when it is there. When it is absent it keeps today's English matching, so a new app still works with a released server, and no English card changes.
- **Why can't existing parts serve?** `status` and `connectionStatus` don't tell the causes apart. A `Message` object in place of `error` is a break, and beside it carries the sentence twice.
- **Alternatives.** (a) No field: the general card above, in every language but English. This is the smallest choice. (b) The client compares with its own German sentence: breaks when the two versions' wording differs. (c) `error` stays English: a German reader sees English.
- **Outcome.** A parent whose sync stops gets the same specific card in every language.

### Saved text

No column, table or migration. A sentence FamilyFi saves becomes a key and values; anything that does not parse to a known key is shown as it is.

**Existing text columns,** stored as `{"key":"errors.gatewayUnreachable","values":{…}}`: `Household.connectionError`, `checkupError`, `updateError`, `SyncRun.error`, `ChangeResult.error`, `ConnectionEndpoint.checkMessage`.

**Existing Json columns,** stored as a plain object, never a string inside Json:

- `UpstreamCheck.networkResults`: `error` on each network and each server.
- `CheckupFinding.details.policies[].copyOf`: a key object for FamilyFi's own words ("a group", and the built-in rules, known by rule id), and plain text for a name the family typed. Matching the English word when it is read would also translate a family's own rule named "Quarantine".

**A network's `reason` is not saved differently.** In memory it is a key and values, so the resolver screens and `networkResults` follow the reader. The saved copies are never shown: the two snapshots, `Household.upstreamResolverSnapshot` and `Group.upstreamResolverSnapshot`, are only compared, and only `source` is read from `UpstreamCheck.resolverContext`. So all three keep the English sentence, on the context and on each of its networks, and every comparison is made in that form. No saved check is cleared by the update or by going back.

**Left as they are:** `AppPolicy.lastError`, `RulePolicy.lastError`, `UpstreamCheck.error` and `networkResults[].servers[].results[].error` (none is drawn; both are still written as the English sentence), and the reason `pre-update-backup.sh` writes to a file.

- Values are text and numbers only. No saved sentence holds a time, so none is saved with a time zone.
- `checkupError` keeps today's English. Only FamilyFi's own sentences there become keys; a raw error stays raw.
- `syncErrorText` decides whether to log by comparing the English sentences, as today.
- The writers include `policy-coverage.ts`, `unifi/base-url.ts`, `unifi/connection.ts`, `unifi/errors.ts`, `upstream/discovery.ts`, `upstream/plain-dns.ts`, `upstream/probe.ts`, `leftover-policies.ts` and `tunnel/remote-access.ts` (held in memory), besides those in the plan's Task 3. `upstream/doh.ts` and `upstream/dns-message.ts` too: a plain-DNS check shows their sentences in `networks[].servers[].error`, so those have keys, and the shared `wireResolver` passes a key through instead of turning it into text.
- The contract's prose changes with it, `docs/api.md`'s exact `Vary` value included.

**Costs, from the first release that has this, for English households too:**

- *Going back to an earlier version without restoring the backup* shows raw text in place of an error: until the next pass or check for `SyncRun.error`, `connectionError` and `checkupError`; until that route is checked or changed for `checkMessage`; until the next install for `updateError`; and until 30 newer changes push it out of Sync's list for `ChangeResult.error`. That one also stays raw in `ConnectionStatus.lastChange` until that person's next change, and in `GET /changes/{id}` for good; no web screen draws either from an old row. The documented way back restores the backup, and shows none.
- There too, a filter check's reasons show nothing, and Checkup's note about a leftover policy can read "[object Object]" until its next run, about an hour later.

## Files

| File | Holds |
| --- | --- |
| `src/i18n/message.ts` | `Message`, writing one, saving and reading one |
| `src/i18n/en/errors.json`, `de/*.json`, `fingerprints/de.json` | Server text, and all German |
| `src/server/language.ts` | `localeFor`, and `wordsForRequest` |
| `src/server/http.ts` | Error and JSON responses in the request's language |
| `src/i18n/known-names.json` | Suggested rules' names in every language |
| `scripts/i18n/countries.mjs` | Writes a language's `countries.json` |
| `src/lib/translation-help.ts`, `src/components/TranslationHelpCard.tsx` | The card |
| `docs/languages/README.md`, `docs/languages/de.md` | The guide and the German word list |
| `.github/ISSUE_TEMPLATE/translation.yml` | The issue form |

---

### Task 1: Messages

**Files:** Create `src/i18n/message.ts`, `src/i18n/en/errors.json`; Test `tests/unit/i18n-message.test.ts`

**Interfaces:**
- Produces:
  - `type Message = { key: WordKey; values?: Record<string, MessageValue> }`
  - `type MessageValue = string | number | Message`. No saved sentence holds a time. If an error that is only sent, never saved, holds one, give `messageText` a form for it (an ISO instant and the household's zone) that `saveMessage` refuses
  - `messageText(message: Message | string, words: Words): string`: a string is returned as it is
  - `saveMessage(message: Message | string): string`, `readMessage(saved: string | null): Message | string | null`
- `errors` is a server area: it is not in `WEB_AREAS`

- [ ] **Step 1: Write the failing test**

```ts
const failed = { key: "errors.<one that takes a name>", values: { name: "{{name}} & Co" } };
expect(messageText(readMessage(saveMessage(failed))!, ENGLISH)).toBe(messageText(failed, ENGLISH));
expect(messageText(failed, ENGLISH)).toContain("{{name}} & Co");
for (const old of ["Can't reach the gateway.", "{not json", '{"key":"errors.gone"}', '{"a":1}', ""])
  expect(readMessage(old)).toBe(old);
expect(readMessage(null)).toBeNull();
```

- [ ] **Step 2: Run it.** Expected: FAIL. Use an error the server has today; do not add a sentence for the test.
- [ ] **Step 3: Implement.** `readMessage` returns a `Message` only when the key exists in English and every value has an allowed shape.
- [ ] **Step 4: Run it.** Expected: PASS.
- [ ] **Step 5: Commit** "Add messages that are written when read"

### Task 2: Responses in the request's language

**Files:** Modify `src/server/{http,language,guard,auth,demo}.ts`, every `new ApiError(` (167) and `jsonError(` (42) call, routes that return text, `src/server/{group-card-status,checkup,sync-status,policy-coverage}.ts` and the curated categories; Test `tests/unit/http-language.test.ts`, `tests/integration/response-language.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `wordsForRequest(request: Request): Words`: `localeFor`, with `hour12` from `prefersHour12(locale)`
  - `prefersHour12(locale: string): boolean` in `format.ts`, from the language and region alone; `"en"` and `"en-US"` true, `"de"`, `"en-GB"` and `"en-DE"` false
  - `new ApiError(status, code, message: Message | string, extras)`; its `.message` is the English sentence, for logs and MCP; its link's label may be a `Message`
  - `jsonError(request, status, code, message: Message, extras?)`, `jsonCaughtError(request, error)`, `jsonText(request, body, init?)` for a body that holds written text; `jsonWithETag(request, body)` keeps its form
  - all four set `Content-Language` and add `Accept-Language` to `Vary`

`wordsFor` builds every area and a new i18next instance on each call, so keep its result by locale and clock, for offered languages only: a request can name any tag.

The request is passed in, and nothing reads a "current language", as the design decides.

- [ ] **Step 1: Write the failing tests**

```ts
const ask = (language?: string) => new Request("http://x/api/v1/groups", { headers: language ? { "accept-language": language } : {} });
const known = { key: "errors.jsonBody" } as const;
expect((await jsonError(ask(), 400, "invalid_json", known).json()).error.message).toBe("Request body must be JSON.");
const german = jsonError(ask("de-AT"), 400, "invalid_json", known);
expect(german.headers.get("content-language")).toBe("de-AT");
expect(german.headers.get("vary")).toContain("Accept-Language");
for (const odd of ["*", "x".repeat(9000), ";;q=2", "nl"]) expect(jsonError(ask(odd), 400, "x", known).headers.get("content-language")).toBe("en");
```

Integration: for every GET in the authorization matrix that returns text, the English body with no header equals the body before this task's change on the same seed; a German `If-None-Match` sent with `Accept-Language: en` gives 200, not 304; `status.line` is written in the request's language and clock.

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Change the signatures first and let the type check list the callers. Move each sentence to `errors`; a sentence built from parts is written whole. Add `src/server` and `src/app/api` files to `moved.json` as they finish.
- [ ] **Step 4: Run** the tests, the whole integration set and `mcp`'s tests. Expected: PASS, with MCP answers in English.
- [ ] **Step 5: Commit** "Answer in the request's language"

### Task 3: Saved errors

**Files:** Modify the writers the proposal lists and `src/server/{reconciliation,checkup,updater}.ts`, `src/server/unifi/explain.ts`, `src/server/tunnel/route-check.ts`, `src/server/upstream/doh.ts` (`wireResolver` only), `src/lib/sync-copy.ts`; the readers `src/server/{sync-status,changes,connection-endpoints,unifi-settings}.ts` and the category report's; Test `tests/integration/saved-errors.test.ts`

**Interfaces:** Consumes `saveMessage`, `readMessage`, `messageText`. Produces `explainUnifiFailure(error): Message`, `explainSyncFailure(error): Message`, and `lastRun.failure`, which `syncFailureOf` in `sync-copy.ts` reads, matching today's English only when it is absent.

- [ ] **Step 1: Write the failing test.** For each text column and each Json value the proposal lists: cause the failure with the mock gateway, read it as German and as English and get each language; then put today's English sentence straight in the column and get it back unchanged in both. A UniFi message in the failure (`api.err.Invalid`) appears unchanged in both.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement.** Writers save with `saveMessage`; only readers write sentences. Find code that compares a saved error with a new one, and compare the saved forms.
  - A network's `reason` keeps its English sentence in all three snapshots, on the context and on each of its networks: write and compare that form where `upstream/discovery.ts` and `upstream/probe.ts` do. Say in a comment that rewording one of those sentences clears saved checks once.
  - Test that a check on a scope with a reason is saved and survives a second refresh, that `copyOf` leaves a family's own rule named "Quarantine" alone, and each `failure` value with its card.
  - `recordedPurposes` in `leftover-policies.ts` must also select the rule's id.
- [ ] **Step 4: Run** the test and the sync, change, route, Checkup, update and category tests. Expected: PASS.
- [ ] **Step 5: Commit** "Save errors so each reader gets their language"

### Task 4: The contract

**Files:** Modify `openapi/familyfi.v1.yaml`, `docs/api.md`; Test the OpenAPI checks

- [ ] **Step 1:** Describe the request header and `Content-Language` once each as components, and replace the places that call this text English (about lines 5548, 5857 and 5861, and `docs/api.md` line 822).
- [ ] **Step 2:** Run `make test-api-breaking`, `make test-api-floors` and the contract tests. Expected: no breaking change, no floor raised.
- [ ] **Step 3: Commit** "Describe the language of server text". Show Nick the exact impact and get his second yes. Then `api-reviewer`, `db-reviewer` and `reviewer`, and open the pull request for Tasks 1 to 4. familyfi-mobile's matching pull request regenerates its types from this branch, as `AGENTS.md` requires for any `openapi/` change; FamilyFi Me takes them in stage 4.

### Task 5: English that German can follow

Entries that put a phrase into a sentence, or code that reads a name, would be translated twice or go wrong in German. They change first, and no English a family sees changes.

**Files:** Modify `src/i18n/en/{alerts,connect,me,siri}.json`, `src/lib/{connection-ways,child-day,group-schedule,settings-copy,ask-alert,setup}.ts`, `src/i18n/{format,tables}.ts`, `src/lib/{countries-editor,rule-catalog}.ts`, the callers; Create `src/i18n/layers.ts`, `src/i18n/known-names.json` in place of `src/lib/known-names.ts`; Test the matching unit tests

**Interfaces:** Produces:
- `ConnectionReader.device` and the `{{device}}` of `alerts.me*` and `me.*`: the noun alone ("iPhone", "iPad", "phone", "device"), with "this" written in the entry ("Alerts on this {{device}}"). The entries that name a paired device ("Which device is {{device}}?", `settings.checkupMe*`, `devices.*`, `groups.*`) keep the name.
- `layered(files: Record<string, Table>, locale: string, areas?): Table` in `layers.ts`, which imports no text; `tableFor` uses it, and the apps' two copies go in stage 4.
- `known-names.json`: `Record<KnownName, string[]>` with all eight names of `known-names.ts`, written by `pnpm run i18n` from every language, plus older wordings; `knownName` keeps its form.

- [ ] **Step 1: Write failing tests:**
  - Every changed entry gives today's exact English for iPhone, iPad, phone and device.
  - No entry takes "your family member" as a value, and the fallbacks in `verifyHousehold` and `claimHousehold` come from the language files.
  - `thingNote` decides by the rule's kind, not by "internet" in its name.
  - `dayText` uses the device's locale only when it is English, and `en-US` otherwise, on an English page.
  - `group-schedule.ts` lower-cases a time only in English.
  - A house location's letters are the reader's language's: German takes N, S, O and W, and "E" too; English is unchanged.
  - Searching "osterreich" finds "Österreich" in countries and in the rule catalog.
  - `siri.groupSpoken` has an entry for a thing and one for a person, so no code looks for "the ".
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them** and the existing display and copy tests. Expected: PASS with their strings untouched.
- [ ] **Step 5: Commit** "Give German whole sentences to translate"

### Task 6: The word list and mocks

**Files:** Create `docs/languages/de.md`

- [ ] **Step 1:** Write the word list: each word in `docs/voice.md`'s table and each term a screen repeats (Block, Unblock, Pause, Resume, Allow, rule, window, group, Family, Things, ask, More time, Unassigned, Checkup, Sync, gateway, device, pair, Limited, Quarantine, Lock DNS), its German, one example, and what not to use. Then address (du, lower case), plurals, compounds and how a name is placed so no article or ending depends on it. The nouns for `{{device}}` in one language must take the same words around them: German's are all neuter (iPhone, iPad, Handy, Gerät).
- [ ] **Step 2:** Translate only what the Family page, a group's page, Rules, Settings' Household tab, Setup's first step and sign-in need, and take screenshots at desktop and phone width in light and dark, with the new card among them.
- [ ] **Step 3:** Have a second agent read the list, with an English gloss for each entry, and put the list and the screenshots in the pull request. Nick's go-ahead of 2026-12-25 covers them.
- [ ] **Step 4: Commit** "Add the German word list"

### Task 7: German text

**Files:** Create `src/i18n/de/{time,devices,groups,rules,child,settings,connect,setup,shell,alerts,errors,countries}.json`, `scripts/i18n/countries.mjs`, `src/i18n/known-names.json`; Modify `src/lib/{setup,ask-alert}.ts`; Test `tests/unit/i18n-german.test.ts`, vectors

**Interfaces:** Consumes `known-names.json` from Task 5: `suggestedRuleId` and `windowSign` find every language's names through it. `countries.mjs <language>` writes the names from Node's `Intl.DisplayNames`, which is CLDR.

- [ ] **Step 1: Write the failing tests:**
  - `suggestedRuleId` finds each suggestion by its German name with an English reader, and by its English name with a German one, so running setup again in another language makes no second rule.
  - `windowSign` gives the same sign for the German name as for "Bedtime", and the one-tap presets are found by their German names.
  - No German text contains "Sie", "Ihr", "Ihre" or "Ihnen" as an address (a list of allowed keys covers sentences about "her" or "they").
  - A built-in rule stored as "Quarantine" is shown by its German name.
  - `display-vectors.json`, `alert-vectors.json` and `ask-card-vectors.json` gain German cases: an optional `language` and `hour12` on a display vector, and a `texts.de` beside `text` in the other two, so existing cases are untouched. At least one German case per `RUNNERS` function that writes text, and every alert kind.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Translate area by area,** one commit each, from the English and the screen it is on. After each: `pnpm run i18n:accept de` and `pnpm run i18n:check`.
- [ ] **Step 4:** Have a fresh agent that did not translate read each area against the English and `de.md` for meaning, address, words and placeholders. Fix what holds up.
- [ ] **Step 5: Run** the tests and the check. Expected: PASS, with nothing missing in the areas above. `phone`, `watch`, `siri`, `me` and `tv` are stage 4.
- [ ] **Step 6: Commit** "Add German for the web and server"

### Task 8: Clocks and the look of German

**Files:** Modify `src/app/layout.tsx`, components whose German does not fit; Test `tests/browser/language.spec.ts`

- [ ] **Step 1: Write the failing browser tests:**
  - With `de-DE`, visit every page in `NAV`, a group, a rule, a device, each Settings tab, Setup and sign-in. Collect visible text and accessible names, take out the seeded household's own names, and fail on any that equals an English entry whose German differs.
  - The clock follows a change of browser language on the next load; the day timeline, RuleBar and presets show 00:00, 06:00 and so on without crowding at phone width.
  - `en-US` shows "8 PM", `en-GB` "20:00", `de-DE` "20:00", with no hydration message.
  - A German and an English browser open together each keep their language after a refresh and after a button is pressed.
  - With `nl-NL` the page is English. With a test-only `de-AT` file holding one word, that word is Austrian and the rest German.
  - At 390 pixels wide in German nothing is wider than the page, and no button's text is cut off.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** The layout works out `hour12` once and passes it to `WordsProvider`. Fix a long label by letting it wrap or giving it room; shorten the German only when the shorter word is as clear. Record the 24-hour hour labels in `docs/design.md`'s Day timeline. `checkupOutsideDns` counts networks, so its German agrees with them and not with the servers. The ask card has two lines. `public/manifest.webmanifest`'s description is English for every reader: serve it in the page's language or record why not.
- [ ] **Step 4: Run them** and look at each main page at desktop and phone width. Expected: PASS.
- [ ] **Step 5: Commit** "Fit German on every page"

### Task 9: Corrections from speakers

**Files:** Create `src/lib/translation-help.ts`, `src/components/TranslationHelpCard.tsx`, `docs/languages/README.md`, `.github/ISSUE_TEMPLATE/translation.yml`; Modify `src/app/(app)/settings/page.tsx`, `src/i18n/{en,de}/settings.json`; Test `tests/unit/translation-help.test.ts`, `tests/browser/settings*.spec.ts`

**Interfaces:** Produces `translationPrompt(asked: string, offered: readonly string[]): string`, always English since an agent reads it; `showTranslationHelp(offered): boolean`, true once a language besides English is offered.

- [ ] **Step 1: Write the failing tests:** for `de-AT` the prompt holds "German (de-AT)" and `https://github.com/nickberardi/familyfi/blob/main/docs/languages/README.md`; for `en` it says "a language I speak"; for `"><script>` it says "a language I speak"; it never holds the household's name or address; the card is last on the Household tab, is absent when only English is offered, and Copy copies the whole prompt.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Build the card** with the design's exact words, and the issue form with its five fields (language, region, screen, what it says, what it should say).
- [ ] **Step 4: Write the guide** with the design's steps in order: find the text by what the person saw; language or region; change only that language's files; placeholders and word list; `pnpm run i18n:accept <language> <key>` and `pnpm run i18n:check`; nothing about the household; show the person the change and `CONTRIBUTING.md`'s terms and open a pull request only after a yes. The pull request shows old and new text with a plain English translation of each and the reason, targets `main`, and names Home Assistant's own repository for its text.
- [ ] **Step 5: Try the guide** (design check 14). In a throwaway clone with one German word made wrong, give a fresh agent only the card's prompt, with the guide's address pointed at the clone, and one sentence saying what reads wrong. It must change only that word, show the translation and terms, and stop before sending anything. It gets no GitHub access. Fix the guide until it does.
- [ ] **Step 6: Run the tests.** Expected: PASS. Run the full set `validate-change` selects. **Commit** "Add the translation corrections card and guide", then the reviewers, and open the pull request for Tasks 5 to 9.

## For the operator

- `AGENTS.md` asks for mocks and reviewer agents, which would stop a user's agent. The exception is a separate change, proposed with these exact words: "A language correction (only `src/i18n/<language>` files, their fingerprints and `docs/languages`) follows [docs/languages/README.md](docs/languages/README.md) in place of the mock and reviewer rules." Without it the card still works, but a careful agent may stop and ask.
- The guide must be on `main` before German is released, since the card links there. Porting this stage puts it there.

## Before German is released

The iPhone ask card and FamilyFi Me in the stores know only "Bedtime" and "Homework time", so a rule saved as "Schlafenszeit" gets a clock there in place of the moon until stage 4's apps are out. It changes a sign, never a block. Release German on the web with or after those apps.

## Done when

Design checks 1, 2, 6 and 8 pass for German on the web, 9 holds but for the card and the 24-hour clock in regions that use one, 10 passes against the released apps, 11 passes on a build made with `FAMILYFI_MODE` as released, 12 passes for German, and 14 passes. Then the stage is ported to `main`, with German for `main`'s own text.
