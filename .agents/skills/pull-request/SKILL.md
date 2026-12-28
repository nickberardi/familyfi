---
name: pull-request
description: Review, open and hand over a FamilyFi pull request. Use when a change is finished and ready to become a pull request, or to bring an open one to ready.
---

# Open a pull request

Work from the repository root. [AGENTS.md](../../../AGENTS.md) holds the Operator rules this follows; [docs/agent-rules.md](../../../docs/agent-rules.md#merging) gives their reasons.

## Before opening it

1. Run the checks the [validate-change skill](../validate-change/SKILL.md) selects, and keep the commands and results for the description.
2. Spawn the `reviewer` subagent with the plan, issue or request the change was built from, and the checks you ran with their results. Add `design-reviewer` when the change touches UI, `db-reviewer` when it touches `prisma/`, and `api-reviewer` when it touches `openapi/` or `src/app/api/` (AGENTS.md, Pull requests).
3. Check each blocking finding against the code. Fix the ones that hold and answer a wrong one with the evidence, then have a fresh reviewer check the fixes, given the findings and the commit the first one reviewed. Stop after two rounds and bring what is left to the operator. Settle `db-reviewer` and `api-reviewer` findings with that reviewer, and bring a conflict you can't settle to the operator.
4. Push the branch. For a database or API change, show the operator the exact impact (each column, table, enum, endpoint, field or parameter added or removed) and open the pull request after they say yes. Open any other pull request now. A breaking API change goes up with the app pull requests that move off the old route (AGENTS.md, OpenAPI consumer coordination).

## The description

Fill in `.github/PULL_REQUEST_TEMPLATE.md`:

- **Summary**: what changed and why, in a few lines.
- **Plan**: the plan it was built from, verbatim in a `<details>` block, then what shipped differently and why.
- **Validation**: the commands you ran and their results. Never list a check you didn't run as passed.
- **Issues and remaining risks**: `Closes #n` for each issue, Dependabot alerts by number and advisory, the endpoints an API change affects with the apps' work, and anything still uncertain.
- Screenshots come from familyfi-mobile's `scripts/publish-screens.sh`; paste the table it prints.

Keep the description current with each push.

## Hand it over

Bring it to ready: required checks green, every review thread answered and resolved, no conflicts. When `locked-files` fails, say which locked files the pull request changes and why, and that it needs their `rules_approved` label; never add it. Then tell the operator it is ready, and what merging it sets off, if anything. Never merge it or turn on auto-merge; the operator reviews and merges every pull request.
