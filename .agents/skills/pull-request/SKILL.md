---
name: pull-request
description: Review, open and hand over a FamilyFi pull request, deciding whether auto-merge goes on. Use when a change is finished and ready to become a pull request, or to bring an open one to ready.
---

# Open a pull request

Work from the repository root. [AGENTS.md](../../../AGENTS.md) holds the Operator rules this follows; [docs/agent-rules.md](../../../docs/agent-rules.md#merging) gives their reasons.

## Before opening it

1. Run the checks the [validate-change skill](../validate-change/SKILL.md) selects, and keep the commands and results for the description.
2. Spawn the `reviewer` subagent with the plan, issue or request the change was built from. Fix every blocking finding, then spawn a fresh reviewer, until one reports none. When the change touches UI (see AGENTS.md, Pull requests), do the same with `design-reviewer`.
3. For a change to `openapi/`, open the familyfi-mobile re-pin pull request beside this one (AGENTS.md, OpenAPI consumer coordination).

## The description

Fill in `.github/PULL_REQUEST_TEMPLATE.md`:

- **Summary**: what changed and why, in a few lines.
- **Plan**: the plan it was built from, verbatim in a `<details>` block, then what shipped differently and why.
- **Validation**: the commands you ran and their results. Never list a check you didn't run as passed.
- **Issues and remaining risks**: `Closes #n` for each issue, Dependabot alerts by number and advisory, the re-pin pull request, and anything still uncertain.
- Screenshots come from familyfi-mobile's `scripts/publish-screens.sh`; paste the table it prints.

Keep the description current with each push.

## Auto-merge or hold

Turn on auto-merge with the rebase method once the reviewer reports nothing blocking:

```sh
gh pr merge <n> --auto --rebase
```

In a Claude cloud session, where `gh` speaks only REST, use `gh api -X PUT repos/nickberardi/<repo>/pulls/<n>/ccr/auto_merge -f merge_method=rebase` instead. Use squash only when a rebase can't be done. Leave auto-merge off, and tell the operator the pull request is ready, when it is a bug or crash hunt fix or its re-pin, touches the release machinery or the agent rules (`AGENTS.md`'s Operator rules, `docs/agent-rules.md`, `scripts/agent-guard.py`, the hook settings), or the operator asked to review it first. Ready means required checks green, review threads answered and no conflicts.

Never merge it yourself. The hook in `scripts/agent-guard.py` refuses a direct merge.
