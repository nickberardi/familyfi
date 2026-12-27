#!/usr/bin/env node
/**
 * Check that the translations in `src/i18n` are complete and current, that `known-names.json` there
 * has every language's names, and that no other file holds text of its own.
 *
 *   node scripts/i18n/check.mjs     print each problem and fail if there is one
 *   node scripts/i18n/check.mjs --text
 *                                   the same for `src/i18n` alone, saying so when all is well: it needs
 *                                   nothing installed, for someone correcting a translation
 *   node scripts/i18n/check.mjs --accept <language> [<key>...]
 *                                   record the current English as what that language's text was made
 *                                   from, for the keys named (`waits.off`) or, with none, for all
 *   node scripts/i18n/check.mjs --root <app folder>
 *                                   fail on text in an app's own code; an app runs this from
 *                                   `vendor/familyfi`, and its text is this repository's
 *
 * `src/i18n/fingerprints.json` holds that record: a hash of each English entry, and in `behind` the
 * translations made from earlier English, by language. So a change to the English shows which
 * translations need another look. A region's files have no record: they hold only what differs from
 * their language. `scripts/i18n/not-shown.json`, here and in an app, lists the files whose text no
 * one but a developer reads. `literals.mjs` says what counts as text.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { knownNameProblems } from "./known-names.mjs";
import { literalText } from "./literals.mjs";
import { GENERATED } from "./render.mjs";
import { entriesOf, LANGUAGES, readJson, readText, regionsOf, valueNames } from "./text.mjs";

/** The entries written for a developer, such as a call's missing field or a malformed DNS answer. They stay in English, which every language falls back to. */
const ENGLISH_ONLY = "scripts/i18n/english-only.json";
const englishOnly = (text) => {
  const list = path.join(text, "../..", ENGLISH_ONLY);
  return fs.existsSync(list) ? readJson(list) : [];
};

/** The names i18next's `t` reads as its own options (`TOptionsBase`); `count` is meant to be one. */
const OPTIONS = new Set(
  `context fallbackLng interpolation joinArrays keyPrefix keySeparator lng lngs ns nsSeparator ordinal postProcess
  replace returnDetails returnObjects skipInterpolation`.split(/\s+/),
);

const ROOT = path.resolve(import.meta.dirname, "../..");

const isBlank = ([, value]) => !value.trim();

const readEnglish = (text) => entriesOf(Object.fromEntries(readText(text, "en")));

/** A language's entries by `area.key`. A blank is no entry: nobody wrote it yet. */
function readEntries(text, language) {
  return entriesOf(Object.fromEntries(readText(text, language).filter((each) => !isBlank(each))));
}

function blankProblems(text, language, fix) {
  return readText(text, language).filter(isBlank).map(([key]) => `${language} ${key}: blank; ${fix}`);
}

const areaOf = (key) => key.slice(0, key.indexOf("."));
const formKey = (key, form) => (form === "text" ? key : `${key}_${form}`);
const braced = (names) => names.map((name) => `{{${name}}}`).join(", ");

/** Every plural form a language has: French, Spanish and Italian have one for millions. */
function pluralForms(language) {
  return new Set(new Intl.PluralRules(language).resolvedOptions().pluralCategories);
}

function fingerprint(forms) {
  const sorted = Object.entries(forms).sort(([a], [b]) => (a < b ? -1 : 1));
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex").slice(0, 8);
}

const recordFile = (text) => path.join(text, "fingerprints.json");

/** The English on record, `{ english: { key: hash }, behind: { language: [key] } }`. */
const readRecord = (text) => ({ english: {}, behind: {}, ...(fs.existsSync(recordFile(text)) ? readJson(recordFile(text)) : {}) });

/** The English entries whose placeholders `t` would take for its options and not show; the other languages follow them. */
function optionProblems(english) {
  return [...english].flatMap(([key, forms]) => {
    const names = [...new Set(Object.values(forms).flatMap(valueNames))].filter((name) => OPTIONS.has(name) || name.startsWith("defaultValue"));
    return names.length ? [`en ${key}: placeholder ${braced(names)} is an option of i18next's t(); give it another name in every language`] : [];
  });
}

/** What is wrong with the entries a language or region has, whatever it lacks. */
function entryProblems(language, entries, english) {
  return [...entries].flatMap(([key, forms]) => {
    const source = english.get(key);
    const names = new Set(source && Object.values(source).flatMap(valueNames));
    return Object.entries(forms).flatMap((each) => {
      const [form, value] = each;
      const where = `${language} ${formKey(key, form)}`;
      // An entry is either plain or a count in every language.
      if (!source || "text" in source !== (form === "text")) return [`${where}: not in English; remove it, or correct its key`];
      // A blank is reported as such, or as missing.
      if (isBlank(each)) return [];
      const used = valueNames(value);
      const unknown = used.filter((name) => !names.has(name));
      const lost = [...names].filter((name) => !used.includes(name));
      return [
        ...(lost.length ? [`${where}: placeholder ${braced(lost)} is missing from "${value}"`] : []),
        ...(unknown.length ? [`${where}: placeholder ${braced(unknown)} is not in the English`] : []),
      ];
    });
  });
}

