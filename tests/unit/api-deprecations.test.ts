/**
 * What the contract keeps only for older apps, and the version that ends each (docs/api.md,
 * "Versioning the contract"). Every `deprecated: true` names its `x-removed-in`, and every optional
 * field that becomes required its `x-required-in`. Once `info.version` reaches one of those, this
 * fails until the promise is kept.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { compareSemver, parseSemver } from "../../scripts/ci/check-openapi-version.mjs";

const spec = YAML.parse(readFileSync(path.resolve(__dirname, "../../openapi/familyfi.v1.yaml"), "utf8")) as {
  info: { version: string };
};
const version = parseSemver(spec.info.version)!;

type Found = { at: string; node: Record<string, unknown> };

/** Every object in the contract, with where it sits. */
function objects(node: unknown, at = "", found: Found[] = []): Found[] {
  if (Array.isArray(node)) node.forEach((item, index) => objects(item, `${at}[${index}]`, found));
  else if (node && typeof node === "object") {
    found.push({ at, node: node as Record<string, unknown> });
    for (const [key, value] of Object.entries(node)) objects(value, at ? `${at}.${key}` : key, found);
  }
  return found;
}

const all = objects(spec);
const reached = (due: unknown) => compareSemver(version, parseSemver(String(due))!) >= 0;

describe("what the contract deprecates ends on time", () => {
  it("names the version that removes everything deprecated", () => {
    const deprecated = all.filter(({ node }) => node.deprecated === true);
    for (const { at, node } of deprecated) {
      expect(parseSemver(String(node["x-removed-in"])), `${at} is deprecated but names no x-removed-in`).not.toBeNull();
    }
  });

  it("has removed everything due by this version", () => {
    const due = all.filter(({ node }) => node["x-removed-in"] !== undefined && reached(node["x-removed-in"]));
    expect(due.map(({ at, node }) => `${at} (promised for ${node["x-removed-in"]})`)).toEqual([]);
  });

  it("has made required everything due by this version", () => {
    const due = all.filter(({ node }) => node["x-required-in"] !== undefined && reached(node["x-required-in"]));
    expect(due.map(({ at, node }) => `${at} (promised for ${node["x-required-in"]})`)).toEqual([]);
  });
});
