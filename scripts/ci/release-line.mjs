#!/usr/bin/env node
// Which kind of release a tag's line is. Since 2.0, the operator's rule (2026-12-04): an odd minor
// (2.1, 2.3) is a pre-release line, whose releases are always GitHub Pre-releases on :next, so
// deprecations are removed while only :next runs them; an even minor (2.2, 2.4) is a full release
// line, promoted to :latest only when the operator asks. release.yml keeps an odd minor's release a
// Pre-release, and promote-plan.mjs never promotes one. Lines before 2.0 kept no such rule.
//
//   node scripts/ci/release-line.mjs v2.3.1   # prints pre-release (or full)

import { pathToFileURL } from "node:url";
import { parseTag } from "./newest-tag.mjs";

/** True when the version (from parseTag) is on an odd-minor line, which is never a full release. */
export function isPreReleaseLine(version) {
  const [major, minor] = version.core;
  return major >= 2 && minor % 2 === 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const version = parseTag(process.argv[2] ?? "");
  if (!version) {
    console.error(
      `usage: release-line.mjs vMAJOR.MINOR.PATCH (got ${process.argv[2] ?? "nothing"})`,
    );
    process.exit(2);
  }
  console.log(isPreReleaseLine(version) ? "pre-release" : "full");
}
