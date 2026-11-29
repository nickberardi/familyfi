#!/usr/bin/env node
// Raises the Home Assistant app (home-assistant/familyfi/config.yaml) to a promoted FamilyFi
// release, such as 2.1.0, once its image is pushed: Home Assistant offers an app update when the
// version changes. The integration's manifest moves with package.json before the tag instead
// (tests/unit/home-assistant-version.test.ts). Used by .github/workflows/home-assistant-app.yml.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const version = process.argv[2] ?? "";
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("Usage: home-assistant-version.mjs <X.Y.Z>");
  process.exit(1);
}

const config = path.join(root, "home-assistant/familyfi/config.yaml");
const text = fs.readFileSync(config, "utf8");
if (!/^version: ".*"$/m.test(text)) throw new Error(`${config} has no version line`);
fs.writeFileSync(config, text.replace(/^version: ".*"$/m, `version: "${version}"`));

