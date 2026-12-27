#!/usr/bin/env node
/**
 * Check that the translations in `src/i18n` are complete and current, that `values.ts` there matches
 * the English and `known-names.json` every language's names, that a file whose text has moved there
 * holds none of its own, and that every file with text has moved.
 *
 *   node scripts/i18n/check.mjs     print each problem and fail if there is one
 *   node scripts/i18n/check.mjs --text
 *                                   the same for `src/i18n` alone, saying so when all is well: it needs
 *                                   nothing installed, for someone correcting a translation
 *   node scripts/i18n/check.mjs --accept <language> [<key>...]
 *                                   record the current English as what that language's text was made
 *                                   from, for the keys named (`waits.off`) or, with none, for all
 *   node scripts/i18n/check.mjs --root <app folder> --moved <file>
 *                                   fail on text in the files an app has moved, which `<file>` lists
 *                                   by their paths in that folder; an app runs this from
 *                                   `vendor/familyfi`, and its text is this repository's
 *
 * `src/i18n/fingerprints/<language>.json` holds that record, a hash for each entry, so a change to
 * the English shows which translations need another look. A region's files have none: they hold only
 * what differs from their language. `moved.json` lists the files whose text has moved; it only grows.
 * `literals.mjs` says what counts as text.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { knownNameProblems } from "./known-names.mjs";
import { literalText } from "./literals.mjs";
import { entriesOf, LANGUAGES, readJson, readText, regionsOf, valueNames } from "./text.mjs";
import { valueProblems } from "./values.mjs";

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
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex").slice(0, 16);
}

const fingerprintFile = (text, language) => path.join(text, "fingerprints", `${language}.json`);

function readFingerprints(text, language) {
  const file = fingerprintFile(text, language);
  return fs.existsSync(file) ? readJson(file) : {};
}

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
  const recorded = readFingerprints(text, tag);
  const regionsWith = overrides(tag, text);
  return [...entries.keys()].flatMap((key) => {
    const source = english.get(key);
    if (!source || recorded[key] === fingerprint(source)) return [];
    const why = recorded[key] ? "out of date; its English is now" : "no record of the English it was made from, which is now";
    const regions = regionsWith(key);
    const update = regions ? `Update the translation, and its own text in ${regions},` : "Update the translation";
    return [`${tag} ${key}: ${why} ${quoted(source)}. ${update} if it needs it, then run node scripts/i18n/check.mjs --accept ${tag} ${key}`];
  });
}

/** Text written in the files `list` names, which are paths under `root`. */
function literalProblems(root, list, folder = "familyfi's src/i18n") {
  const listed = path.relative(ROOT, list).startsWith("..") ? list : path.relative(ROOT, list);
  return readJson(list).flatMap((name) => {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) return [`${name}: not found; if it was renamed, correct ${listed}`];
    return literalText(file, fs.readFileSync(file, "utf8")).map(
      ({ line, text }) => `${name}:${line}: literal text "${text}"; move it to ${folder} and read it from there`,
    );
  });
}

/** Where this repository keeps the text a person reads; the API's own files answer apps, not people. */
const TEXT_FOLDERS = ["src/app", "src/components", "src/lib", "src/ui"];
const API_FOLDER = "src/app/api/";

/** The files with text of their own that `list` doesn't name, so a new file joins it with its first words. */
function unlistedProblems(root, list) {
  const listed = new Set(readJson(list));
  return TEXT_FOLDERS.filter((folder) => fs.existsSync(path.join(root, folder))).flatMap((folder) =>
    fs.readdirSync(path.join(root, folder), { recursive: true }).sort().flatMap((inside) => {
      const name = path.posix.join(folder, ...inside.split(path.sep));
      if (!/\.tsx?$/.test(name) || name.startsWith(API_FOLDER) || listed.has(name)) return [];
      const [first] = literalText(name, fs.readFileSync(path.join(root, name), "utf8"));
      return first ? [`${name}:${first.line}: text "${first.text}" in a file scripts/i18n/moved.json doesn't list; move its text to src/i18n and add it there`] : [];
    }),
  );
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
    ...valueProblems(root),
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
  return [
    ...textProblems(root, languages),
    ...literalProblems(root, path.join(root, "scripts/i18n/moved.json"), "src/i18n"),
    ...unlistedProblems(root, path.join(root, "scripts/i18n/moved.json")),
  ];
}

/**
 * Record the current English for the entries `language` has: those `named`, or all of them. Returns
 * the keys whose record changed.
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
  const before = readFingerprints(text, language);
  const accepted = named.length ? named : [...entries.keys()].filter((key) => english.has(key));
  const current = Object.fromEntries(accepted.map((key) => [key, fingerprint(english.get(key))]));
  // With no keys named, the record of an entry that is gone goes too.
  const all = named.length ? { ...before, ...current } : current;
  const keys = Object.keys(all).sort();
  const after = Object.fromEntries(keys.map((key) => [key, all[key]]));
  const file = fingerprintFile(text, language);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(after, null, 2)}\n`);
  return keys.filter((key) => after[key] !== before[key]);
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
    const options = { accept: { type: "string" }, root: { type: "string" }, moved: { type: "string" }, text: { type: "boolean" } };
    parsed = parseArgs({ args, options, allowPositionals: true });
    const { accept, root: app, moved } = parsed.values;
    if (accept === undefined && parsed.positionals.length) throw new Error("Keys go after --accept <language>");
    if ((app === undefined) !== (moved === undefined)) throw new Error("--root and --moved go together");
    if (parsed.values.text && (accept ?? app) !== undefined) throw new Error("--text goes alone");
    if (app !== undefined && accept !== undefined) throw new Error("--accept records familyfi's own text; leave out --root");
  } catch (error) {
    console.error(`${error.message}\nusage: check.mjs [--text | --accept <language> [<key>...] | --root <app folder> --moved <file>]`);
    return 2;
  }
  try {
    const { accept: language, root: app, moved, text } = parsed.values;
    if (text) return runText(root);
    return app === undefined ? run(language, parsed.positionals, root) : report(literalProblems(app, moved));
  } catch (error) {
    console.error(error.message);
    return 2;
  }
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
