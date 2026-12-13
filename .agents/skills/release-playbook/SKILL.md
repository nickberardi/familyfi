---
name: release-playbook
description: Carry out a whole FamilyFi release across every repository and store, as a major release (a new production line, such as 2.4.0) or a minor release (a fix to a production line, such as 2.2.8). Use when the operator asks for a production release, a store release or a bug-fix update of a production line.
---

# Release playbook

The step-by-step an agent follows when the operator asks for a release that reaches families: the server, the FamilyFi app, FamilyFi Me, Home Assistant, the demo, the website, the wiki and the stores. Each repository's own release skill holds the mechanics of one step (familyfi's [release skill](../release/SKILL.md), and familyfi-mobile's and FamilyFi Me's); this playbook says what to do, in what order, and what the operator sees before anything goes out. [Agent rules](../../../docs/agent-rules.md#releases) and [operations](../../../docs/operations.md#production-lines) hold the rules it follows.

## Which release is this?

The operator's words are "major" and "minor". They are not semantic versioning:

| The operator asks for | It is | Playbook |
| --- | --- | --- |
| A major release, a production release, the next production line in the stores, or promoting 2.4 | A **major release**: the pre-release line on `main` (2.3.x) becomes the next even minor (2.4.0) on `release/2.4`, promoted to `:latest`, the apps submitted to every store | [major.md](major.md) |
| A minor release, a bug-fix update of a production line, a fix to 2.2 promoted or sent to the stores | A **minor release**: fixes cherry-picked onto the current production branch (`release/2.2`), the next patch (2.2.8) promoted, and the apps updated in the stores when the fix is in them | [minor.md](minor.md) |
| "Publish", "release" or "ship" a version and nothing more (2.3.7, or even 2.4.0 or 2.2.8) | Neither: a pre-release to `:next`, TestFlight and Play closed testing. "Publish" or "release" alone never means production ([agent rules](../../../docs/agent-rules.md#releases)) | the repositories' own release skills |

**Ask when it is not clear.** When the request fits more than one row (for example "release 2.4" or "release the fixes" with nothing that says production, the stores or a line, or a version that doesn't match its words), ask one question before any step, with the row you recommend and why, and work on nothing that leaves the repository until the operator answers. Ask in the same way when a minor release's fixes aren't named.

## Rules for both

- **One request, one session.** Only the session started for this release tags, publishes, promotes or submits. Any other session that sees the request leaves it alone. Before each tag or submission, check it doesn't exist yet in GitHub, App Store Connect, the Play Console or the Amazon Appstore.
- **Prepare, show, then ship.** Everything is prepared first, with nothing outside the repositories changed except pull requests. Then the operator gets one review of what families will read and see: the release notes for every place they go, the website, wiki and store text, and the video for a major release, with the test results and the list of every tag, promotion and store submission to come. The release request already approves the tags, promotions, store submissions and the demo deploy; the review approves the copy and the video, which the [mocks rule](../../../docs/agent-rules.md#design) and the video's upload need. Never ask for a "go" or a typed phrase on top of that.
- **The wiki** is a separate repository whose only branch is `master`, with no pull requests, and the agent guard refuses a push to `master`. Push the approved pages to a branch of the wiki repository and tell the operator they are ready to go onto `master`.
- **Store media stays out of the app repositories** unless the app compiles it in; keep it in the project's files.
- **Never copy an old release body whole.** Its last line names the old image, and a release whose notes name an image GHCR has skips its own image build. Write the notes fresh and let the Release workflow add the image line.
- **The operator merges** a pull request the [merging rules](../../../docs/agent-rules.md#merging) hold for them (release machinery, website changes held for this release). Everything else takes auto-merge with the rebase method. When GitHub won't arm auto-merge on a pull request into `release/X.Y` (it is already clean), tell the operator it is ready to merge.
- **When a step fails** after something went out, find out what completed (tag, image, release, store build) before retrying, report it, and never delete or overwrite a published tag, image or build without the operator's decision.
- **Report at the end** each version, tag and commit, image digest, where each app went and its review state, what the operator still needs to do (a store gate only they can lift), and anything that could not be checked.
