# Release notes format

Every release's notes follow the same shape, so a household reads them the same way each time. Write for parents, per the [voice guide](../../../docs/voice.md). Before writing, read the last production release's notes on GitHub and the "What's New" in each app's store listing sheet (familyfi-mobile `store/app-store.md` and `store/play.md`, FamilyFi Me `store/app-store.md`), and match them. This is a default shape, not a template: leave out what a release doesn't need.

## Server release notes (GitHub)

**A production line's first release (X.Y.0)** opens with a short paragraph: it is the first full release since the last production line, it carries that pre-release line, and which app versions to update alongside it (older apps keep working until then). Then come these sections, leaving out any that would be empty:

- `## Updating from <last production line>`: first, what comes across unchanged. Then one bullet for each thing a household must do or will notice, each opening with a bold instruction ("**Docker: add port 7003.**") followed by why and how.
- `## New`: one bullet per feature, each opening with its bold name ("**More than one house.**") followed by what it does for the family.
- `## Improved`: bullets with a bold lead for the notable changes, then plain short bullets for small ones (plainer wording, dependency updates).
- `## On your gateway`: what changes in the policies FamilyFi writes, or that nothing does, and whether a block was checked on a real gateway.

**A patch (X.Y.Z)** puts its own section, `## X.Y.Z`, on top. Below it go the earlier patches' sections, newest first.

- Each fix is a bullet that opens with the outcome in bold ("**Searching for an app or category works again.**"), then says what went wrong and what happens now.
- Thank a reporter by their GitHub handle when they helped find the cause.
- Each patch section closes with one line saying what the fix changes: the server only, so the apps need no update, or which apps to update. Add whether anything about how FamilyFi writes gateway policies changed, and whether a block was checked on a real gateway since the last release.

After the patch sections, write "If this is your first update to X.Y, here is everything X.Y brings:", then a `---` rule, then the X.Y.0 notes in full.

The Release workflow adds the `Image:` line at the end. Never write or copy one.

## Store "What's New"

Write these from the server notes, keeping only what that app shows, most exciting first. Store each one in the app's listing sheet with a line naming the release notes it came from.

- **App Store** (FamilyFi and FamilyFi Me): a plain-text block of `•` bullets, one or two short sentences each, addressed to the parent ("your child") in the FamilyFi app and, in FamilyFi Me, to the person using it, neutrally, since an adult can use it too. End with "Some of these need FamilyFi X.Y on your home server." (FamilyFi Me: "at home").
- **Google Play**: one paragraph within 500 characters. Open with "FamilyFi X.Y.", follow with short sentences in the same order as the App Store bullets, and end with the same "need FamilyFi X.Y at home" line.
- **Amazon Appstore** (FamilyFi Me's TV app): the Play paragraph, keeping only what changed on the TV.
- **A patch**: the same shapes with only the fixes the app shows. Leave out the "need FamilyFi" line when the fix is in the app alone.
