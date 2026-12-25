#!/usr/bin/env node
// Fails when openapi/familyfi.v1.yaml changes without a matching info.version increase.
//
// The companion app (familyfi-mobile) vendors this repository as its `vendor/familyfi`
// submodule and generates its API types from this file, so the version names which contract
// revision a pin carries. The rule, against the base
// branch (docs/api.md, "Versioning the contract"):
//
//   - Unchanged spec: nothing to check.
//   - Only info.version, `description` or `summary` text changed: any semver increase; a patch is enough.
//   - Anything else changed: at least a minor increase.
//   - A major increase only with the `breaking_api` label (BREAKING_API_APPROVED=true).
//   - With that label from 1.0.0 on, a move to a new odd minor (2.4.0 -> 2.5.0) or a major
//     increase. The API version is the release version, and an approved break ships in the next
//     odd minor, the pre-release line (docs/agent-rules.md), never in an even minor or a patch.
//     Before 1.0.0 any minor increase carries the break, as semver allows for 0.y.z.
//   - The `api_override` label (API_OVERRIDE=true), which only the operator adds, lifts the rule
//     above: a break `breaking_api` approved needs only the increase its change does. A major
//     increase still needs `breaking_api`.
//   - While the base branch's version has not been released (it is above the latest release
//     tag's), a change may keep that version: it is then held to the same rule against the
//     latest release instead, so the changes between two releases share one increase. A tag
//     whose GitHub release is a pre-release is not a release yet: a line is worked on through
//     pre-releases until it is promoted. A major version already on the base branch was approved
//     by the label on the pull request that raised it, so keeping it needs no label again; a new
//     breaking change still does (check-openapi-breaking.sh).
//
// Usage: node scripts/ci/check-openapi-version.mjs [base-ref]
// Without a ref it fetches origin/$BASE_REF (default main), the way CI runs it.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import YAML from "yaml";

const SPEC = "openapi/familyfi.v1.yaml";
const MOBILE_SUBMODULE = "familyfi-mobile/vendor/familyfi";
const PROSE_KEYS = new Set(["description", "summary"]);
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?$/;

