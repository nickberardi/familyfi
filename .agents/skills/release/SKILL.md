---
name: release
description: Prepare or publish a FamilyFi release when the operator requests release work.
---

# Release FamilyFi

Work from the repository root. Read [release operations](../../../docs/operations.md#releases) and the [release script reference](../../../scripts/README.md#releasesh). Follow [AGENTS.md](../../../AGENTS.md) for permissions, compatibility and resource ownership.

For a release that reaches families (a new production line, or a fix to one), follow the [release playbook](../release-playbook/SKILL.md); this skill is the server's part of it.

## Pre-release or full release

Since 2.0, an odd minor (2.1.x, 2.3.x) is always a GitHub **Pre-release** on `:next`, and never promoted to `:latest`. An even minor (2.2.x, 2.4.x) is also published as a Pre-release, and becomes a full release on `:latest` only when the operator asks for that promotion. "Publish", "release" or "ship" a version means a Pre-release; only words that name promoting it or making it the latest mean a full release. Create the release with `--prerelease` (`gh release create … --prerelease`, or `"prerelease": true` through the API) from the start, never publish it as a full release and fix it afterwards: publishing it full fires `promote.yml` and tells the Home Assistant app at once. `scripts/release.sh` always creates a Pre-release. [Operations](../../../docs/operations.md#releases) has the rule and the guards that back it.

## One request, one session

A release request is carried out by the one session started for it. Any other session (another thread, a Mac session, another agent) that sees the request does not publish, tag or promote. Before publishing, check that the tag and release don't exist yet. Moving `main` to the next production line and fixing a production release on `release/X.Y` happen only when the operator asks; [operations](../../../docs/operations.md#production-lines) has the steps, and the [agent rules](../../../docs/agent-rules.md#releases) the reasons.

## Establish the target

- Determine whether the request is preparation, a local build check or publication. Preparation and build checks do not authorize publication. An existing explicit publication request is sufficient; do not ask for the same permission again.
- Identify the intended repository, commit and release version from the request and checkout. Compare the tag's version with `package.json` and OpenAPI `info.version`. When the branch still says the last release's version, bump the version first: a pull request that raises `package.json`, OpenAPI `info.version`, `API_VERSION` and `MCP_VERSION` to the new version, merged before tagging, so the tag lands on the commit it merges as ([releases](../../../docs/operations.md#releases)). Stop on any other mismatch instead of changing versions to fit. Inspect working-tree changes and refresh the relevant remote ref before checking ancestry. The script accepts an ancestor of `origin/main`, so verify it is the intended release commit.
- Check whether the tag, GitHub Release or versioned GHCR image already exists. An existing image may represent a partial publication; its presence is not evidence that validation passed. Do not overwrite it or rerun publication blindly.
- Verify required tools and credential availability without printing secrets. Use the script's existing authentication path. Check disk space before builds and preserve unrelated work; a dirty checkout is not a reason to discard or stash someone else's changes.

## Prepare and validate

Use the applicable checks in [testing.md](../../../docs/testing.md). The local release script runs `ci.yml`'s checks and host tests and `container.yml`'s through `scripts/test.py` itself; account for the browser tests (`run --layer ui`) and OpenAPI checks separately. Keep checks tied to the intended commit. Use `scripts/release.sh --help` for current options and keep the normal checks enabled under the repository's bypass rules.

Prepare the release notes, including whether a block was checked on a real gateway, as operations requires. A release request alone does not authorize live UniFi experiments; when policy writes changed, raise the missing hardware evidence with the operator.

For preparation only, report the target, evidence and remaining steps. If a build check is requested, `scripts/release.sh --tag <tag> --no-push` runs a real multi-platform build, not a cheap preview; it uses cache-only output and leaves no loadable release image. It still needs the script's GitHub access and other prerequisites.

## Publish and verify

- Immediately before a publishing command, confirm that publication of this target is covered by the user's request and that applicable checks succeeded. If authorization is missing, finish preparation and present the concrete target and evidence for approval.
- Use the requested release path from operations. For local publication use `scripts/release.sh --tag <tag>`; for a tag-triggered release use the documented workflow. Keep one publication path. Neither path deploys the release to a household.
- If publication fails after any external write, inspect the tag, images and release to determine what completed. Report the partial state. Do not delete published artifacts, replace tags or repeat image pushes without a recovery decision from the operator.
- Verify the remote tag resolves to the intended commit, the image manifest contains both supported architectures, and the GitHub Release has the expected version, is a Pre-release and names the image by digest. Promoting a release to `:latest` is a separate request (operations, Tracks). Complete the prepared verification notes while preserving generated notes. For the Actions path, check the workflow result: after a failed run, fix the cause and choose **Re-run failed jobs** (operations, Releases); for local publication, account for the workflow's expected existing-image skip.

Report the release URL, tag, commit, image reference, validation and any unresolved publication steps. Clean only task-owned disposable output under `AGENTS.md`; report artifacts retained for review. Keep the report in the conversation.
