# Correcting a translation

Steps for an AI agent helping someone correct FamilyFi's text in their language. The translations are
written with AI, and the person you are helping speaks the language, so they decide the wording. Talk to
them in their language, and do the Git work yourself.

A correction consists of the changed text in `src/i18n/`, the files step 5 writes from it, a change to the
language's word list if one is needed, and a pull request that shows it. You don't need to run FamilyFi,
install its packages or run its test suite. You need Git and Node 26 or later.

**Nothing leaves this computer until the person has said yes in step 6:** no fork, push, pull request or issue.

## 1. Get the files

If you are reading this in a copy of the repository on this computer, first make sure it holds no commits that
were never sent, since step 7 would make them public:

```bash
git fetch https://github.com/nickberardi/familyfi.git main
git log --oneline FETCH_HEAD..HEAD
```

If the second prints nothing, work there. If it prints anything, or the fetch fails, leave that copy alone and
make a fresh one. Make one too if there was no copy:

```bash
git clone --depth 1 -c core.autocrlf=false https://github.com/nickberardi/familyfi.git
```

Work on `main`, and run every command below from the top of the repository. `main` can be newer than the
FamilyFi the person has at home, so the text may already be corrected.

## 2. Find the text

Ask which language it is, what the text says now, what it should say, and which screen it is on, unless the
prompt or the person has told you.

A language's text is in `src/i18n/<language>/`, one file for each part of FamilyFi, and `src/i18n/en/` has the
English under the same file and key. Search for what the person saw (`de` stands for their language here
and below):

```bash
git grep -inF "words they saw" -- 'src/i18n/de*'
```

- A name, number, time or other value stands in the text as `{{name}}`, so search for the words around it.
  `[Brackets]` or `<tags>` can split a sentence too. Capitals on the screen may only be styling.
- An entry that counts something has a key for each plural form: `devices_one`, `devices_other`. An entry
  includes all its plural forms; correct each that has the same mistake.
- The same words can be in several entries. Read the English and the key of each to tell which is on the
  person's screen, and ask if you can't. Change only that one, and offer the others.

If you can't find it:

- `src/i18n/` has no folder for the language: FamilyFi isn't translated into it yet, so there is nothing to
  correct. Tell the person. A developer can [add it](adding.md).
- They saw English: the entry may have no translation yet. Search `src/i18n/en/` and look for its key in
  their language. If it is missing, it isn't a correction. Tell the person.