/** @returns {{ major: number, minor: number, patch: number, prerelease: string[] } | null} */
export function parseSemver(version) {
  const match = SEMVER.exec(String(version ?? ""));
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

/** Semver precedence: negative when a < b, 0 when equal, positive when a > b. */
export function compareSemver(a, b) {
  for (const key of ["major", "minor", "patch"]) {
    if (a[key] !== b[key]) return a[key] - b[key];
  }
  if (!a.prerelease.length || !b.prerelease.length) return b.prerelease.length - a.prerelease.length;
  for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i++) {
    const x = a.prerelease[i];
    const y = b.prerelease[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xNumeric = /^\d+$/.test(x);
    const yNumeric = /^\d+$/.test(y);
    if (xNumeric && yNumeric) return Number(x) - Number(y);
    if (xNumeric !== yNumeric) return xNumeric ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** The largest part that increased: "major", "minor" or "patch" (which covers a prerelease step). */
export function bumpKind(from, to) {
  if (to.major !== from.major) return "major";
  if (to.minor !== from.minor) return "minor";
  return "patch";
}

// The document with its prose and its version removed. `properties` maps a schema's field
// names, where a field called `description` or `summary` is contract, not prose.
function withoutProse(node, parentKey = "") {
  if (Array.isArray(node)) return node.map((item) => withoutProse(item));
  if (node === null || typeof node !== "object") return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (parentKey !== "properties" && PROSE_KEYS.has(key)) continue;
    out[key] = withoutProse(value, key);
  }
  return out;
}

function withoutVersion(spec) {
  const copy = structuredClone(spec);
  if (copy?.info) delete copy.info.version;
  return copy;
}

/** "none", "version" (only info.version), "prose" (description and summary text too) or "contract". */
export function classifyChange(baseSpec, headSpec) {
  const same = (strip) => JSON.stringify(strip(baseSpec)) === JSON.stringify(strip(headSpec));
  if (same((spec) => spec)) return "none";
  if (same(withoutVersion)) return "version";
  return same((spec) => withoutProse(withoutVersion(spec))) ? "prose" : "contract";
}

/**
 * @param {{ baseSpec: object, headSpec: object, breakingApproved?: boolean, overridden?: boolean }} input
 * @returns {{ ok: boolean, change: string, from: string, to: string, message: string }}
 */
export function checkVersion({ baseSpec, headSpec, breakingApproved = false, overridden = false }) {
  const fromText = String(baseSpec?.info?.version ?? "");
  const toText = String(headSpec?.info?.version ?? "");
  const change = classifyChange(baseSpec, headSpec);
  const result = (ok, message) => ({ ok, change, from: fromText, to: toText, message });

  if (change === "none") return result(true, `${SPEC} is unchanged.`);
  const from = parseSemver(fromText);
  const to = parseSemver(toText);
  if (!from) return result(false, `The base branch's info.version "${fromText}" is not semver; fix it there first.`);
  if (!to) return result(false, `info.version "${toText}" is not semver MAJOR.MINOR.PATCH.`);
  if (compareSemver(to, from) <= 0) {
    const need = change === "contract" ? "a minor (or larger)" : "a patch (or larger)";
    return result(
      false,
      `${SPEC} changed but info.version went from ${fromText} to ${toText}. ` +
        `Raise it by ${need} increase, and package.json's version with it.`,
    );
  }
  const kind = bumpKind(from, to);
  if (kind === "major" && !breakingApproved) {
    return result(
      false,
      `info.version ${fromText} -> ${toText} is a major increase, which needs the breaking_api label. ` +
        `The operator adds it; otherwise raise the minor version instead.`,
    );
  }
  if (breakingApproved && !overridden && from.major >= 1 && kind !== "major" && !(kind === "minor" && to.minor % 2 === 1)) {
    const advice =
      from.minor % 2 === 1
        ? `Keep ${fromText} while it is unreleased, or raise it to ${from.major}.${from.minor + 2}.0.`
        : `Raise it to ${from.major}.${from.minor + 1}.0.`;
    return result(
      false,
      `The breaking_api label approves a breaking change, which ships in an odd minor, the ` +
        `pre-release line; info.version went ${fromText} -> ${toText}. ${advice}`,
    );
  }
  if (change === "contract" && kind === "patch") {
    return result(
      false,
      `${SPEC} changed more than description or summary text, so ${fromText} -> ${toText} needs ` +
        `at least a minor increase (${from.major}.${from.minor + 1}.0).`,
    );
  }
  const what = {
    version: "Only info.version changed",
    prose: "Only description or summary text changed",
    contract: "The contract changed",
  }[change];
  return result(true, `${what}; info.version ${fromText} -> ${toText} is a ${kind} increase.`);
}

/**
 * The rule against the latest release, for a change that keeps the base branch's version while that
 * version is still unreleased; null when that is not the case, and the base branch decides.
 * @param {{ baseSpec: object, releaseSpec: object | null, headSpec: object, breakingApproved?: boolean, overridden?: boolean }} input
 */
export function checkUnreleased({ baseSpec, releaseSpec, headSpec, breakingApproved = false, overridden = false }) {
  const base = parseSemver(baseSpec?.info?.version);
  const release = parseSemver(releaseSpec?.info?.version);
  const head = parseSemver(headSpec?.info?.version);
  if (!base || !release || !head) return null;
  if (compareSemver(base, release) <= 0 || compareSemver(head, base) !== 0) return null;
  // The label was on the pull request that brought this major version to the base branch.
  const majorApproved = base.major > release.major;
  const outcome = checkVersion({ baseSpec: releaseSpec, headSpec, breakingApproved: breakingApproved || majorApproved, overridden });
  return { ...outcome, message: `${outcome.message} (${outcome.to} is not released yet, so it is measured from the latest release, ${outcome.from}.)` };
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

/**
 * The latest release tag: the highest `vX.Y.Z` (no semver prerelease) whose GitHub release is not
 * marked a pre-release. Null when there is none.
 * @param {string[]} tags
 * @param {Set<string>} preReleases tags whose GitHub release is a pre-release
 */
export function latestReleaseTag(tags, preReleases) {
  const released = tags
    .map((tag) => ({ tag, version: parseSemver(tag.slice(1)) }))
    .filter((entry) => entry.tag.startsWith("v") && entry.version && !entry.version.prerelease.length && !preReleases.has(entry.tag))
    .sort((a, b) => compareSemver(b.version, a.version));
  return released[0]?.tag ?? null;
}

/** The repository's tags whose GitHub release is a pre-release; empty when GitHub can't be asked. */
async function preReleaseTags() {
  const repository = process.env.GITHUB_REPOSITORY || "nickberardi/familyfi";
  const headers = { accept: "application/vnd.github+json" };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  try {
    const url = `https://api.github.com/repos/${repository}/releases?per_page=100`;
    let response = await fetch(url, { headers });
    // The repository is public: a token GitHub refuses is no reason not to ask without one.
    if (response.status === 401 && headers.authorization) {
      delete headers.authorization;
      response = await fetch(url, { headers });
    }
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const releases = /** @type {{ tag_name: string, prerelease: boolean }[]} */ (await response.json());
    return new Set(releases.filter((release) => release.prerelease).map((release) => release.tag_name));
  } catch (error) {
    console.error(`Could not read which releases are pre-releases (${error instanceof Error ? error.message : error}); counting every tag as released.`);
    return new Set();
  }
}

/** The spec at the latest release tag (`latestReleaseTag`), or null when it cannot be read. */
async function latestReleaseSpec() {
  try {
    const tags = execFileSync("git", ["ls-remote", "--tags", "--refs", "origin", "v*"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .split("\n")
      .map((line) => line.split("refs/tags/")[1])
      .filter(Boolean);
    const tag = latestReleaseTag(tags, await preReleaseTags());
    if (!tag) return null;
    execFileSync("git", ["fetch", "--quiet", "--depth=1", "origin", `refs/tags/${tag}`], { stdio: "ignore" });
    return YAML.parse(execFileSync("git", ["show", `FETCH_HEAD:${SPEC}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch (error) {
    console.error(`Could not read the latest release's ${SPEC} (${error instanceof Error ? error.message.split("\n")[0] : error}); measuring from the base branch only.`);
    return null;
  }
}

async function main() {
  let baseRef = process.argv[2];
  let baseName = baseRef;
  if (!baseRef) {
    baseName = process.env.BASE_REF || "main";
    git("fetch", "--quiet", "--depth=1", "origin", baseName);
    baseRef = "FETCH_HEAD";
  }
  let baseText;
  try {
    baseText = git("show", `${baseRef}:${SPEC}`);
  } catch {
    console.log(`${SPEC} does not exist on ${baseName}; nothing to compare.`);
    return 0;
  }
  const input = {
    baseSpec: YAML.parse(baseText),
    headSpec: YAML.parse(readFileSync(SPEC, "utf8")),
    breakingApproved: process.env.BREAKING_API_APPROVED === "true",
    overridden: process.env.API_OVERRIDE === "true",
  };
  let outcome = checkVersion(input);
  if (!outcome.ok) outcome = checkUnreleased({ ...input, releaseSpec: await latestReleaseSpec() }) ?? outcome;

  if (outcome.change !== "none" && process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      [
        "### OpenAPI version",
        "",
        `The companion app generates its API types from \`${SPEC}\`. ` +
          `It adopts this change, by moving \`${MOBILE_SUBMODULE}\`, with its next real change: see ` +
          `familyfi-mobile's paired-changes steps (\`docs/development.md\`).`,
        "",
        "| | info.version |",
        "| --- | --- |",
        `| ${baseName} | \`${outcome.from || "none"}\` |`,
        `| This pull request | \`${outcome.to || "none"}\` |`,
        "",
        `${outcome.ok ? "Passed" : "Failed"}: ${outcome.message}`,
        "",
      ].join("\n"),
    );
  }
  if (!outcome.ok) {
    console.error(outcome.message);
    return 1;
  }
  console.log(outcome.message);
  if (outcome.change !== "none") {
    console.log(`The companion app generates its types from ${SPEC}; it adopts ${outcome.from} -> ${outcome.to} with its next real change to ${MOBILE_SUBMODULE}.`);
  }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = await main();
}
