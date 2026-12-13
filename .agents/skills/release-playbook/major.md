# Major release: a new production line

The pre-release line on `main` becomes the next production line. The examples use 2.3 becoming 2.4.0; FamilyFi Me's matching line is 1.4.0, and the FamilyFi app's is 2.4.0. Read the [playbook's rules](SKILL.md#rules-for-both) first.

## 1. Establish the target

1. Read the latest release of each repository and line: the last production release (`:latest`, for example v2.2.7), the newest pre-release on `main` (v2.3.6), and FamilyFi app's and FamilyFi Me's newest tags. The new line is the next even minor after `main`'s; stop and ask if the request names another.
2. Check that no `v2.4.0` tag, release or `release/2.4` branch exists in familyfi, familyfi-mobile or FamilyFi Me, and no 2.4 version in App Store Connect or the Play Console.
3. Check familyfi's "production branches" ruleset has **Do not require status checks on creation** on (`do_not_enforce_on_create`); without it nobody can create `release/2.4` ([operations](../../../docs/operations.md#production-lines)). If it is off, ask the operator to turn it on, naming the setting, and continue with the steps that don't need the branch.
4. List what is in the release: every pull request merged into each repository since the last production release, and every pre-release's notes on the line (2.3.0 to 2.3.6). This list feeds every set of notes below.
5. List what is held for this release: getfamilyfi.com pull requests and wiki changes waiting for the next production release, deprecations whose `x-removed-in` falls on the new line, and anything the project's notes say waits for it.

## 2. Freeze and test

1. Pick the release commit: `main`'s head with every check green, or the commit the operator names.
2. **Freeze the apps' pins:** move `vendor/familyfi` in FamilyFi and FamilyFi Me `main` to exactly the release commit (their re-pin skill). The apps are tagged on `main` with the pin on familyfi `main`, so this is the only way their store builds carry the server they ship with. If an app's `main` already needs newer familyfi than the release commit, pick a later release commit rather than moving the pin back.
3. **Regression run on familyfi:** the full suite through `scripts/test.py` (every layer, `check audit lint typecheck api catalog db-drift db-upgrade`), as [testing](../../../docs/testing.md) lists. `db-upgrade` must upgrade a filled database from the last production release.
4. **Upgrade test:** run the last production image with the seed household, then switch it to the release commit's image, and check it starts, keeps the household and its pairings, and that a paired app from the last production release still signs in (`x-min-app`, `x-min-me` and `x-min-app-watch` leave it working, or the notes say it must update).
5. **The apps:** each repository's validate-change checks, the release build check (`scripts/release.sh --unsigned --no-upload`, with `--apple-tv` and `--google-tv` for FamilyFi Me), and the Maestro smoke flows (`scripts/e2e.sh`) on iPhone and Android against familyfi-mobile's dev server, where an emulator runs.
6. **Home Assistant:** the integration's tests against the release commit's API.
7. **A real gateway:** nothing in CI proves a block holds ([what no test proves](../../../docs/testing.md#what-no-test-proves)). Ask the operator whether a block was checked on a real gateway since the last production release; the notes say so either way.
8. Fix what fails on `main` through normal pull requests before cutting the branch. A fix changes the release commit, so freeze the apps' pins again (step 2) and re-run what the fix touches. A failure you can't fix goes to the operator in the review, not around it.

## 3. Prepare the release (pull requests only)

1. **Release notes, server:** one set for everything since the last production release, for parents, per the [voice guide](../../../docs/voice.md): what's new first, then changes, an "Updating from 2.2" section (anything a household must do, such as a new port or re-pairing), the real-gateway line, and removals. No image line.
2. **What's New, apps:** FamilyFi in familyfi-mobile's store listings (App Store up to 4,000 characters; Play up to 500), FamilyFi Me in its store listings (App Store, and Amazon for the TV app). Update the listings' descriptions, screenshots and Watch or TV screenshots when what they show changed. Screenshots come from the seed household.
3. **Home Assistant:** the app's changelog entry, as the App workflow writes it, and the integration's notes when it changed. Show them in the review only: the app's version moves only after promotion (step 5.9), and raising the integration's version on `main` publishes it.
4. **Website and wiki:** the held site pull requests, plus pages for features new on this line (setup steps, feature list, FamilyFi Me, Home Assistant, install ports), and wiki pages for what changed, including the upgrade steps. The README's feature list in familyfi.
5. **Release video:** a 30 to 60 second customer video of the most exciting features on this line, from both apps, made as familyfi-mobile's release skill says (release builds on simulators, seed household, captions, narration). App Store preview videos are recut only when a new feature changes what they show, in the full-frame style the App Store accepted.
6. **Announcement drafts** for the places the project announces releases. "Source-available", never "open source". The operator posts them.
7. Open the copy pull requests (website, README, store listings) without auto-merge, and keep the wiki pages on a branch of the wiki repository. After the operator approves the copy in section 4, turn auto-merge on for the README and store listings; the website waits for the release.

## 4. Operator review

Send one message with links: the release notes, each What's New, the site and wiki changes, the video, the test results with anything not checked, and the list of steps in section 5 with every tag and store named. Fix what the operator asks and show it again; ship once they approve the copy and the video.

## 5. Ship (in this order)

1. **Cut the branch:** create `release/2.4` in familyfi from the release commit through the API (`gh api -X POST repos/nickberardi/familyfi/git/refs …`).
2. **Version pull requests:** into `release/2.4`, set `package.json`, OpenAPI `info.version`, `API_VERSION` and `MCP_VERSION` to 2.4.0; into `main`, set them to 2.5.0. Auto-merge both, or tell the operator they are ready when it won't arm.
The server is promoted only once the stores have approved the apps. A promoted server raises `x-min-app` for every household on `:latest` at once, so promoting it while the new apps wait in review would lock families out of the FamilyFi app they have ([familyfi-mobile's submission guide](https://github.com/nickberardi/familyfi-mobile/blob/main/store/submission.md)).

3. **Tag the server,** once both version pull requests have merged (a tag while `main` still says 2.3 makes the Release workflow open a stray version bump on `main`): v2.4.0 on `release/2.4`'s merged commit, created as a **Pre-release** with the approved notes. Wait for the Release workflow (its checks report as `ci / …`) to build both architectures and add the image line. If a job fails, fix it and re-run the failed jobs.
4. **Demo:** run getfamilyfi.com's Demo image workflow with `v2.4.0` (it accepts a pre-release), then check `https://demo.getfamilyfi.com/api/v1/health` reports 2.4.0 and both apps pair with it. App Review uses the demo. The workflow's weekly Monday run builds the newest promoted release when it isn't built yet, so check the demo's health after each Monday until step 7 and run the workflow again with `v2.4.0` if it moved.
5. **App builds:** tag FamilyFi v2.4.0 and FamilyFi Me v1.4.0 on the newest commit of each app's `main` whose `vendor/familyfi` still equals the release commit (normally the freeze re-pin's merge; another session's later re-pin is left where it is). The apps' release checks accept any commit on `main`. Their Release workflows upload to TestFlight and Play closed testing and attach the Android TV builds. Install both from TestFlight and pair them with the demo.
6. **Submit to the stores**, using the approved text, each set to be released by hand rather than on approval:
   - **Apple:** FamilyFi (iPhone, iPad, Watch) and FamilyFi Me (iPhone, iPad, Watch, Apple TV), through the App Store Connect API: new version, build, What's New, screenshots that changed, App Review notes for the demo, **Manually release this version**.
   - **Google Play:** FamilyFi phone and Wear OS from closed testing to production, held for release by hand. That needs Managed publishing on in the Play Console; if the session can't turn it on, ask the operator once, naming that setting, before submitting. When the Play Console still keeps production locked (a new account's testers requirement), leave it on closed testing and say so in the report. FamilyFi Me on Google TV once its Play listing is complete.
   - **Amazon:** FamilyFi Me's Fire TV APK from the v1.4.0 release in a new Fire OS release, with the What's New text, submitted for review. If the app isn't live on Amazon yet, this is its first submission: complete the listing, Fire TV screenshots and Live App Testing first, as FamilyFi Me's Amazon listing says.
   Watch each review; fix and resubmit a rejection.
7. **Promote, once every store where an app is already live has approved its new version** (the App Store for both apps; Play production once FamilyFi is live there): change v2.4.0 from Pre-release to Latest. Check `promote.yml` moved `:latest` and `:2.4` to the digest the notes name, and the demo's health still reports 2.4.0.
8. **Release the apps** right after: in App Store Connect, Play and Amazon, wherever they were approved.
9. **Home Assistant app:** promote's `home-assistant` job opens the app's version pull request. When it fails (`RELEASE_PR_TOKEN` missing), run the App workflow by hand with the tag and digest and open the version change (`config.yaml` version and changelog) by hand, as that repository's rules allow, with auto-merge.
10. **Website and wiki:** tell the operator the approved website pull requests and wiki branch are ready to go live.
11. **Video:** upload the approved video to the FamilyFi YouTube channel, labelled as AI-narrated when the voice is synthetic, and the recut App Store previews with the new version.
12. **Follow through:** watch the crash issues for the new builds for the first days.

## 6. Report

Per the [playbook's rules](SKILL.md#rules-for-both). Add the announcement drafts for the operator to post, and a production branch for each app only when a fix needs one (cut from the app's v2.4.0 tag, [minor.md](minor.md)).
