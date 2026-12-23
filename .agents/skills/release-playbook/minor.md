# Minor release

Fixes go out on the current production line without the rest of `main`. Below, **X.Y** is that line (for example 2.2) and **X.Y.Z** the new patch. FamilyFi Me's matching line is 1.Y ([naming](SKILL.md#choose-the-playbook)): its branch is `release/1.Y`, and its next tag is its own next patch on 1.Y.

Copy this checklist and keep it current:

```
- [ ] 1. Establish the target
- [ ] 2. Build the fixes
- [ ] 3. Operator review
- [ ] 4. Ship
- [ ] 5. Report
```

## 1. Establish the target

- Find the line's last release and its `release/X.Y` branch. The new version is the next patch. Check that its tag doesn't exist yet. Its store version is the line's existing X.Y, so the apps' fix is a new build of that version, not a new store version.
- Name the fixes: the ones the operator listed, or proposed ones (merged bug and crash fixes on `main` since the line's last release) shown to the operator before cherry-picking. A fix that isn't on `main` yet lands there first.
- Check each fix keeps the line compatible: no API removal, no new required field, no migration that stops a household from going back to the last release. Raise any that does before going on.
- Decide what the fixes touch: the server, code the apps share, or the apps.

## 2. Build the fixes

1. **Server:** on your own branch cut from `release/X.Y`, cherry-pick each fix, raise `package.json`, OpenAPI `info.version`, `API_VERSION` and `MCP_VERSION` to X.Y.Z, and open a pull request into `release/X.Y` that links each original pull request.
2. **Apps**, when a fix is in them: cut the app's production branch (FamilyFi's `release/X.Y`, FamilyFi Me's `release/1.Y`) from its last tag on the line if it doesn't exist (its development guide says how). Cherry-pick its fix, and pin `vendor/familyfi` to the merged commit on familyfi's `release/X.Y`. A branch cut from an older tag needs the app's release-checks and full-version support cherry-picked first.
3. **Tests:** CI runs familyfi's full suite on the pull request, including `db-upgrade`. For the apps, run their checks, release build check and smoke flows. Reproduce each bug on the line's last release and check it's gone. If a fix changes how FamilyFi writes gateway policies, ask the operator whether a block was checked on a real gateway.

## 3. Operator review

Write the notes and each changed app's What's New in the [notes format](notes.md) for a patch. Update the website and wiki only where a fix changes what they describe. Send the operator the copy, the test results and the full list the [rules](SKILL.md#rules-for-both) ask for: the tags, the promotion, Home Assistant's version, the demo deploy, and each app's testing uploads, store submissions and store releases. Ship what the operator's reply names once the copy is approved.

## 4. Ship

1. Create `vX.Y.Z` on `release/X.Y`'s head as a **Pre-release** with the approved notes, and wait for its image.
2. Promote it: Latest while X.Y is the newest production line, otherwise None. Check `promote.yml`'s result against the digest in the notes. When a newer line holds `:latest`, only `:X.Y` moves ([tracks](../../../docs/operations.md#tracks)), so skip steps 3 and 4.
3. **Home Assistant**, when `:latest` moved: its version pull request, as in a [major release](major.md#6-promote-and-release).
4. **Demo**, when `:latest` moved and no major release is in review on it: run the Demo image workflow with `vX.Y.Z` and check its health.
5. **Apps**, when they changed: tag them on their production branches, check the testing uploads, then submit them to all of their stores, as in a [major release](major.md#5-cut-tag-and-submit): the FamilyFi app to the App Store and Google Play, FamilyFi Me to the App Store, Google Play and the Amazon Appstore. Every store version is the line's X.Y, and a fix is a new build of it, so the App Store shows X.Y (2), X.Y (3). Never use X.Y.Z as a store version. If App Store Connect refuses the build because X.Y is already approved, stop and ask the operator.
6. Tell the operator the website pull requests and wiki branch, if any, are ready to go live.
7. Watch store review and the new builds' crash issues. Fix and resubmit a rejection.

A minor release has no video.

## 5. Report

Report as the [rules](SKILL.md#rules-for-both) say. Name any fix left out and why.
