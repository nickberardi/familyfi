#!/usr/bin/env node
// Raises the Home Assistant app (home-assistant/familyfi/config.yaml) and the integration
// (custom_components/familyfi/manifest.json) to a FamilyFi release, such as 2.1.0: Home Assistant
// offers an app update when its version changes, and the Marketplace wants the integration's
// version to match the release. Used by .github/workflows/home-assistant-app.yml.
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

const manifest = path.join(root, "custom_components/familyfi/manifest.json");
const json = JSON.parse(fs.readFileSync(manifest, "utf8"));
json.version = version;
fs.writeFileSync(manifest, JSON.stringify(json, null, 2) + "\n");
