#!/usr/bin/env node
/**
 * Write `src/i18n/values.ts`: the type of the values each English entry takes. TypeScript reads a
 * JSON import's text as `string`, so it cannot find the `{{names}}` itself.
 *
 *   node scripts/i18n/values.mjs     write the file (`pnpm run i18n` runs this too)
 *
 * `check.mjs` fails when the file differs from what this writes.
 */
import fs from "node:fs";
import path from "node:path";

import { entriesOf, readText, valueNames } from "./text.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const VALUES = "src/i18n/values.ts";

/** The type of what one entry takes; a count comes first, as native code passes it. */
function valuesType(forms) {
  const used = Object.values(forms).flatMap(valueNames);
  const names = [...new Set("text" in forms ? used : ["count", ...used])];
  return names.length ? `{ ${names.map((name) => `${name}: ${name === "count" ? "number" : "Shown"}`).join("; ")} }` : "Nothing";
}

function valueTypes(root) {
  const english = entriesOf(Object.fromEntries(readText(path.join(root, "src/i18n"), "en")));
  return [
    "/** What each English entry takes, by key. Written by `pnpm run i18n`; don't edit it by hand. */",
    "type Shown = string | number;",
    "type Nothing = Record<never, never>;",
    "",
    "export type EntryValues = {",
    ...[...english].map(([key, forms]) => `  ${JSON.stringify(key)}: ${valuesType(forms)};`),
    "};",
    "",
  ].join("\n");
}

/** What is wrong with the file under `root`, a line each. */
export function valueProblems(root) {
  const file = path.join(root, VALUES);
  // Git on Windows may have given the file its own line endings.
  const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n") : null;
  return current === valueTypes(root) ? [] : [`${VALUES}: out of date with the English text; run pnpm run i18n, or node scripts/i18n/values.mjs with nothing installed`];
}

export function writeValues(root = ROOT) {
  fs.writeFileSync(path.join(root, VALUES), valueTypes(root));
}

if (import.meta.main) {
  writeValues();
  console.log(VALUES);
}