/** What a language lacks: entries, and plural forms of those it has. */
function missingProblems({ tag, status }, entries, english) {
  const needed = pluralForms(tag);
  const begun = new Set([...entries.keys()].map(areaOf));
  return [...english].flatMap(([key, source]) => {
    const forms = entries.get(key);
    // A draft is translated an area at a time.
    if (!forms) return status === "released" || begun.has(areaOf(key)) ? [`${tag} ${key}: missing; add its translation of ${quoted(source)}`] : [];
    if ("text" in source) return "text" in forms ? [] : [`${tag} ${key}: missing; add its translation of ${quoted(source)}`];
    return [...needed].filter((form) => !(form in forms)).map((form) => `${tag} ${key}: plural form "${form}" is missing; add ${formKey(key, form)}`);
  });
}

const quoted = (forms) => Object.values(forms).map((value) => `"${value}"`).join(" / ");

/** The regions of a language with their own text for each key, by key. No record is kept of theirs. */
function overrides(tag, text) {
  const regions = regionsOf(tag, text).map((region) => ({ region, entries: readEntries(text, region) }));
  return (key) => regions.filter(({ entries }) => entries.has(key)).map(({ region }) => region).join(", ");
}

function staleProblems(tag, entries, english, text) {
  const record = readRecord(text);
  const behind = new Set(record.behind[tag]);
  const regionsWith = overrides(tag, text);
  return [...entries.keys()].flatMap((key) => {
    const source = english.get(key);
    if (!source || (record.english[key] === fingerprint(source) && !behind.has(key))) return [];
    const why = record.english[key] ? "out of date; its English is now" : "no record of the English it was made from, which is now";
    const regions = regionsWith(key);
    const update = regions ? `Update the translation, and its own text in ${regions},` : "Update the translation";
    return [`${tag} ${key}: ${why} ${quoted(source)}. ${update} if it needs it, then run node scripts/i18n/check.mjs --accept ${tag} ${key}`];
  });
}

/** Where text would be, in this repository or an app. */
const CODE_FOLDERS = ["src", "native", "modules", "targets"];
/** The files whose text only a developer reads, or which only looks like text, by their paths under the root. */
const NOT_SHOWN = "scripts/i18n/not-shown.json";

/** The code files under `folder`. One linked in from elsewhere is checked where it is. */
function codeFiles(root, folder) {
  return fs.readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const name = `${folder}/${entry.name}`;
    if (entry.isDirectory()) return ["build", "node_modules"].includes(entry.name) ? [] : codeFiles(root, name);
    return entry.isFile() && /\.(tsx?|swift|kt)$/.test(name) && !name.endsWith(".d.ts") ? [name] : [];
  });
}

/** Text written in the code under `root`. */
function literalProblems(root, folder = "familyfi's src/i18n") {
  const list = path.join(root, NOT_SHOWN);
  const notShown = new Set(fs.existsSync(list) ? readJson(list) : []);
  const gone = [...notShown].filter((name) => !fs.existsSync(path.join(root, name)));
  const files = CODE_FOLDERS.filter((name) => fs.existsSync(path.join(root, name))).flatMap((name) => codeFiles(root, name)).sort();
  return [
    ...gone.map((name) => `${name}: not found; correct or remove it in ${NOT_SHOWN}`),
    ...files.filter((name) => !notShown.has(name)).flatMap((name) => {
      const source = fs.readFileSync(path.join(root, name), "utf8");
      if (source.startsWith(GENERATED)) return [];
      return literalText(name, source).map(({ line, text }) => `${name}:${line}: literal text "${text}"; move it to ${folder} and read it from there`);
    }),
  ];
}

export { literalText };

/** What is wrong in `src/i18n` under `root`, a line each; empty when all is well. */
export function textProblems(root, languages = LANGUAGES) {
  const text = path.join(root, "src/i18n");
  const all = readEnglish(text);
  const untranslated = englishOnly(text);
  const english = new Map([...all].filter(([key]) => !untranslated.includes(key)));
  return [
    ...blankProblems(text, "en", "write its text"),
    ...optionProblems(all),
    ...untranslated.filter((key) => !all.has(key)).map((key) => `${key}: not in English; remove it from ${ENGLISH_ONLY}`),
    ...knownNameProblems(root),
    ...languages.flatMap((language) => {
      const { tag } = language;
      // Blanks included, so that one for a key English lacks is named.
      const written = tag === "en" ? english : entriesOf(Object.fromEntries(readText(text, tag)));
      const entries = tag === "en" ? english : readEntries(text, tag);
      return [
        ...missingProblems(language, entries, english),
        ...entryProblems(tag, written, english),
        ...(tag === "en" ? [] : staleProblems(tag, entries, english, text)),
        ...regionsOf(tag, text).flatMap((region) => [
          ...blankProblems(text, region, `remove it, so that the ${tag} text is used`),
          ...entryProblems(region, readEntries(text, region), english),
        ]),
      ];
    }),
  ];
}

