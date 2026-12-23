# Major release

The pre-release line on `main` (an odd minor) becomes the next production line, an even minor. Below, **X.Y** is the new line (for example 2.4), **X.Y.0** its first release, and **X.Y+1** the next pre-release line (2.5). FamilyFi Me's versions start with 1 instead ([naming](SKILL.md#choose-the-playbook)).

Copy this checklist and keep it current:

```
- [ ] 1. Establish the target
- [ ] 2. Freeze and test
- [ ] 3. Prepare the copy and video
- [ ] 4. Operator review
- [ ] 5. Cut, tag and submit
- [ ] 6. Promote and release
- [ ] 7. Report
```

## 1. Establish the target

- Find the last production release (the one on `:latest`), the newest pre-release on `main`, and each app's newest tag.
- Check that the new versions don't exist yet: the `vX.Y.0` tags and familyfi's `release/X.Y` branch, FamilyFi Me's `v1.Y.0` tag, and both apps' versions in every store.
- Check familyfi's "production branches" ruleset has **Do not require status checks on creation** on ([operations](../../../docs/operations.md#production-lines)). If it's off, ask the operator to turn it on and carry on with what doesn't need the branch.
- List what's in the release: every pull request merged in each repository since the last production release, and that line's pre-release notes.
- List what's held for it: website pull requests and wiki changes waiting for a production release, and deprecations due on this line.

## 2. Freeze and test

1. Pick the release commit: `main`'s head with every check green, unless the operator names one.
2. Re-pin `vendor/familyfi` in both apps' `main` to exactly that commit (their re-pin skill). If an app's `main` already needs a newer familyfi, pick a later release commit instead.
3. Run familyfi's full suite as [testing](../../../docs/testing.md) lists it, including `db-upgrade` from the last production release.
4. Upgrade a seeded server from the last production image to the release commit. Check it keeps the household and its pairings, and that an app from the last production release still signs in or is told to update.
5. In each app, run the checks its validate-change skill selects, its release build check, and its smoke flows where an emulator runs. Run the Home Assistant integration's tests against the release commit.
6. Ask the operator whether anyone checked a block on a real gateway since the last production release. The notes say so either way ([what no test proves](../../../docs/testing.md#what-no-test-proves)).
7. Fix failures on `main` through normal pull requests. A fix moves the release commit, so repeat steps 2 to 5 for what it touched. Take anything you can't fix to the operator in the review.

## 3. Prepare the copy and video

- **Server notes** covering everything since the last production release, and **What's New** for each app and store, in the [notes format](notes.md) for a line's first release.
- **Store listings:** update the listing text and screenshots wherever what they show changed. Screenshots come from the seed household.
- **Home Assistant:** the app's changelog entry and, if the integration changed, its notes. Show them in the review only. The app's version moves after promotion, and raising the integration's version publishes it.
- **Website, wiki and README:** the held changes, plus pages for what's new on this line, including the upgrade steps.
- **Release video:** 30 to 60 seconds on the best new features of both apps, made as familyfi-mobile's release skill describes. Recut the App Store previews only if a new feature changes what they show.
- **Announcement drafts** for the places the project announces releases. The operator posts them.

Open pull requests for the copy, and keep the wiki pages on a branch of the wiki repository.

## 4. Operator review

Send one message linking the notes, every What's New, the website, wiki and README changes and the video. Include the test results, anything you couldn't check, and the full list the [rules](SKILL.md#rules-for-both) ask for: the tags, the demo deploy, the testing uploads, each store submission (Google Play and Amazon uploads by hand included), the promotion, the store releases, Home Assistant's version, and the video and preview uploads. Revise and show it again until the operator approves the copy and names what to ship. Then tell them the README and store-listing pull requests are ready to merge.

## 5. Cut, tag and submit

1. Create `release/X.Y` in familyfi from the release commit through the API ([operations](../../../docs/operations.md#production-lines)).
2. Open two version pull requests, setting `package.json`, OpenAPI `info.version`, `API_VERSION` and `MCP_VERSION`: one to X.Y.0 into `release/X.Y`, and one to X.Y+1.0 into `main`.
3. Once **both** have merged, create `vX.Y.0` on `release/X.Y`'s head as a **Pre-release** with the approved notes. A tag while `main` still names the old line makes the Release workflow open a stray version bump. Wait for the workflow to build the image and add the image line. If a job fails, fix it and re-run the failed jobs.
4. Run getfamilyfi.com's Demo image workflow with `vX.Y.0`, and check the demo's health reports X.Y.0 and both apps pair with it. App Review uses the demo. Its weekly run builds the newest *promoted* release, so check the demo again after each Monday until promotion and run the workflow again with `vX.Y.0` if it moved.
5. Tag the FamilyFi app `vX.Y.0` and FamilyFi Me `v1.Y.0` on the newest commit of their `main` whose `vendor/familyfi` is still the release commit. Leave any later re-pin where it is. The FamilyFi app's Release workflow uploads it to TestFlight and, while `PLAY_UPLOAD` is on, to Google Play testing (otherwise upload its App Bundles from the GitHub Release by hand). FamilyFi Me's uploads its iPhone and Apple TV apps to TestFlight and, the same way, its phone and Google TV App Bundles to Google Play testing, and attaches every Android build to its GitHub Release; its Fire TV APK goes to Amazon by hand. Install both apps from TestFlight and pair them with the demo.
6. Submit each app to all of its stores, with the approved text, set to **release by hand**: the FamilyFi app to the App Store and Google Play, FamilyFi Me to the App Store, Google Play and the Amazon Appstore.
   - **App Store:** each app's builds (the FamilyFi app's iPhone, iPad and Watch; FamilyFi Me's iPhone, iPad, Watch and Apple TV), with App Review notes for the demo.
   - **Google Play:** each app, phone and Wear OS or TV, from testing to production, held with Managed publishing. If you can't turn Managed publishing on, ask the operator once, naming the setting. If production isn't open to the app yet, leave it in testing and say so.
   - **Amazon Appstore:** FamilyFi Me's Fire TV APK from its release, in a new Fire OS release. A first submission also needs its listing, screenshots and Live App Testing.

   Watch each review. Fix and resubmit a rejection.

## 6. Promote and release

Promoting raises the API floors (`x-min-*`) for every household on `:latest`, so promoting before the stores approve the new apps would lock families out of the apps they have.

1. Once every store where an app is already live has approved its new version, mark `vX.Y.0` as Latest. Check that `promote.yml` moved `:latest` and `:X.Y` to the digest in the notes, and that the demo still reports X.Y.0.
2. Release the approved apps in every store.
3. **Home Assistant:** promotion opens the app's version pull request. Tell the operator when it is ready to merge; Home Assistant offers the update once they do. If that job fails, run the App workflow by hand with the tag and digest, and open the version change yourself as that repository's rules allow.
4. Tell the operator the website pull requests and the wiki branch are ready to go live.
5. Upload the approved video to the FamilyFi YouTube channel, labelled when the voice is synthetic, along with any recut App Store previews.
6. Watch the new builds' crash issues for the first days.

## 7. Report

Report as the [rules](SKILL.md#rules-for-both) say, with the announcement drafts attached.
