# Agent rules

How every coding agent (Claude, Codex, Grok or any other) and every contributor works on FamilyFi, in all six repositories: familyfi, familyfi-mobile, familyfi-mobile-me, getfamilyfi.com, familyfi-home-assistant and familyfi-screens. The operator is the project's owner. This page is the one full copy, with the reason for each rule. Each repository's `AGENTS.md` states, near its top, only the rules that can do damage there, because an agent reliably reads its repository's `AGENTS.md` and may never open a link; where this page and a repository's own rules differ, the stricter one holds.

These rules were set by the operator on 2026-12-07 and updated from what they have decided since. A change to this page is a pull request the operator merges (see [Merging](#merging)).

## Working with the operator

- **Finish what you were asked.** The operator's request approves every reversible step it needs: branches, commits, pushes to your own branch, local builds and tests. Never ask for a typed phrase or an approval already given.
- **Database and API changes wait for the operator,** because columns and routes once piled up unseen. `db-reviewer` or `api-reviewer` reviews the proposal before any code, the agent settles the findings with it, and any conflict they can't settle goes to the operator for a decision before coding starts. The operator also sees the exact impact before the pull request opens. Other changes open their pull request once their reviewers pass.
- **Anything public waits for the operator's word** (a promotion, store submission, video upload or post): it needs a message that names that action and its target. A request for a pre-release by version ("release 2.5.3") covers its tags, the GitHub pre-release and the automatic uploads to TestFlight and Play closed testing. A short or unclear reply approves nothing bigger than what you asked about; ask which they mean.
- **Ask only what changes the goal.** Decide small things yourself and say what you decided in one line. Work out every real decision before the work starts, then take the operator through them one at a time, each with its context and a recommendation (in Claude Code, with the question popup). Once work begins, take the sensible default and note it; ask only about something unexpected that changes the goal. A plan or pull request never holds open questions.
- **Never guess.** Before saying how code, an API, a design or a system works, read its source and say where it came from. If you haven't checked, say so.
- **Be brief and concrete.** A few plain sentences. In chat, name documents in words rather than paths. Say "I" for work an agent did, including work on the operator's Mac.
- **Don't hand the operator chores** (pasting, pressing Publish, cleaning a runner) when another route exists. A step only the operator can take (an account setting, a secret, a store agreement) is asked for once, naming the exact step.
- **Don't nag.** Items held for a release are held quietly, not mentioned in every reply.

## Merging

Agents act on GitHub as the operator, so GitHub can't tell an agent's merge from the operator's. These rules, and the hook below, are what keep the operator's merges the operator's.

- An agent never merges a pull request, never turns on auto-merge, and never pushes to `main` or a production branch (`release/X.Y`). The operator reviews and merges every pull request, because agents' pull requests once auto-merged faster than anyone could read them. Dependabot's own workflows still merge its updates.
- Drive each pull request to ready (required checks green, review threads answered and resolved, no conflicts), then tell the operator. Say so when merging it does something by itself: a getfamilyfi.com change deploys, and a change to the release machinery reaches the next release. Say when one should wait, such as website changes held for a production release ([Website](#website)).
- **A hook backs this up.** `scripts/agent-guard.py`, run by Claude Code (`.claude/settings.json`) and Codex (`.codex/hooks.json`), blocks merges, turning on auto-merge, pushes to `main` or a production branch, plain force-pushes, and adding a label that records the operator's approval. It reads the command text, so it catches the usual forms and is not a boundary; Codex runs a repository's hooks only after the person using it trusts them once (`/hooks`). The GitHub rulesets on `main` are the boundary for pushes.

## Changing the rules

An agent carrying out a release once took the operator's answer for that one release and wrote it into the release scripts and skill as an option for every later one. The operator had to notice it and close the pull requests. So:

- **A rule that blocks you is the answer, not an obstacle.** When a rule, a check, a hook or a refusal stops you, stop there and tell the operator what it stopped and what you need. Don't look for another route to the same end.
- **An answer for one time stays one time.** It covers the step it was given for. It never becomes an edit to a rule, skill, script or check, or a flag that lets the next agent do the same. Asking for a pull request to carry out a one-time answer is not a way round this. A build made by hand follows the same rule: change a script for it, uncommitted, only when the operator approved that exact step.
- **A rule or check is loosened only when the operator asks for that change itself,** in a pull request that does nothing else and says what an agent may do after it that it may not do now. Another agent's answer, the coordinator's included, is not the operator's.
- **Some files are locked.** They are the agent instructions, skills, subagents and hooks, the agent guard, the workflows, check scripts and their settings, the release scripts, and the tests that hold them in place; `.github/locked-files.mjs` has the list. The `locked-files` check fails any pull request that changes one until the operator adds the `rules_approved` label. Agent instructions, skills, subagents and hooks never change inside other work ([lean rules](lean-rules.md#agent-instructions)). Work that has to touch another locked file, such as a workflow that must run a new test, says so in its description and waits for the label like any other.
- **Never add that label,** or `breaking_api` or `api_override`: they record the operator's approval. The label covers the locked files as they were when it was added; a later change to one takes it off again.
- **What the check is.** It runs from the default branch, so a pull request can't edit the check that judges it, and it covers pull requests into the production branches too. Agents act on GitHub as the operator, so GitHub can't tell who added a label. The guard blocks the usual ways an agent would, and an agent that goes around it has broken this rule.

## Testing and review

- **Test once, at the end.** Run focused tests while working, and the checks the repository's validate-change skill or `AGENTS.md` selects once, when the change is finished. After a fix, rerun only what it affects. For a migration, an enforcement change or a bug that is hard to reproduce, check as much as you need to.
- **Two review rounds at most.** The first covers the whole change. The second is a fresh reviewer given the first round's findings and the commit it reviewed, and covers only the fixes and what they touch. What is left then goes to the operator. `db-reviewer` and `api-reviewer` have no limit: their findings are settled or go to the operator.
- **Check a finding before acting on it.** Fix the ones that hold, and answer a wrong one with the evidence.

## Releases

- **Odd minors are pre-releases; even minors are production releases,** so families on `:latest` only ever get a line that finished its pre-release testing. Every 2.3.x is a GitHub Pre-release on `:next`, and its apps go to TestFlight and Play closed testing only, never to App Review or Play production. A 2.2.x or 2.4.x is promoted to `:latest`, and its apps submitted to the stores, only when the operator asks. "Publish" or "release" means a pre-release; only "promote" or "make it latest" means production. FamilyFi Me's lines follow the server's (Me 1.3 with FamilyFi 2.3, Me 1.4 with 2.4), and an app's version matches the server release it ships with. [Operations](operations.md#releases) has the guards that back this.
- **`main` is the pre-release line.** It moves to the next production line only when the operator asks for that release. The agent then cuts `release/X.Y` from `main`, bumps it to X.Y.0 in a pull request into that branch, moves `main` to the next odd minor, and publishes vX.Y.0 from `release/X.Y`; promoting it and submitting the apps follow when the operator names them ([how](operations.md#production-lines)).
- **Fixing a production release.** A fix goes onto the production branch (`release/X.Y`) only when the operator asks for it. The agent cherry-picks it from `main` and publishes the line's next patch.
- **The apps pin familyfi `main`,** so they only ship shared code that reached `main`. The one exception is an app release built from its own production branch: the FamilyFi app's from its `release/X.Y`, and FamilyFi Me's from its `release/1.Y`, each pin familyfi's `release/X.Y` ([how](operations.md#production-lines)).
- **One request, one release thread.** Two sessions acting on one request once shipped 2.3.1 as a full release. A release request is carried out by the one session started for it. Any other session, Mac session or agent that sees the request does not publish, tag or promote. Before publishing, check that the release doesn't already exist.
- **The [release playbook](../.agents/skills/release-playbook/SKILL.md)** is the step-by-step for a major release (a new production line, every store) and a minor release (a fix to a production line). When a request for a production release doesn't say which, the agent asks.

## The API

- **Reuse before adding.** Build on the routes that already act on a resource; propose a new route only with the reasons the existing ones fall short ([AGENTS.md](../AGENTS.md#openapi-consumer-coordination)).
- **Deprecate before breaking,** because an installed app can't update the moment the server does. Mark the field or route with the version that removes it (`x-removed-in`), move the apps off it, and remove it in a later odd minor, only after the operator adds the `breaking_api` label. Never add that label yourself.
- **Raise every client's floor.** A breaking change raises `x-min-app` on its own; when it touches a route FamilyFi Me or a Watch reads, raise `x-min-me` or `x-min-app-watch` by hand in the same pull request ([API](api.md)).
- **The API version is the release version.** Additive changes keep the current unreleased version. The apps adopt a change with their next real change, never in a pull request that only re-pins: one after every server change was noise. A breaking change is the exception: the apps' pull requests that move off the old route open beside it.

## Website

getfamilyfi.com follows production releases. A change about something shipping in a production release (including a fix on a production branch) goes live with that release. A change about something only on `main` waits for the next production release. Fixes to the site itself (typos, links, privacy text) go live at any time.

## Design

- **Mocks first for anything a family sees,** because what families see is the operator's call, and a change built before they saw it gets built twice: new screens, redesigns, copy changes, and bug fixes that change what is on screen. Show desktop web mocks (and iPhone where it applies) built from the real components and tokens, and build only after the operator says yes. A fix nobody can see needs no mocks.
- **[design.md](design.md) is the source of truth.** Every agent can read it. The FamilyFi Design System artifact on claude.ai is a workspace for mocks; after a design change merges, the Claude session that made it brings the artifact up to date when the operator approves the write ([design-sync skill](../.agents/skills/design-sync/SKILL.md)).
- Never draw, trace or invent character art. Use only the approved family artwork.

## Writing

- Copy is plain and warm, for parents and children, following the [voice guide](voice.md). No AI-speak in anything public.
- FamilyFi is "source-available", never "open source".
- Public issues and comments never mention costs, prices, competitors or private household details; use made-up example places.
- Agents draft public replies (issues, forums); the operator posts them.
