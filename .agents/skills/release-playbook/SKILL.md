---
name: release-playbook
description: Carries out a FamilyFi release that reaches families across every repository and store, as a major release (a new production line) or a minor release (fixes to a production line). Use when the operator asks for a production release, a store release, promoting a release, or a bug-fix update of a production line.
---

# Release playbook

This playbook covers what to do and in what order. Each repository's own release skill covers how to do one step: familyfi's [release skill](../release/SKILL.md), and those in familyfi-mobile and FamilyFi Me. The rules come from [agent rules](../../../docs/agent-rules.md#releases) and [operations](../../../docs/operations.md#production-lines).

## Choose the playbook

| The request | Playbook |
| --- | --- |
| A major release, a production release, the next production line, or the apps in the stores for it | [major.md](major.md) |
| A minor release, or fixes to a production line promoted or sent to the stores | [minor.md](minor.md) |
| "Publish", "release" or "ship" a version and nothing more | Neither. It is a pre-release; use the repositories' release skills |

The operator's "major" and "minor" aren't semantic versioning. FamilyFi Me's versions start with 1 and share the server's minor (Me 1.4 ships with FamilyFi 2.4), so its branches are `release/1.Y` where the server's are `release/2.Y`, and its tags `v1.Y.N` with its own patch numbers. A major release turns the pre-release line on `main` (an odd minor) into the next even minor, on its own `release/X.Y` branch. A minor release is the next patch of the current production line.

When a request fits more than one row, or doesn't name the fixes for a minor release, ask one question with a recommendation before anything leaves the repositories.

## Rules for both

- **One session.** Only the session started for this release tags, publishes, promotes or submits. Before each one, check that it doesn't exist yet on GitHub or in the store.
- **Prepare, review, ship.** Change nothing outside the repositories except pull requests until the operator has reviewed the copy (notes, What's New, website, wiki, README, store text) and, for a major release, the video. The release request already approves the tags, promotions, store submissions and the demo deploy. Never ask for a "go" or a typed phrase on top of that.
- **Notes follow one format.** Write the server notes and each store's What's New as [notes.md](notes.md) describes. Write them fresh: an old release body's image line makes the Release workflow skip the build.
- **Merging.** The [merging rules](../../../docs/agent-rules.md#merging) apply on `release/X.Y` as on `main`. Hunt fixes, their re-pins, release machinery and website changes wait for the operator. Copy pull requests wait until the operator approves the copy. Everything else takes auto-merge as usual. When auto-merge won't arm, tell the operator the pull request is ready.
- **The wiki** has only a `master` branch and no pull requests, and the agent guard refuses a push to `master`. Push approved pages to a branch of the wiki repository and tell the operator they are ready.
- **Store media** (screenshots, videos, artwork) stays out of the app repositories unless the app compiles it in.
- **On a failure** after something went out, find out what completed (tag, image, release, store build) before retrying, and report it. Never delete or overwrite a published tag, image or build without the operator's decision.
- **Report** each version, tag, commit and image digest, where each app went and its review state, anything only the operator can do, and anything you couldn't check.
