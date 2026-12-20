/**
 * Code kept only for an older server or app names the version that removes it, with a marker in a
 * comment beside it: `@removeIn 2.7.0 <what to do>`. Once `info.version` reaches that version this
 * fails until the code is gone, so a compatibility path never outlives its promise (as
 * api-deprecations.test.ts holds `x-removed-in` in the contract).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { compareSemver, parseSemver } from "../../scripts/ci/check-openapi-version.mjs";

const root = path.resolve(__dirname, "../..");
const spec = YAML.parse(readFileSync(path.join(root, "openapi/familyfi.v1.yaml"), "utf8")) as { info: { version: string } };
const version = parseSemver(spec.info.version)!;
const MARKER = /@removeIn\s+(\S+)/g;
const SOURCE = /\.(ts|tsx|mjs|js|swift|kt)$/;

function files(dir: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) files(full, found);
    else if (SOURCE.test(name)) found.push(full);
  }
  return found;
}

const markers = ["src", "native", "mcp", "scripts"].flatMap((dir) =>
  files(path.join(root, dir)).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(MARKER)].map((match) => ({ at: path.relative(root, file), due: match[1] })),
  ),
);

describe("compatibility code ends on time", () => {
  it("finds the markers it guards", () => {
    // While any marker stands, an empty scan means the scan broke, not that the code is clean.
    expect(markers.length).toBeGreaterThan(0);
  });

  it("names a version in every marker", () => {
    for (const { at, due } of markers) expect(parseSemver(due), `${at}: @removeIn ${due} is not a version`).not.toBeNull();
  });

  it("has removed everything due by this version", () => {
    const due = markers.filter(({ due }) => parseSemver(due) && compareSemver(version, parseSemver(due)!) >= 0);
    expect(due.map(({ at, due }) => `${at} (promised for ${due})`)).toEqual([]);
  });
});