/** What is wrong with the text under `root`, that written in the code included. */
export function problems(root, languages = LANGUAGES) {
  return [...textProblems(root, languages), ...literalProblems(root, "src/i18n")];
}

/**
 * Record the current English for the entries `language` has: those `named`, or all of them. Returns
 * the keys whose record changed. The other languages' translations of an entry whose English changed
 * are then behind.
 */
export function accept(root, language, named = [], languages = LANGUAGES) {
  const translated = languages.map(({ tag }) => tag).filter((tag) => tag !== "en");
  if (!translated.includes(language)) throw new Error(`${language} is not a translated language; choose from: ${translated.join(", ")}`);
  const text = path.join(root, "src/i18n");
  // Every file is read before the record is written, so a malformed one leaves it as it was.
  for (const file of fs.readdirSync(text, { recursive: true })) if (file.endsWith(".json")) readJson(path.join(text, file));
  const english = readEnglish(text);
  const entries = readEntries(text, language);
  const refused = named.flatMap((key) => {
    const stem = key.replace(/_(zero|one|two|few|many|other)$/, "");
    if (!english.has(key) && english.has(stem)) return [`${key} is one plural form; name ${stem}`];
    if (!english.has(key)) return [`${key} is not in English`];
    return entries.has(key) ? [] : [`${key} has no ${language} translation`];
  });
  if (refused.length) throw new Error(`Nothing accepted: ${refused.join("; ")}`);
  const record = readRecord(text);
  const accepted = named.length ? named : [...entries.keys()].filter((key) => english.has(key));
  const behind = Object.fromEntries(translated.map((tag) => [tag, new Set(record.behind[tag])]));
  const others = translated.filter((tag) => tag !== language).map((tag) => ({ tag, has: readEntries(text, tag) }));
  const changed = accepted.filter((key) => {
    const hash = fingerprint(english.get(key));
    const caughtUp = behind[language].delete(key);
    if (record.english[key] === hash) return caughtUp;
    // One with no record is new in every language, made from the English it has now.
    if (record.english[key]) for (const { tag, has } of others) if (has.has(key)) behind[tag].add(key);
    record.english[key] = hash;
    return true;
  });
  // An entry that is gone leaves the record too.
  const sorted = (keys) => [...keys].filter((key) => english.has(key)).sort();
  const after = {
    english: Object.fromEntries(sorted(Object.keys(record.english)).map((key) => [key, record.english[key]])),
    behind: Object.fromEntries(translated.map((tag) => [tag, sorted(behind[tag])]).filter(([, keys]) => keys.length)),
  };
  fs.writeFileSync(recordFile(text), `${JSON.stringify(after, null, 2)}\n`);
  return changed.sort();
}

const report = (found) => {
  for (const line of found) console.error(line);
  return found.length ? 1 : 0;
};

function run(language, keys, root) {
  if (language === undefined) return report(problems(root));
  const changed = accept(root, language, keys);
  const regionsWith = overrides(language, path.join(root, "src/i18n"));
  const names = changed.map((key) => (regionsWith(key) ? `${key} (read ${regionsWith(key)} too)` : key));
  console.log(names.length ? `${language}: accepted ${names.join(", ")}` : `${language}: nothing to accept`);
  return 0;
}

function runText(root) {
  const found = textProblems(root);
  if (!found.length) console.log("Nothing is wrong with the translations.");
  return report(found);
}

/** The command line, on the text under `root`. Returns the exit code. */
export function main(args, root = ROOT) {
  let parsed;
  try {
    const options = { accept: { type: "string" }, root: { type: "string" }, text: { type: "boolean" } };
    parsed = parseArgs({ args, options, allowPositionals: true });
    const { accept, root: app } = parsed.values;
    if (accept === undefined && parsed.positionals.length) throw new Error("Keys go after --accept <language>");
    if (parsed.values.text && (accept ?? app) !== undefined) throw new Error("--text goes alone");
    if (app !== undefined && accept !== undefined) throw new Error("--accept records familyfi's own text; leave out --root");
  } catch (error) {
    console.error(`${error.message}\nusage: check.mjs [--text | --accept <language> [<key>...] | --root <app folder>]`);
    return 2;
  }
  try {
    const { accept: language, root: app, text } = parsed.values;
    if (text) return runText(root);
    return app === undefined ? run(language, parsed.positionals, root) : report(literalProblems(app));
  } catch (error) {
    console.error(error.message);
    return 2;
  }
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
