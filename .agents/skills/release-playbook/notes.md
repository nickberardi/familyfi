# Release notes format

The operator likes how the v2.2.7 release notes on GitHub and the apps' 2.2 store "What's New" read: the 2.2 text in familyfi-mobile `store/app-store.md` and `store/play.md`, and FamilyFi Me `store/app-store.md` (in their git history once a later release replaces it). Read them before writing, and keep that shape for every release, so households read each one the same way. The shape below is a default, not a template to fill in: leave out what a release doesn't need, and adapt it when a release calls for something else. Write for the people using each app, per the [voice guide](../../../docs/voice.md).

## Server release notes (GitHub)

- **Lead with the outcome.** Each item is a bullet that opens with a bold sentence saying what a household gets or what works again ("**Searching for an app or category works again.**"). Then a sentence or two on what changed, or what went wrong and what happens now. Thank a reporter by their GitHub handle when they helped.
- **Say what to update.** Close with a line saying whether the apps need an update, or which ones.
- **Say what happened on the gateway.** Say whether how FamilyFi writes gateway policies changed, and whether anyone checked a block on a real gateway since the last release ([operations](../../../docs/operations.md#releases)).
- **A line's first release** opens with a short paragraph: what it carries and which app versions go with it. It groups items under `## Updating from <last production line>` (what comes across, then anything a household must do), `## New`, `## Improved`, and `## On your gateway`.
- **A patch** puts its own `## X.Y.Z` section on top, with earlier patches below, newest first. After them, write "If this is your first update to X.Y, here is everything X.Y brings:", then the line's first notes in full.
- The Release workflow adds the `Image:` line. Never write or copy one.

## Store "What's New"

Write these from the server notes, keeping only what that app shows, most exciting first. Save each one in the app's listing sheet with a note on which release notes it came from.

- **App Store:** a plain-text list of `•` bullets of one or two short sentences each. The FamilyFi app speaks to the parent. FamilyFi Me speaks to the person using it, neutrally, since an adult can use it too. End with the line saying which features need FamilyFi X.Y at home, when any do.
- **Google Play:** the same items as one paragraph within 500 characters, opening with "FamilyFi X.Y." and ending with the same line.
- **Amazon Appstore** (FamilyFi Me's TV app): only what changed on the TV, in the shape its listing takes.
