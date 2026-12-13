<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# FamilyFi agent notes

Shared instructions for Codex, Claude Code and contributors. `CLAUDE.md` imports this file. [README.md](README.md) is the customer-facing product page; developer documentation starts at [CONTRIBUTING.md](CONTRIBUTING.md).

## Operator rules

The operator owns FamilyFi and set these rules for every FamilyFi repository; [docs/agent-rules.md](docs/agent-rules.md) gives the reasons and the edge cases. They come first because breaking any of them costs the operator a release, a household's setup or a day of cleanup.

- **You never merge.** Open a pull request and, once the reviewer reports nothing blocking, turn on auto-merge with the rebase method (squash only when a rebase can't be done). Leave auto-merge off, and tell the operator the PR is ready, for bug and crash hunt fixes and their re-pins, the release machinery (release and promote workflows, release scripts, the image build, how the Home Assistant app follows a release), changes to the agent rules or the agent guard, and anything the operator asked to review first. Never push to `main` or a production branch (`release/2.2`); `scripts/agent-guard.py` blocks direct merges and those pushes for Claude and Codex.
- **Releases follow the minor version.** An odd minor (2.3.x) is a GitHub pre-release on `:next` and is never promoted. An even minor (2.4.x) is promoted to `:latest` only when the operator asks; publishing a release is not promoting it. `main` moves to the next production line (cutting `release/X.Y`), and a fix goes onto `release/X.Y`, only when the operator asks. One session carries out each release request, and no other session publishes, tags or promotes for it ([releases](docs/operations.md#releases)).
- **Breaking the API is the operator's call.** Deprecate first (`x-removed-in`) and remove in a later odd minor, only after the operator adds the `breaking_api` label, which you never add ([OpenAPI consumer coordination](#openapi-consumer-coordination)).
- **Mocks before building anything a family sees,** copy changes and visible bug fixes included. Build after the operator says yes; a fix nobody can see needs none.
- **Nothing outside the repository without the operator's request:** live UniFi writes, publishing and deployment. A test or release checklist is not that request.

## Start here each session

1. Read this file. Inspect `git status`, and establish the requested outcome and existing work.
2. Read the [system map and key flows](docs/architecture.md#system-map) through the feature map before choosing where to change code. Follow the detailed sections relevant to the task.
3. Use the task table below to read design, contract and validation guidance. Trace the relevant implementation, callers and tests; a previous session's summary is not a substitute for the current checkout.

### Product context

FamilyFi lets a household manage internet access for people and groups of things through its
UniFi gateway. Administrators use rules (all internet, categories, apps or websites, always or in named windows), pauses, allowances and device assignment,
and configure the gateway, accounts and companion connections; only administrators use FamilyFi. DNS category
reports describe filtering observed through a resolver; they do not enforce it.

This repository owns the web UI, server, database, HTTP contract and shared display fixtures.
The native companion lives in [familyfi-mobile](https://github.com/nickberardi/familyfi-mobile): an Expo app for iPhone, iPad, Apple Watch
and Android that imports this repository through its `vendor/familyfi` submodule.
Read that repository's instructions and implementation for its current screens and platform
choices; do not maintain a copy of its implementation status here. Clients share household
semantics and the API, while each platform owns its presentation.

A **Group** holds network controls for a person (`family`) or collection of equipment (`things`).
A group is **Blocked** when it is in the state its Block button puts it in: paused, an internet rule
blocking, or its **Block button default** rule blocking (TV is Blocked while its Streaming TV rule
blocks). Blocked never means only "all internet is off", and every badge, switch, Siri answer and
Home Assistant entity uses this one meaning; read [What Blocked means](docs/group-states.md#what-blocked-means)
before touching any of them.
A **Rule** blocks all internet, a category, apps or websites for one or more groups, always or in
named **windows**; each window is one UniFi policy, plus one for the websites a category rule's categories add on Categories. An internet rule is optional.
An **Account** is a login and may be linked to a group; a family member card does not imply a login.
A **Device** is a discovered network client; a **PairedDevice** is the app (on a phone, tablet or Mac), a Watch, an agent, Home Assistant, or FamilyFi Me on a child's phone, authorized to
call the API. A **ChangeResult** tracks an enforcement request; a **SyncRun** tracks a reconciliation
pass. Keep these distinctions when naming features and choosing data owners.

## Working agreement

1. Inspect the working tree and read the relevant implementation, callers and tests before editing. Preserve work that belongs to someone else.
2. For changes spanning behaviour or module boundaries, state the intended outcome, affected areas and validation before implementation. Small, clear fixes can proceed directly. Keep a durable plan for work that spans sessions; record decisions and deviations.
3. Make the smallest complete change that satisfies the request. Reuse existing behaviour and primitives. Avoid speculative abstractions, dependencies and configuration. Read [development conventions](docs/development.md#implementation-and-review) before code changes.
4. Write a regression test for a bug and observe it fail for the reported reason. Run focused checks while iterating, then the applicable checks in [testing.md](docs/testing.md). Do not weaken tests, coverage, types or lint rules to make a change pass.
5. Review the final diff for correctness, unnecessary complexity, stale documentation and unintended changes. Report what changed, the commands run and their results, and any remaining uncertainty. Never describe an unrun check as passed.

## Read for your task

| Task | Read before editing |
| --- | --- |
| Code or naming | [Implementation and review](docs/development.md#implementation-and-review), [naming](docs/development.md#naming) when adding or renaming symbols, relevant tests |
| Enforcement, schedules or server boundaries | [Architecture](docs/architecture.md) |
| DNS categories, resolvers or category marks | [DNS categories](docs/dns-categories.md) |
| A group's badge, status line, Block/Unblock button, dropdown, or any Block switch (Control Center, Quick Settings, Siri, Home Assistant) | [Group states](docs/group-states.md), the key rule set for what a group card says and does |
| Words a household reads: UI copy, the wiki, README, release notes | [Voice and tone](docs/voice.md), and [design.md](docs/design.md#copy) for screens |
| UI | [Design system](docs/design.md), existing `src/ui` and `src/components/ui` primitives, local `designs/` references when present |
| HTTP contract or authentication | [API](docs/api.md), `openapi/familyfi.v1.yaml`, authorization matrix in `tests/integration/authorization-matrix.test.ts` |
| Database, environment or deployment | [Setup](docs/setup.md), [operations](docs/operations.md), [naming and migration rules](docs/development.md#naming) |
| Tests, CI or scripts | [Testing](docs/testing.md), [scripts](scripts/README.md) |

[docs/design.md](docs/design.md) is the source of truth for the design system; the claude.ai/design project **FamilyFi Design System** is a workspace for mocks, kept matched with the design-sync skill. Local `designs/` exports (`Web Design.dc.html`, `Sign In.dc.html`, the `_ds/` bundle) are optional references, never dependencies, and missing `designs/` does not block UI work. Repository rules, current components and tokens, and architecture take precedence over prototype behaviour and delivery mechanisms.

## Pull requests

The [pull request skill](.agents/skills/pull-request/SKILL.md) walks through it; [Operator rules](#operator-rules) say when auto-merge stays off.

PRs include validation appropriate to the change. Behaviour changes include tests; API contract changes include an OpenAPI update in the same change. An internal refactor with unchanged HTTP behaviour does not require a spec edit or version bump. The PR description explicitly lists every issue or alert it closes; use `Closes #<number>` for GitHub issues and identify security alerts by their Dependabot alert number and advisory.

**Before opening a PR, spawn the `reviewer` subagent** (`.claude/agents/reviewer.md` for Claude, `.codex/agents/reviewer.toml` for Codex) with the plan or issue the change was built from. Fix every blocking finding, then spawn a fresh reviewer again, until it reports none. The agent that wrote a change never reviews it. When the change touches UI (`src/ui`, `src/components`, a page or layout under `src/app`, `globals.css`, `public/brand`, or user-facing copy in `src/lib`), also spawn the **`design-reviewer`** subagent the same way, until it too reports none. When the change touches the schema (`prisma/`), also spawn **`db-reviewer`**, and when it touches the API (`openapi/` or `src/app/api/`), also spawn **`api-reviewer`**, each with the approved proposal, until it reports none; both also review a proposal before any code is written, against [docs/lean-rules.md](docs/lean-rules.md). Their blocking findings go to the operator as written; only the operator overrides one. A design decision the change makes on purpose goes into `docs/design.md` in the same PR, and into the design project through the design-sync skill. The reviewer is two files only because Claude and Codex define subagents in different formats; `tests/unit/reviewer-agents.test.ts` keeps their instructions identical, so edit both together rather than merging them into a skill.

Screenshots in a PR are never committed here. They are published to the private [familyfi-screens](https://github.com/nickberardi/familyfi-screens) repository only through familyfi-mobile's `scripts/publish-screens.sh` (the web on a desktop as `<screen>-desktop-<mode>.png`, on a phone as `<screen>-web-<mode>.png`), which prints the table for the PR body. That repository's `AGENTS.md` holds its rules: no folders or branches of your own there, and only the latest image of each screen.

## OpenAPI consumer coordination

- Reuse the API before extending it. Before a plan adds an `/api/v1` path, method or verb, read `openapi/familyfi.v1.yaml` and `docs/api.md` for the routes that already act on the same resource (for a group: its rule verbs, pause, allow, unblock, resume and extend), and build the feature on them, with new fields if it needs any. Add a route only when no combination of existing ones can do the job, and say in the plan which routes you considered and why each falls short, so the operator approves the new route knowingly.
- Whenever a change modifies the OpenAPI specification, the agent that made it also lands the apps' side in a re-pin PR in `familyfi-mobile` (and FamilyFi Me, if it reads a changed route). Open it beside the familyfi PR, pinned to the familyfi branch as familyfi-mobile's [paired-change steps](https://github.com/nickberardi/familyfi-mobile/blob/main/docs/development.md#paired-familyfi-changes) describe: run its schema regeneration, adopt the change, and turn on auto-merge, which its `changes` job holds until the pin is on familyfi `main`. Stay subscribed to both, and re-point the pin to familyfi `main` once the familyfi PR merges. Its description names the affected endpoints and schemas, the client work, and any rollout or compatibility considerations. Open an issue in `familyfi-mobile` only for app work that can't be finished in the same session, and link it from both PRs; the issue never replaces the re-pin PR for the regenerated types.
- Assess every requested contract change for compatibility. If the requested change would be breaking, call that out clearly before making the change. The human operator—not the agent—decides whether the breaking change is warranted or whether a compatible approach is needed; do not make that product decision on the operator's behalf. A break follows [Operator rules](#operator-rules); when it touches a route FamilyFi Me or a Watch reads, raise `x-min-me` or `x-min-app-watch` by hand in the same PR: CI raises only `x-min-app` and `x-min-server`.
- Do not raise a breaking-change warning for additive or otherwise compatible contract changes. The agent's role is to identify a breaking impact when the requested work would cause one, not to speculate about or independently choose breaking changes.
- The `OpenAPI` workflow enforces this on every pull request that changes `openapi/`: a breaking change against `main` fails it until the operator adds the `breaking_api` label. The label records the operator's decision.

## Code Review Rules

Codex's GitHub review reads these; the `reviewer` subagent checks the same. Lint, formatting and types are CI's job.

- A new `/api/v1` path, method or verb that doesn't say which existing routes it considered and why none fits.
- A change under `openapi/` with no familyfi-mobile re-pin PR named, or a breaking change to a route FamilyFi Me or a Watch reads that leaves `x-min-me` or `x-min-app-watch` where it was.
- A change in an area an [invariant](docs/invariants.md) covers that drops or weakens the tests it names.
- A test skipped, disabled or weakened, or a coverage floor or lint rule lowered, to make a change pass.
- Auto-merge turned on for a pull request the [Operator rules](#operator-rules) leave for the operator.

## Plans in pull requests

**A PR built from a plan carries that plan in its description, in full and verbatim.**
Put it in a collapsed `<details>` block so it does not bury the summary. A plan records
the decisions the work was approved on, and a reviewer cannot judge a diff against a plan
they cannot see — so it belongs on the PR, not in a chat log that closes with the session.

Follow it with what shipped differently. Plans are written before the work and the work
teaches you things; a plan presented as if it all held is worse than no plan at all. Say
what changed and why — the deviations are usually the most interesting part of the review.

Keep the description current with the branch. A body written for the first commit is
stale the moment the second one lands, and a stale description is read as the truth.

## Repository skills

- [Validate a change](.agents/skills/validate-change/SKILL.md): select and run checks before handoff or reproduce a CI failure.
- [Release](.agents/skills/release/SKILL.md): prepare or publish a release when requested by the operator.
- [Release playbook](.agents/skills/release-playbook/SKILL.md): carry out a major release (a new production line) or a minor release (a fix to a production line) across every repository and store, asking which when it isn't clear.
- [Pull request](.agents/skills/pull-request/SKILL.md): review, open and hand over a pull request, with or without auto-merge.
- [Design sync](.agents/skills/design-sync/SKILL.md): bring `docs/design.md` and the FamilyFi Design System project back into agreement, in either direction.

All repository skills live in `.agents/skills/`. `.claude/skills` is a directory symlink to it, so new skills are automatically shared with Claude Code. Add and edit skills only under `.agents/skills/`; maintain one definition per workflow. Skills reference the existing docs and scripts; they do not replace the rules in this file.

Subagents are defined twice, in `.claude/agents/<name>.md` for Claude and `.codex/agents/<name>.toml` for Codex, and `tests/unit/reviewer-agents.test.ts` keeps each pair identical:

- `reviewer`: reviews a finished change before a PR (see [Pull requests](#pull-requests)).
- `design-reviewer`: reviews a finished UI change against [docs/design.md](docs/design.md) before a PR.
- `db-reviewer`: reviews a proposal, then its schema change, against [docs/lean-rules.md](docs/lean-rules.md).
- `api-reviewer`: reviews a proposal, then its API change, against [docs/lean-rules.md](docs/lean-rules.md).
- `bug-hunter`: traces a reported bug to its root cause and proposes a reproducing test and fix, read-only.
- `crash-hunter`: follows a crash, stack trace or fatal exception to the failing line, read-only.

## Stack and layout

Next.js App Router + TypeScript, React, Tailwind, Prisma/PostgreSQL. `src/app` holds pages and routes; `src/components` web UI; `src/ui` components shared with the native app (React Native primitives, rendered on the web through react-native-web); `src/server` database, authentication and enforcement; `src/lib` client-safe types and pure logic. `native` holds the Expo native modules both apps link (the pinned transport, the QR scanner, the countdown shown outside the app, and phone alerts' push token, key and decryption, `native/familyfi-alerts`) and the session code their watches link (`native/familyfi-watch-session`), which only the apps build and check; `prisma` owns schema and migrations, `openapi` the HTTP contract, `mcp` the MCP server agents run on a computer at home, `tests` validation, `scripts` tooling and startup, and `docker` deployment. The Home Assistant integration, the app that runs FamilyFi inside Home Assistant and the phone blueprints live in [familyfi-home-assistant](https://github.com/nickberardi/familyfi-home-assistant); this repository keeps the server side ([docs/home-assistant.md](docs/home-assistant.md)).

Use `make setup` for a new development environment, `make dev` to run it, and `make lint typecheck test-unit` for fast code checks. Tests and checks run through `scripts/test.py` (Python 3.11+), which the `make` test targets alias; it selects by test, category, layer or platform and owns a fresh database per run. Setup and dev can migrate the development database; tests never do. The complete [command reference](docs/development.md#commands) explains side effects; [testing.md](docs/testing.md) selects checks by change.

## Invariants

What must always hold, one line each. [docs/invariants.md](docs/invariants.md) has the full text of each and the tests that enforce it; read the entry before changing anything in its area. `tests/unit/invariants.test.ts` fails when one names no test or a missing file, or when the two lists differ in length.

- One deployment serves one household; desired state lives in PostgreSQL and UniFi policies are enforcement only.
- Never touch an administrator's UniFi policy: FamilyFi owns policies by recorded IDs, never by name, and deletes a leftover only after an administrator confirms it.
- All UniFi calls and keys stay on the server.
- Every `/api/v1` route and method declares its callers in the authorization matrix.
- FamilyFi never holds the Docker socket; updates go through the Watchtower sidecar.
- A value only Cloud console ID fills in is never a silent gap with a local key.
- No UniFi Object Manager groups; the Integration API key is stored encrypted.
- `FAMILYFI_MODE` is the one switch for the kind of work a process does.
- Demo mode is the in-memory mock household and refuses configuration writes.
- Pauses, allowances, unblock, rule pauses and quarantine each work one fixed way on the gateway; windows are policy schedules.
- FamilyFi never blocks the computer it runs on.
- A paired app is tied to its network device only from what FamilyFi saw or an administrator chose.
- Unassigned devices are quarantined, on managed VLANs only.
- Remote access tunnels reach only the phone gateway, never the web app.
- The Cloudflare Access service token goes only to phones.
- A paired device's bearer lives an hour and renews only with its rotating refresh token.
- Every paired device joins through invites and is managed through paired devices; pairing is the authentication.
- Only administrators use FamilyFi; a child's phone or TV acts as no account.
- Every paired device has a client type and a scope, two separate values.
- The `x-min-*` floors in the OpenAPI spec say which apps and servers work together, and never fall.
- Phone alerts are observation only and encrypted for one phone.
- Inside the Home Assistant app only, FamilyFi pairs Home Assistant on its own.
- Upstream DNS categories are reporting only, except a domain whose Block switch is on.
- Never commit `designs/`, `.env`, UniFi keys or household dumps.

## Resource and change safety

- Track worktrees, temporary directories, servers and containers created for this task. Use `trap` or `finally` for cleanup. Stop only resources this task started.
- Before a large build, check free disk space. Below 20 GiB, clean this task's disposable output first or report the shortage. At completion remove disposable output no longer needed for review; report retained large artifacts with path and size.
- Never delete another task's worktree, shared cache, Docker volume, simulator or model data. Remove a task-created worktree only when inactive and its status confirms no work will be lost; use the environment's managed-worktree tool when applicable, otherwise `git worktree remove`. Leave the current checkout in place.
- Never run `scripts/ci/runner-cleanup.sh` on a development machine; it removes shared Docker and cache data.
- Do not bypass checks with `--no-verify`, `--skip-ci`, `--allow-dirty`, `--force`, `--breaking-api` or `BREAKING_API_APPROVED` unless the operator explicitly authorized that exception. Report any exception and its missing evidence.

## Cursor Cloud specific instructions

Cloud agents boot with Node 26.12.0 and pnpm 10.15.1 on `/usr/local/bin`. The image also puts an older Node earlier on `PATH`. Prepend `/usr/local/bin` before `node`, `pnpm`, `make dev`, or `scripts/test.py`, or the process is Node 22 and does not match `.node-version`.

`.cursor/start.sh` starts Docker (fuse-overlayfs), the development PostgreSQL from `docker/docker-compose.dev-db.yml`, and Next.js in the `familyfi-dev` tmux session on port 3000. Open the app at `http://localhost:3000`. Next.js dev blocks client hydration and hot reload when the page is opened as `127.0.0.1`. The first start writes a gitignored `.env` with `FAMILYFI_MODE=dev` and a generated `POSTGRES_PASSWORD`. The recovery admin password is `FAMILYFI_DEFAULT_PASSWORD` in that file and is printed in the `familyfi-dev` pane. Sign in as `admin` or `nick`. `KILL_PORT=1` lets that server restart without a prompt.

`make lint`, `make typecheck`, and `make test-unit` do not need the dev server. Integration and browser tests start their own PostgreSQL containers and need the Docker daemon from the start script. `make test-api-breaking` and `make test-api-floors` download the pinned oasdiff release once (`scripts/ci/oasdiff.sh`).

The native app in familyfi-mobile needs macOS. Do not run this repository's `make` targets from that checkout.
