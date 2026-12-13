# Minor release: a fix to a production line

Fixes go out to families on the current production line without the rest of `main`. The examples use `release/2.2` and v2.2.8; FamilyFi Me's matching line is 1.2. Read the [playbook's rules](SKILL.md#rules-for-both) first.

## 1. Establish the target

1. Find the production line: the release on `:latest` (for example v2.2.7) and its branch `release/2.2`. The new version is its next patch. Stop and ask if the request names another line or version.
2. Check that no `v2.2.8` tag or release exists in familyfi, and no matching version in the apps' repositories or stores.
3. Name the fixes: the pull requests the operator listed, or, when the request says only "the fixes", the merged bug and crash fixes on `main` since the line's last release that apply to it, proposed to the operator before anything is cherry-picked. A fix that isn't on `main` yet lands there first through a normal pull request.
4. Check each fix keeps the line compatible: no API removals, no new required fields, no migration that 2.2.7 can't come back from. A fix that needs one is the operator's call: say so before going on.
5. Decide which parts the fixes touch: the server only, shared code the apps use, or the apps themselves.

## 2. Build the fix

1. **Server:** on a branch of your own cut from `release/2.2`, cherry-pick each fix, raise `package.json`, OpenAPI `info.version`, `API_VERSION` and `MCP_VERSION` to 2.2.8, and open a pull request into `release/2.2` with each fix's original pull request linked. Auto-merge it, or tell the operator it is ready when it won't arm.
2. **Apps, when a fix is in them:** cut the app's `release/2.2` (FamilyFi Me's `release/1.2`) from its last tag on the line if it doesn't exist, as its development guide says. Open a pull request into it with the fix cherry-picked and `vendor/familyfi` pinned to the merged commit on familyfi's `release/2.2`.
3. **Tests:** familyfi's full suite on the release branch (CI runs it on the pull request and the tag), including `db-upgrade`; for the apps, their checks, the release build check and the Maestro smoke flows where an emulator runs. Reproduce each fixed bug on the line's last release and check it's gone. Ask the operator whether a block was checked on a real gateway when a fix changes how FamilyFi writes policies.

## 3. Prepare and review

1. **Notes:** a short list of what's fixed, for parents, per the [voice guide](../../../docs/voice.md), with the real-gateway line. No image line. The apps' What's New gets the same fixes in a sentence or two (Play up to 500 characters).
2. **Website and wiki:** only when a fix changes something they describe. Site fixes on a production line go live with this release.
3. Send the operator one review: the notes, each What's New, the test results, and the list of every tag, promotion and store submission in section 4. Ask for the typed yes there if the publishing session needs one.

## 4. Ship

1. Tag v2.2.8 on `release/2.2`'s merged commit as a **Pre-release** with the approved notes, and wait for the Release workflow's image.
2. Promote it to Latest. When `:latest` holds a release from another line, the release event won't move it: run `promote.yml` by hand for v2.2.8 and check `:latest` and `:2.2` hold the digest the notes name.
3. **Home Assistant app:** the version pull request from promote, or by hand as in a major release.
4. **Demo:** run the Demo image workflow with `v2.2.8` and check its health reports 2.2.8.
5. **Apps, when they changed:** tag FamilyFi v2.2.8 and FamilyFi Me v1.2.N on their `release/` branches, check the TestFlight and Play closed testing uploads, then submit to the App Store, Play production (when it is open) and Amazon with the approved What's New.
6. Merge or push the approved website and wiki changes.
7. Watch store review and the crash issues for the new builds; fix and resubmit a rejection.

No release video for a minor release.

## 5. Report

Per the [playbook's rules](SKILL.md#rules-for-both). Name any fix left out and why.
