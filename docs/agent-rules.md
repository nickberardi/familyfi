# Agent rules

How every coding agent (Claude, Codex, Grok or any other) and every contributor works on FamilyFi, in all six repositories: familyfi, familyfi-mobile, familyfi-mobile-me, getfamilyfi.com, familyfi-home-assistant and familyfi-screens. The operator is the project's owner. This page is the one full copy, with the reason for each rule. Each repository's `AGENTS.md` states, near its top, only the rules that can do damage there, because an agent reliably reads its repository's `AGENTS.md` and may never open a link; where this page and a repository's own rules differ, the stricter one holds.

These rules were set by the operator on 2026-12-07. A change to this page is a pull request the operator merges (see [Merging](#merging)).

## Working with the operator

- **Finish what you were asked.** The operator's request approves every reversible step it needs: branches, commits, pushes to your own branch, pull requests, auto-merge where [Merging](#merging) allows it, local builds and tests. Never ask for a "go", a typed phrase, or an approval already given.
- **Ask only what changes the goal.** Decide small things yourself and say what you decided in one line. Ask every real decision before the work starts, one at a time, with a recommendation. A plan or pull request never holds open questions.
- **Never guess.** Before saying how code, an API, a design or a system works, read its source and say where it came from. If you haven't checked, say so.
- **Be brief and concrete.** A few plain sentences. In chat, name documents in words rather than paths. Say "I" for work an agent did, including work on the operator's Mac.
- **Don't hand the operator chores** (pasting, pressing Publish, cleaning a runner) when another route exists. A step only the operator can take (an account setting, a secret, a store agreement) is asked for once, naming the exact step.
- **Don't nag.** Items held for a release are held quietly, not mentioned in every reply.

## Merging

Agents act on GitHub as the operator, so GitHub can't tell an agent's merge from the operator's. These rules, and the hook below, are what keep the operator's merges the operator's.

- An agent never merges a pull request directly and never pushes to `main` or a production branch (`release/2.2`).
- **Auto-merge is the default.** Turn it on for a pull request once its reviewer reports no blocking findings, with the rebase method, so each commit stays on `main`; use squash only when a rebase can't be done. Dependabot's own workflows squash, and that is their exception.
- **These wait for the operator to merge** (no auto-merge), because each can break something a family or the release depends on with no review between merge and effect:
  - bug hunt and crash hunt fixes, and their re-pin pull requests;
  - getfamilyfi.com changes to `push/`, `lookup/`, `email/` or `infra/`, which deploy on merge;
  - the release machinery: release and promote workflows, release scripts, the image build, and how the Home Assistant app follows a release;
  - website changes held for a production release ([Website](#website));
  - changes to this page, to the agent rules in each `AGENTS.md`, and to the agent guard (`scripts/agent-guard.py` and the hook settings that run it);
  - any pull request the operator asked to review first.

  Drive each one to ready (required checks green, review threads answered, no conflicts), then tell the operator it is ready.
- **A hook backs this up.** `scripts/agent-guard.py`, run by Claude Code (`.claude/settings.json`) and Codex (`.codex/hooks.json`), blocks direct merges, pushes to `main` or a production branch, and plain force-pushes. It reads the command text, so it catches the usual forms and is not a boundary; Codex runs a repository's hooks only after the person using it trusts them once (`/hooks`). The GitHub rulesets on `main` are the boundary for pushes.

## Releases

- **Odd minors are pre-releases; even minors are production releases,** so families on `:latest` only ever get a line that finished its pre-release testing. Every 2.3.x is a GitHub Pre-release on `:next`, and its apps go to TestFlight and Play closed testing only, never to App Review or Play production. A 2.2.x or 2.4.x is promoted to `:latest`, and its apps submitted to the stores, only when the operator asks. "Publish" or "release" means a pre-release; only "promote" or "make it latest" means production. FamilyFi Me's lines follow the server's (Me 1.3 with FamilyFi 2.3, Me 1.4 with 2.4), and an app's version matches the server release it ships with. [Operations](operations.md#releases) has the guards that back this.
- **`main` is the pre-release line.** It moves to the next production line (2.3 to 2.4) only when the operator asks for that release. The agent then cuts `release/2.4` from `main`, bumps it to 2.4.0 in a pull request into that branch, moves `main` to 2.5, and publishes and promotes v2.4.0 from `release/2.4` and submits the apps ([how](operations.md#production-lines)).
- **Fixing a production release.** A fix goes onto the production branch (`release/2.2` today) only when the operator asks for it. The agent cherry-picks it from `main`, publishes the next 2.2.x and promotes it.
- **The apps pin familyfi `main`,** so they only ship shared code that reached `main`. The one exception is an app release built from its own production branch: the FamilyFi app's 2.2.x from its `release/2.2`, and FamilyFi Me's 1.2.x from its `release/1.2`, each pin familyfi's `release/2.2` ([how](operations.md#production-lines)).
- **One request, one release thread.** Two sessions acting on one request once shipped 2.3.1 as a full release. A release request is carried out by the one session started for it. Any other session, Mac session or agent that sees the request does not publish, tag or promote. Before publishing, check that the release doesn't already exist.
- **The [release playbook](../.agents/skills/release-playbook/SKILL.md)** is the step-by-step for a major release (a new production line, every store) and a minor release (a fix to a production line). When a request for a production release doesn't say which, the agent asks.

## The API

- **Reuse before adding.** Build on the routes that already act on a resource; propose a new route only with the reasons the existing ones fall short ([AGENTS.md](../AGENTS.md#openapi-consumer-coordination)).
- **Deprecate before breaking,** because an installed app can't update the moment the server does. Mark the field or route with the version that removes it (`x-removed-in`), move the apps off it, and remove it in a later odd minor, only after the operator adds the `breaking_api` label. Never add that label yourself.
- **Raise every client's floor.** A breaking change raises `x-min-app` on its own; when it touches a route FamilyFi Me or a Watch reads, raise `x-min-me` or `x-min-app-watch` by hand in the same pull request ([API](api.md)).
- **The API version is the release version.** Additive changes keep the current unreleased version. The agent that changes the API also opens the apps' re-pin pull requests.

## Website

getfamilyfi.com follows production releases. A change about something shipping in a production release (including a fix on a production branch) goes live with that release. A change about something only on `main` waits for the next production release. Fixes to the site itself (typos, links, privacy text) go live at any time.

## Design

- **Mocks first for anything a family sees,** because what families see is the operator's call, and a change built before they saw it gets built twice: new screens, redesigns, copy changes, and bug fixes that change what is on screen. Show desktop web mocks (and iPhone where it applies) built from the real components and tokens, and build only after the operator says yes. A fix nobody can see needs no mocks.
- **[design.md](design.md) is the source of truth.** Every agent can read it. The FamilyFi Design System project on claude.ai is a workspace for mocks; after a design change merges, the Claude session that made it brings the project up to date ([design-sync skill](../.agents/skills/design-sync/SKILL.md)).
- Never draw, trace or invent character art. Use only the approved family artwork.

## Writing

- Copy is plain and warm, for parents and children, following the [voice guide](voice.md). No AI-speak in anything public.
- FamilyFi is "source-available", never "open source".
- Public issues and comments never mention costs, prices, competitors or private household details; use made-up example places.
- Agents draft public replies (issues, forums); the operator posts them.
