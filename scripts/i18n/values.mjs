#!/usr/bin/env node
/**
 * Write `src/i18n/values.ts`: the type of the values each English entry takes. TypeScript reads a
 * JSON import's text as `string`, so it cannot find the `{{names}}` itself.
 *
 *   node scripts/i18n/values.mjs     write the file
 *
 * It isn't committed: `pnpm typecheck`, `pnpm build` and `pnpm dev` run this first, as an app does
 * for its copy of this repository.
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
    "/** What each English entry takes, by key. Written by scripts/i18n/values.mjs; don't edit it by hand. */",
    "type Shown = string | number;",
    "type Nothing = Record<never, never>;",
    "",
    "export type EntryValues = {",
    ...[...english].map(([key, forms]) => `  ${JSON.stringify(key)}: ${valuesType(forms)};`),
    "};",
    "",
  ].join("\n");
}

export function writeValues(root = ROOT) {
  fs.writeFileSync(path.join(root, VALUES), valueTypes(root));
}

if (import.meta.main) {
  writeValues();
  console.log(VALUES);
}
