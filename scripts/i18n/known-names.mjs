#!/usr/bin/env node
/**
 * Write `src/i18n/known-names.json`: every name FamilyFi has given each of its own rules and windows,
 * in every language. A rule keeps the name it was saved with, so `src/lib/known-names.ts` finds it
 * here whatever language is shown. A name stays when its wording changes: a household may still have a
 * rule saved under it. Take one out by hand only if no released version ever gave it.
 *
 *   node scripts/i18n/known-names.mjs     add the names it lacks (`pnpm run i18n` runs this too)
 *
 * `check.mjs` fails when a name is missing, or stands for two of the rules.
 */
import fs from "node:fs";
import path from "node:path";

import { LANGUAGES, readJson, readText, regionsOf } from "./text.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const KNOWN_NAMES = "src/i18n/known-names.json";

/** The entries that give each name: the rules setup suggests, and the one-tap presets. */
const ENTRIES = {
  childrensBedtime: ["setup.ruleChildrensBedtime"],
  teensBedtime: ["setup.ruleTeensBedtime"],
  bedtime: ["rules.presetBedtime"],
  homework: ["setup.ruleHomework", "rules.presetHomework"],
  // No entry gives this one now.
  homeworkTime: [],
  dinner: ["setup.ruleDinner"],
  schoolMornings: ["setup.ruleSchoolMornings"],
  schoolNights: ["rules.presetSchoolNights"],
};

function currentNames(root) {
  const file = path.join(root, KNOWN_NAMES);
  return fs.existsSync(file) ? readJson(file) : {};
}

/** The names the file has, then those the language files give that it lacks. */
function allNames(root) {
  const text = path.join(root, "src/i18n");
  const current = currentNames(root);
  const tables = LANGUAGES.flatMap(({ tag }) => [tag, ...regionsOf(tag, text)]).map((language) => new Map(readText(text, language)));
  return Object.fromEntries(
    Object.entries(ENTRIES).map(([known, keys]) => {
      const given = tables.flatMap((table) => keys.map((key) => table.get(key))).filter((name) => name?.trim());
      return [known, [...new Set([...(current[known] ?? []), ...given])]];
    }),
  );
}

/** What is wrong with the file under `root`, a line each. */
export function knownNameProblems(root) {
  const current = currentNames(root);
  const all = Object.entries(allNames(root));
  const owners = new Map();
  for (const [known, names] of all) for (const name of names) owners.set(name, [...(owners.get(name) ?? []), known]);
  return [
    ...all.flatMap(([known, names]) =>
      names.filter((name) => !current[known]?.includes(name)).map((name) => `${KNOWN_NAMES}: ${known} lacks "${name}"; run pnpm run i18n, or node scripts/i18n/known-names.mjs with nothing installed`),
    ),
    ...[...owners].filter(([, of]) => of.length > 1).map(([name, of]) => `${KNOWN_NAMES}: "${name}" names ${of.join(" and ")}; give one of them another name`),
  ];
}

export function writeKnownNames(root = ROOT) {
  fs.writeFileSync(path.join(root, KNOWN_NAMES), `${JSON.stringify(allNames(root), null, 2)}\n`);
}

if (import.meta.main) {
  writeKnownNames();
  console.log(KNOWN_NAMES);
}
