# Testing

Run these locally before a pull request; CI runs the same checks, listed at the end. Every test and check runs through one harness, `scripts/test.py`, for people, agents, the pre-push hook and CI alike. The `make` targets below are aliases for it; its selections (one test, a category, a layer, a platform), outputs and run lifecycle are in [scripts/README.md](../scripts/README.md#testpy).

## What to run

The pre-push hook runs lint, typecheck and the unit tests on every push; `make setup` turns it on, and `make hooks` does so in an existing clone. Before you open a pull request, also run the rows your change touches:

| You changed | Run |
| --- | --- |
| Documentation only | Check changed links, paths and commands against the repo; `git diff --check`. For agent instructions, also run `scripts/test.py run tests/unit/invariants.test.ts`. No application build or database is needed, and CI skips them (`ci.yml`, **changes**). |
| Code, dependencies, configuration or tooling | `make lint typecheck test-coverage` |
| Text in `src/i18n` | `pnpm run i18n:check`, which the unit suite also runs; see [Text and languages](development.md#text-and-languages) |
| Pages, components or `globals.css` | `make test-browser` |
| An `/api/v1` route or payload | `make test-api` and relevant integration tests. Update `openapi/familyfi.v1.yaml` when HTTP behaviour changes; an internal refactor alone needs no spec edit. For spec changes also run `make test-api-version test-api-breaking test-api-floors` and coordinate familyfi-mobile as required in `AGENTS.md`. |
| `prisma/schema.prisma` or a migration | `make db-drift db-upgrade`. `db-drift` migrates a fresh database and compares it with the schema; `db-upgrade` upgrades a filled database from every supported release, so a household that skipped releases is covered. `pnpm db-upgrade --from v0.22.3` or `--latest` runs one start point against the development database while you iterate; outside `scripts/test.py` it uses the machine's `pg_dump`, `pg_restore` and `psql`, which must be PostgreSQL 18's |

Start with focused tests while iterating (`scripts/test.py list` finds them; `run <file>` or `run --category <name>` runs them); the table is the handoff requirement. The pre-push hook still runs its checks on every push, including documentation changes. If a required check cannot run, report the command, blocker and unverified behaviour. Do not bypass it or claim the change is fully verified. CI remains the merge check, except for documentation only, where it skips its jobs and the row above is the whole check.

**Prerequisites:**
- Python 3.11 or newer on `PATH`, for `scripts/test.py`.
- Docker, for integration tests, browser tests and database checks. Each run starts its own PostgreSQL containers and removes them afterwards. Without Docker, `--database memory` runs integration and browser tests on an in-memory PGlite instead; it is a quick local pass, not a substitute for CI. PGlite is one database session that serves one transaction at a time, so it hides concurrency that PostgreSQL shows, and the few tests that need PostgreSQL itself are reported `not-run`.
- Chromium for the browser tests, installed once with `pnpm exec playwright install chromium`.

Tests always use a `familyfi_test` database in the run's own container, or the run's own in-memory PGlite. `resetDatabase` refuses any other database, and the harness never points a test at the development database.

## The suites

| Suite | Needs | Covers |
| --- | --- | --- |
| Unit: `tests/unit`, `tests/contract` | Nothing | Pure logic, plus repository-wide rules: naming, colour contrast, icons, translations, client/server boundary, invariants, repository hygiene, Node version |
| Integration: `tests/integration` | PostgreSQL | Route handlers and reconciliation against a mocked UniFi. Every response is checked against the OpenAPI document; an undocumented status or a body that does not match its schema fails the test |
| Authorization matrix: `tests/integration/authorization-matrix.test.ts` | PostgreSQL | Every `/api/v1` route and method, found on disk, called as anonymous, member, administrator, recovery `admin`, and over the tunnel without a paired phone; each cell must be allowed, 401 or 403 as its table says. A route missing from the table fails it, so a new route declares its access there |
| Browser: `tests/browser` | PostgreSQL, Chromium | Desktop and phone smoke tests on a production build with the UniFi mock, plus axe (WCAG 2.1 A and AA) on every page |
| API contract: `scripts/ci/check-openapi.mjs` | Nothing | Lints the OpenAPI document; every route and method exists on both sides |
| Harness: `scripts/tests` | Python | The test harness itself: selection, planning, result mapping, resource ownership and cleanup |

The authorization matrix runs with the integration suite. When you add a route, add its line to `ACCESS` in that file. An unexpected permission is a finding, not a reason to make the expected value match the implementation. Record ambiguous access with a `question` and raise it. For an authorized access change, update the guard, matrix, contract and negative tests together; apply the API compatibility rules first.

`make test` runs the host platform: unit, integration and harness tests. `make test-coverage` does the same in one coverage pass and fails below a coverage floor. `make test-browser` builds the app and runs Playwright on desktop and phone the way CI does. Anywhere, a skipped test, a test that passed only on a retry, or a selected test with no result fails the run.

## Rules

- Test household logic on its `src/server` function, with plain arguments, and assert its result or the status and code it refuses with (`tests/helpers/refusal.ts`). A case written against a response can keep its assertions with `answered()` (`tests/helpers/answered.ts`): it names the route the function serves and gives back the status and JSON for that result or refusal, checked against the OpenAPI file as a handler's answer is. The caller supplies the route's envelope and status; `adminSession()` (`tests/helpers/session.ts`) is the caller for a function that takes one. Call a route handler only for what the route decides: who may call it, what a request may carry, and the shape of its answer. Two route-level cases stay for every route whose logic moved: one sends every field its request schema accepts, each nullable one as null too, and checks what was stored, so a field dropped from the schema fails a test; and `tests/integration/route-responses.test.ts` calls it once per response variant (optional fields present and absent), so each stays checked against the OpenAPI file. A case on a function that still takes the request or answers with a response stays at the route.
- **A bug fix ships with a test that fails without it.** Write the test first and watch it fail for the reason in the bug report.
- Assert outcomes and meaningful failure cases. Test a fix through its public boundary when practical; do not mirror its algorithm in the assertion or mock the behaviour being fixed.
- Do not change expected values, delete assertions, broaden mocks, add exclusions or insert suppressions merely to pass. A changed expectation must trace to an intentional behaviour change. Explain any new coverage exemption, CI exclusion or lint/type suppression in the PR and include the remaining risk.
- **Coverage floors only go up.** They live in `tests/vitest.coverage.config.ts`. Raise a floor when you lift an area, and never lower one to pass.
- **A changed line in a security-critical path needs a test.** On a pull request, `scripts/ci/changed-line-coverage.mjs` fails CI when a changed line no test runs is in one of `GATED_PATHS`: `src/server/unifi/**`, `auth.ts`, `guard.ts`, `quarantine.ts`, `src/server/tunnel/**`, `reconciliation.ts` and `src/server/reconcile/**`, where a file-wide floor would average a new untested branch away. Elsewhere it lists those lines and the floors decide.
  - A line no test can reach takes `// coverage-exempt: <why>` at its end, or alone on the line above. The reason is required, and the run summary lists every exemption so a reviewer sees it.
  - Run it yourself after `make test-coverage`: `scripts/test.py check coverage --run-id <run-id>`, with the run ID that run printed.
- **A slow test is made light, never given a longer timeout.** CI's jobs share one machine, and when they all run a test has taken over fifty times as long as on its own. So a unit test that takes some hundreds of milliseconds on its own will one day pass its 5 seconds. Split it, give it less to read, or start fewer processes. Work that can't be made light (parsing the whole repository, loading ESLint) is done once as the file loads, before any test's own time starts. Only starting the in-memory database has a longer limit.
- **Never skip your way to green.** A test that skips fails the run, and so does a browser test that passes only on its retry.
  - Tag a test that belongs to one viewport `@desktop` or `@phone`. A flow that behaves the same at any width is `@desktop` too; the phone project checks only what changes on a narrow screen.
  - A test that cannot run in CI takes a tag from `CI_EXCLUDED_TAGS` in `tests/browser-ci-guard.ts`, with the reason.
  - Never skip, disable or quarantine a failing test.
- **Test data is synthetic.** `tests/unit/repository-hygiene.test.ts` enforces this:
  - MAC addresses in tests are locally administered (for example `02:…`);
  - fixture IPv4 addresses come from the documentation ranges `192.0.2.0/24`, `198.51.100.0/24` and `203.0.113.0/24`;
  - never commit a live UniFi response.
- **The UniFi mock answers like the real API.** `tests/unit/unifi-client-contract.test.ts` runs the cases in `src/server/unifi/contract-cases.ts` against `MockUnifiClient` and `HttpUnifiClient`. Change the mock and those cases together.
- **Every content filtering plugin passes the conformance cases.** `tests/unit/content-filter-unifi.test.ts` runs `src/server/plugins/filter/conformance-cases.ts` against the UniFi and CyberSecure plugins.
- **Display behaviour is shared with familyfi-mobile through `tests/fixtures/display-vectors.json`.** See [Display vectors](#display-vectors).
- **Every test has a category.** A new test file needs an entry in `scripts/testing/catalog.json`, keyed by its path, so `--category` finds it; every run fails on an uncategorized test it lists, and `check catalog`, which lists everything, also on an entry that names none. Pick existing categories where they fit.
- **Every invariant in docs/invariants.md names its tests.** A new invariant comes with them and a one-line summary in AGENTS.md; `tests/unit/invariants.test.ts` fails when one names none or a missing file, or when the two lists differ.
- **The design documents name only what exists.** `tests/unit/design-docs.test.ts` fails when `docs/design.md` or a page under `docs/design/` names a file path, link or component the repository does not have; a name that lives outside this repository (a library, an app, the design project) goes in the test's `ELSEWHERE` list with where it lives.
- **Household time never depends on the server's time zone.** CI runs the unit suite a second time at UTC+14 to catch this.

## Display vectors

The companion app, [`nickberardi/familyfi-mobile`](https://github.com/nickberardi/familyfi-mobile), imports the display logic from this repository through its `vendor/familyfi` submodule: `src/lib/display.ts`, the group card's status and actions in `src/lib/group-actions.ts`, the pause, block and unblock sheets in `src/lib/pause-sheet.ts`, a group's rule rows in `src/lib/group-schedule.ts`, rule actions and state line in `src/lib/rule-actions.ts`, rule windows with the internet state and day bands in `src/lib/rule-windows.ts`. It replays `tests/fixtures/display-vectors.json` with this repository's runners (`src/lib/display-vectors.ts`) in Node and on device, whose JavaScript engine's `Intl` differs. Its watch apps are native (Swift on the Apple Watch, Kotlin on Wear OS), so each ports by hand what the watch shows (`clock.ts`, `display.ts`, `group-actions.ts`, on the Apple Watch the answers to a child's ask in `group-ask.ts`, `pause-sheet.ts`, `rule-windows.ts`, the window filters in `rules.ts` and `groupScheduleRuleRows`), the words of its own screens and which house it shows when set up at more than one (`watchAppCopy` and `watchShownHouse` in `src/lib/watch-app-copy.ts`), what changes next across the family for the watch face and Tile (`familyTimeline` in `src/lib/family-next.ts`, which plans each group as FamilyFi Me's heads-up does), and whether it can read its server (`apiCompatibility` in `src/lib/api-compat.ts`, with the strict SemVer parse and order in `src/lib/semver.ts`), and replays those vectors against its port. The day timeline, the Internet mark and a group's schedule bar (`src/lib/day-timeline.ts`, `src/lib/internet-zone.ts`, `groupScheduleToday`) are covered by unit tests rather than vectors, since the watches do not port them. The pause sheet's custom choices (For…, Until… and the last one kept, read back by `parseCustomPause`) have vectors, since the watches port them too. FamilyFi Me, the child's app ([`nickberardi/familyfi-mobile-me`](https://github.com/nickberardi/familyfi-mobile-me)), imports a child's day from `src/lib/child-day.ts`: what blocks the phone or a Thing now and later, when the child can ask and what a parent's answer does, in the child's words; the heads-up before a block starts or ends from `src/lib/heads-up.ts`; and the words its watch apps show around the day (`meWatchAppCopy` in `src/lib/watch-app-copy.ts`), which its own tests check the Swift and Kotlin spell the same. Both apps also share which house's session their screens show from `src/lib/house-shell.ts`, covered by `tests/unit/house-shell.test.ts`. They are covered by unit tests (`tests/unit/child-day.test.ts`, `tests/unit/heads-up.test.ts`, `tests/unit/me-watch-app-copy.test.ts`), and the parts a parent's watch ports through `familyTimeline` (how `groupDayOf` reads a group's pause and its break, its windows and always-on rules, lifts for one group or everyone and a Thing's Block button, and how `headsUpBlocks` plans and joins them) have `familyTimeline` vectors too, so changing them changes the vectors; each app draws the symbol a line's `sign` names.

- Each vector is `{ "fn", "name", "input", "expected" }`: call `fn` with the named arguments in `input` and compare to `expected`. Instants are ISO 8601 strings, and a returned instant is compared as its ISO string. The file carries a `version`; bump it when a reader would have to change to read the file, not for new cases or an optional field.
- A case in another language also has `language` and `hour12` ("de", false): run it in that language's words, or skip it if the reader has none. One without them is in English on a 12-hour clock. Every function that writes text has a case in each language. `alert-vectors.json` and `ask-card-vectors.json` hold each translation beside the English text, under `texts.de`; the answers to an ask (`answers`) also hold English there. Those texts are on a 24-hour clock, unless the case has `hour12: true`. A reader without a language must ignore its `texts`. `node scripts/i18n/vectors.mjs fr` writes a language's cases from the German ones, which are written by hand. In `alert-vectors.json`, `cases` holds the kinds the parents' app gets and `meCases` those only FamilyFi Me gets: each app must check its own.
- Inputs are plain JSON and pin everything the output depends on: a vector that needs the time names `now` and `timeZone`, never the wall clock. So a display function takes `now` from its caller rather than defaulting to `new Date()`.
- `tests/unit/display-vectors.test.ts` runs every vector against the TypeScript, and fails when an exported function of those modules has no vector and is not on its commented exclusion list.
- **Changing display behaviour means changing the vectors in the same pull request.** That diff is familyfi-mobile’s signal to update its Watch port, so an `expected` value changes only because the behaviour did, and the pull request says which.

## Mutation testing

Coverage shows which lines ran; it does not show whether a test would notice if one of them were wrong. `make test-mutation` checks that. Stryker makes small deliberate bugs, one at a time: `<` becomes `<=`, a condition becomes `true`, `enabled: false` becomes `enabled: true`. It runs the tests that cover each one. A bug no test notices **survives**, and names a behaviour nothing checks.

- **Scope.** It covers the code that decides what a gateway enforces: reconciliation, policy planning, policy ownership, quarantine and schedules. The list is `PARTS` in `tests/stryker.config.mjs`.
- **Tests.** Each bug meets the unit tests and the integration tests written for this code, listed in `tests/vitest.mutation.config.ts`; with the whole integration suite the run passed four hours without finishing. A new integration test file for this code goes in that list.
- **When it runs.** In CI it runs weekly, when `src/` or `tests/` changed that week, as one job per part of the list. You can also run it by hand from the Actions tab or one part at a time with `MUTATION_PART=policies make test-mutation`; the whole list can outlast the five hours the harness allows.
- **Not a gate.** It never fails a build. Read the survivors in the HTML report, `reports/mutation/index.html`, or the `mutation-report-<part>` artifacts in CI. Fix a survivor with a test when it hides a real gap. Leave it when the change makes no observable difference, such as a log message.

## What CI runs

The workflows that run tests call `scripts/test.py`, so a local run is the CI run. `tests/unit/ci-scripts.test.ts` fails when one of them calls a test runner itself, or when any workflow calls a `scripts/ci/` helper the harness does not.

| Workflow | When | Checks |
| --- | --- | --- |
| `ci.yml` | Pull requests and every release | **changes:** a pull request that changes only documentation (Markdown and PNG images under `docs/`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CLAUDE.md`, `scripts/README.md`, the pull request template, `.agents/skills/`) skips every other job, which reports success to the required checks. `AGENTS.md`, `.claude/agents/` and `tests/` still run everything, since tests read them, and so does a change that adds a private key, for `repository-hygiene.test.ts`. A release, or a `changes` job that fails, runs everything.<br>The other jobs start together once **changes** has run, none waiting for another.<br>**contract:** the API floors and the oldest app's contract.<br>**verify:** `run --platform host --coverage` (unit, integration and harness tests, and the coverage floors); `check coverage` for changed lines (pull requests only; fails on an untested changed line in a gated path).<br>**database:** `check db-drift db-upgrade`; on a pull request, only when it changes `prisma/`, `prisma.config.ts`, the upgrade script, `scripts/test.py`, `scripts/runtime/`, `scripts/testing/`, the dependencies or `ci.yml` (**changes** decides, and a skipped job reports success to the required check).<br>**browser:** `check audit lint typecheck api catalog`, here rather than in verify so the two jobs end closer together. Then, even when a check failed, `run --layer ui`: a production build, then Playwright on desktop and phone. On Linux the specs run in a Chromium started by `tests/browser/quiet-chromium.py`, which is never told the machine's network changed: another job on a shared runner starting or stopping a Docker network otherwise made it drop requests with `net::ERR_NETWORK_CHANGED`. Specs take `test` from `tests/browser/fixtures.ts`, which drops a page's faked answers when its test ends. A flow that behaves the same at any width is tagged `@desktop`; the phone project checks layouts, sheets and navigation that change on a narrow screen. The build's `.next/standalone`, which the image ships, must not contain `scripts/`, `docs/` or `.github/`: a filesystem or spawn call the bundler cannot scope traces the whole repository into it. Then the unit suite again with `--timezone Pacific/Kiritimati`, even when a browser test failed. A failed job uploads the run's results, logs and traces as `playwright-results`. Every job has a `timeout-minutes`, so a stuck runner cannot hold it for hours |
| `container.yml` | Every release, or by hand | Image build, image hygiene, container smoke; the same helpers as `check container`, with the build action's layer cache |
| `openapi.yml` | Pull requests that change `openapi/` | Version increase and breaking changes against `main`, with the helpers `check api-version` and `check api-breaking` call. Breaking changes require the operator's `breaking_api` label; never add it yourself. The version must satisfy the versioning rules either way; an approved break moves to the next odd minor, and the operator's `api_override` label lets it ship in any increase |
| `promote.yml` | A release stops being a Pre-release, `release.yml` once it has built a release that already is a full release, or by hand | Moves `:latest` and `:X.Y` to the image the release's notes name, never behind a release of that line already promoted; a fix to an older line moves its `:X.Y` alone, and an odd minor since 2.0 is never promoted (`scripts/ci/promote-plan.mjs`). When `:latest` moves, sends the release to familyfi-home-assistant (`RELEASE_PR_TOKEN`, [Home Assistant](home-assistant.md#releases)). Builds and tests nothing ([tracks](operations.md#tracks)) |
| `cloudflared.yml` | The 1st and 15th of each month, or by hand | `scripts/update-cloudflared.sh` pins the latest cloudflared release (both Linux hashes, checked against its release notes) and opens a PR when the pin changes, with auto-merge on, so GitHub squashes it once `main`'s required checks pass. Runs no tests, and those checks don't run cloudflared: the next release first builds it into the image, and only asks it its version |
| `dependabot-auto-merge.yml` | Dependabot pull requests | Runs no tests. Turns on auto-merge for every Dependabot PR, majors and Docker image updates included, so GitHub squashes it once `main`'s required checks pass. `.github/dependabot.yml` opens one PR a week for npm's minor and patch updates and one for the actions and Docker images; each npm major, which often needs code changes, gets its own PR so it doesn't hold the others back. Pull requests do not build the image, so a Docker base image update is first built and smoke-tested by the next release |
| `locked-files.yml` | Every pull request | Runs no tests. Fails one that touches the agent rules, the checks or the release scripts until the operator adds `rules_approved` ([the rule](agent-rules.md#changing-the-rules)) |
| `mutation.yml` | Mondays, when `src/` or `tests/` changed that week, or by hand | `check mutation`. Reports only; each part's score is in its job summary and its survivors in the `mutation-report-<part>` artifact |

### Running CI's jobs locally

Run the same commands the jobs run. Each run starts and removes its own PostgreSQL containers, so the development database is never touched, and prints its run ID and results directory.

```bash
scripts/test.py check audit lint typecheck api catalog db-drift db-upgrade
scripts/test.py run --platform host --coverage
scripts/test.py check coverage --run-id <run-id>
scripts/test.py run --layer ui
scripts/test.py run --platform host --layer unit --timezone Pacific/Kiritimati
scripts/test.py check container api-version api-breaking
```

CodeQL runs through the repository's GitHub default setup (Settings → Code security), not a workflow, so it is not mirrored locally.

### Self-hosted runners

Jobs run on GitHub-hosted runners unless the repository variable `USE_SELF_HOSTED` is `true` (Settings → Secrets and variables → Actions → Variables), which moves every job onto the self-hosted runners, as in familyfi-mobile. The release builds its arm64 image on GitHub's arm64 runner when hosted; self-hosted, it builds on a runner labelled `arm64` when the variable `SELF_HOSTED_ARM64` is `true`, and otherwise under QEMU on the x64 runners. The jobs that open PRs call GitHub's API with curl and jq rather than the GitHub CLI, which a self-hosted runner need not have.

Self-hosted jobs keep their disk between runs. Each cleanup prints the free disk, the CPU count, the load and the free memory, since every agent shares the machine. Jobs that check out the repository call [`scripts/ci/runner-cleanup.sh`](../scripts/ci/runner-cleanup.sh) through `.github/actions/runner-cleanup` before setup; on a GitHub-hosted runner the action does nothing. The script removes unused Docker data, test databases a killed job left running (containers labelled `familyfi.test-run`), the pnpm store once it is a week old or the disk is low (each runner otherwise keeps its own between jobs, and self-hosted jobs skip pnpm's Actions cache), old tool caches, apt's package cache, `familyfi-*` directories in `/tmp`, and old runner diagnostics. Several agents share a machine, so while another job is running the script prunes only Docker data unused for a day, keeps tagged images unless less than 20 GiB is free, and leaves any shared Go or pnpm cache alone. Each runner service keeps its own Go and pnpm caches. A prune during a sibling job's download fails it ("lease does not exist"), so anything that may pull an image holds a machine-wide lock while it does (`scripts/ci/docker-lock.sh`; the test harness takes the same one), and a cleanup that finds it held skips Docker for that job. Jobs set up QEMU and Buildx through `.github/actions/setup-buildx`, which holds it; the release's manifest job uses the `docker` driver and pulls nothing.

**Never run this cleanup script on a development machine.** Local work must clean only resources created by that task; `scripts/test.py` removes only what its own run recorded and never runs runner cleanup.

### Audit allowlist

Empty. An advisory that cannot be fixed yet goes in `pnpm.auditConfig.ignoreGhsas` in `package.json` and gets a row here in the same change, with the advisory, why it does not reach FamilyFi or cannot be fixed, and the date it expires. Remove both when the date passes or a fix ships.

| Advisory | Package | Reason | Expires |
| --- | --- | --- | --- |

## What no test proves

The mock stands in for a gateway, so nothing in CI shows that a real UniFi console enforces a block. FamilyFi has no tool for checking that against a console; the contract cases above keep the mock to the documented API, and only someone watching a test device on a real gateway can confirm a block holds.