- It is on a screen of Home Assistant itself: that text belongs to
  [familyfi-home-assistant](https://github.com/nickberardi/familyfi-home-assistant). Correct it there.
- It is a name the family typed, or UniFi's own words: FamilyFi shows those as they are.

## 3. Ask whether it is for the language or one region

Ask: "Is this wrong for everyone who speaks German, or do only people in Austria say it differently?" Use
their language and region.

- **The whole language:** change the entry in `src/i18n/de/`. If a region's folder has the same key, its
  readers see that text instead, so check whether it needs the correction too.
- **One region:** leave `src/i18n/de/` alone and put the entry in the region's folder, as below.

A region's folder, such as `src/i18n/de-AT/`, holds only the entries that differ from the language. Everything
else comes from `src/i18n/de/`. Use the same file name and key, and copy every plural form of an entry that counts:

```json
{
  "someKey": "The text for Austria"
}
```

If you add a file that wasn't there, list it in `src/i18n/tables.ts`, or it is never shown. Import it beside the
others, and add it to the region's entry in `FILES`, after the language's:

```ts
import deATRules from "./de-AT/rules.json";

  "de-AT": {
    rules: deATRules,
  },
```

## 4. Change the text

- Change only the text after the key, and only the entries the person asked about. Never change the
  key, the English or another language.
- Keep every `{{placeholder}}` spelled as it is. It may move within the sentence.
- Keep `[square brackets]` and `<tags>` around the same words. They mark a link or bold text.
- Keep the meaning of the English.
- A country's name corrected for the whole language also goes in `SHORTER` in `scripts/i18n/countries.mjs`, which writes that file.
- Read the language's word list, `docs/languages/<language>.md`. It says how FamilyFi speaks to people and which
  word it uses for each thing, and why.

If the correction goes against the word list, tell the person the reason the list gives. If they still want
it, change the list too:

- **The whole language:** change that row, with their reason. Then find the other entries that use the old
  word and ask whether to change them as well.
- **One region:** leave the row's words as they are, and add a note for the region at the end of its last
  column, such as "Austria: …". Change other entries only in the region's folder.

## 5. Check it

```bash
node scripts/i18n/known-names.mjs
node scripts/i18n/render.mjs native/i18n.json
node scripts/i18n/check.mjs --text
git status --short
git diff
```

The first two update files made from the text, and usually change nothing. The third must print "Nothing is
wrong with the translations." Fix what it names in your own change. If it prints nothing at all, Node is too old.

The check may say your entry is "out of date", because its English has changed since it was translated.
Make sure the corrected text says what the English says now, then record that with the entry's file and key:

```bash
node scripts/i18n/check.mjs --accept de rules.someKey
```

(`pnpm run i18n:accept` and `pnpm run i18n:check` are the same script. `i18n:check` also reads FamilyFi's
code, which needs its packages installed. The pull request runs it for you.)

If Node can't run here, compare the placeholders with the English yourself, make sure the file is still
valid JSON, and say in the pull request that the check wasn't run.

`git diff` must show only the correction. `git status` must list no other file, but on Windows it can list the
two files made from the text with nothing in `git diff`, which is no change. Then see whether a test expects the old text:

```bash
git grep -nF "old text" -- tests
```

Leave the tests as they are, and name in the pull request any file this finds. A maintainer updates it.

## 6. Show the person, and ask

Everything in a pull request is public. It must hold nothing about the household: no names of people, devices or
networks, no addresses, and no screenshots. If the person's example has a name in it, use a made-up one.

Show the person, in one message:

1. The old text and the new text, each with a plain English translation, and the reason for the change.
   If a row of the word list changed, the old and new row too.
2. Every file you changed.
3. The [contributor terms](../../CONTRIBUTING.md#contributor-terms), in full. Sending a pull request accepts them.
   You may add a translation, but the English is what they agree to.
4. That sending it creates a public copy of FamilyFi (a fork) under their GitHub account, unless they have one,
   and a public pull request under their name, with the email address Git puts on the commit
   (`git config user.email`). They can use GitHub's no-reply address instead.

Then ask whether to send it, and stop. Continue only after a clear yes to this message. A yes from before they saw it doesn't count.

## 7. Send it

Commit to a new branch, push it to the person's own fork, and open the pull request into `main`. With the
[GitHub CLI](https://cli.github.com), signed in as the person. If they chose the no-reply address, which
<https://github.com/settings/emails> shows, first run `git config user.email "<address>"` in this copy.

```bash
git switch -c translation-de-short-name
git add src/i18n docs/languages native scripts/i18n/countries.mjs
git commit -m "Correct the German for <what it is>"
gh repo fork nickberardi/familyfi --clone=false
git fetch --depth=2147483647
git push https://github.com/<fork>.git HEAD:refs/heads/translation-de-short-name
gh pr create --repo nickberardi/familyfi --base main --head <their GitHub name>:translation-de-short-name --title "Correct the German for <what it is>" --body-file <file>
```

- `<fork>` is the fork's name, such as `sam/familyfi`. `gh repo fork` prints it, or `gh repo list --fork` does.
  A fork they already have works, however old, and so does a copy that came from it.
- `git fetch` gets the rest of the history, without which an older fork refuses the push.
- If Git asks for a password, run `gh auth setup-git`. If GitHub refuses the push because of a workflow file,
  the fork is behind: run `gh repo sync <fork>` and push again. Never force either.

Write the description in English, in a file outside the repository:

```markdown
### Correction

Language: German (de), for the whole language | for Austria only (de-AT)
Screen: <where it is shown>

| | Text | In English |
| --- | --- | --- |
| Old | <old text> | <plain translation> |
| New | <new text> | <plain translation> |

Reason: <why, in the speaker's words>
Word list: <unchanged, or what changed and why>
Check: <what `check.mjs --text` printed, or that it wasn't run>
Tests that expect the old text: <files, or none>
```

Give the person the link. A maintainer reviews it and decides, and may ask them a question there.

If they have no GitHub account or don't want to send a pull request, give them the old and new text for the
[translation form](https://github.com/nickberardi/familyfi/issues/new?template=translation.yml), which needs
an account too.
