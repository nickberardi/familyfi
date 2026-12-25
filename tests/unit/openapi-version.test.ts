import { describe, expect, it } from "vitest";
import {
  bumpKind,
  checkUnreleased,
  checkVersion,
  classifyChange,
  compareSemver,
  latestReleaseTag,
  parseSemver,
} from "../../scripts/ci/check-openapi-version.mjs";

type Spec = Record<string, unknown>;

function spec(version: string, extra: Spec = {}): Spec {
  return {
    openapi: "3.1.0",
    info: { title: "FamilyFi API", version, description: "The household API." },
    paths: {
      "/api/v1/health": {
        get: { summary: "Health", responses: { "200": { description: "OK" } } },
      },
    },
    components: {
      schemas: {
        Category: {
          type: "object",
          description: "A domain list.",
          properties: { name: { type: "string" }, description: { type: "string" } },
        },
      },
    },
    ...extra,
  };
}

function withPath(base: Spec): Spec {
  const copy = structuredClone(base) as { paths: Record<string, unknown> };
  copy.paths["/api/v1/connection/tunnel"] = { get: { responses: { "200": { description: "OK" } } } };
  return copy;
}

function reworded(base: Spec): Spec {
  const copy = structuredClone(base) as {
    info: { description: string };
    paths: { "/api/v1/health": { get: { summary: string } } };
  };
  copy.info.description = "The household's API.";
  copy.paths["/api/v1/health"].get.summary = "Liveness and version";
  return copy;
}

const semver = (text: string) => {
  const parsed = parseSemver(text);
  if (!parsed) throw new Error(`not semver: ${text}`);
  return parsed;
};

describe("parseSemver and compareSemver", () => {
  it("accepts MAJOR.MINOR.PATCH with an optional prerelease and rejects the rest", () => {
    expect(parseSemver("0.8.0")).toEqual({ major: 0, minor: 8, patch: 0, prerelease: [] });
    expect(parseSemver("1.0.0-rc.1")?.prerelease).toEqual(["rc", "1"]);
    for (const bad of ["0.8", "v0.8.0", "01.0.0", "0.8.0-", "", "latest"]) expect(parseSemver(bad)).toBeNull();
  });

  it("orders by semver precedence, numerically, with a prerelease below its release", () => {
    const ordered = ["0.7.0", "0.7.1", "0.10.0", "1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-beta", "1.0.0-rc.2", "1.0.0-rc.10", "1.0.0"];
    for (let i = 1; i < ordered.length; i++) {
      expect(compareSemver(semver(ordered[i - 1]), semver(ordered[i]))).toBeLessThan(0);
      expect(compareSemver(semver(ordered[i]), semver(ordered[i - 1]))).toBeGreaterThan(0);
    }
    expect(compareSemver(semver("0.8.0"), semver("0.8.0"))).toBe(0);
  });

  it("names the largest part that increased", () => {
    expect(bumpKind(semver("0.7.0"), semver("1.0.0"))).toBe("major");
    expect(bumpKind(semver("0.7.3"), semver("0.8.0"))).toBe("minor");
    expect(bumpKind(semver("0.7.0"), semver("0.7.1"))).toBe("patch");
    expect(bumpKind(semver("1.0.0-rc.1"), semver("1.0.0"))).toBe("patch");
  });
});

describe("classifyChange", () => {
  it("sees no change in an identical document", () => {
    expect(classifyChange(spec("0.7.0"), spec("0.7.0"))).toBe("none");
  });

  it("tells a version-only change from description and summary edits", () => {
    expect(classifyChange(spec("0.7.0"), spec("0.7.1"))).toBe("version");
    expect(classifyChange(spec("0.7.0"), reworded(spec("0.7.1")))).toBe("prose");
  });

  it("treats a new path as a contract change", () => {
    expect(classifyChange(spec("0.7.0"), withPath(spec("0.8.0")))).toBe("contract");
  });

  it("treats a schema field named description as contract, not prose", () => {
    const head = spec("0.7.1") as { components: { schemas: { Category: { properties: Spec } } } };
    delete head.components.schemas.Category.properties.description;
    expect(classifyChange(spec("0.7.0"), head)).toBe("contract");
  });
});

describe("checkVersion", () => {
  it("passes an unchanged document whatever its version", () => {
    expect(checkVersion({ baseSpec: spec("0.7.0"), headSpec: spec("0.7.0") }).ok).toBe(true);
  });

  it("fails a contract change that keeps the version, naming the next minor", () => {
    const outcome = checkVersion({ baseSpec: spec("0.7.0"), headSpec: withPath(spec("0.7.0")) });
    expect(outcome.ok).toBe(false);
    expect(outcome.change).toBe("contract");
    expect(outcome.message).toContain("0.7.0 to 0.7.0");
  });

  it("fails a version that goes down", () => {
    expect(checkVersion({ baseSpec: spec("0.7.0"), headSpec: withPath(spec("0.6.9")) }).ok).toBe(false);
  });

  it("fails a version that is not semver", () => {
    const outcome = checkVersion({ baseSpec: spec("0.7.0"), headSpec: withPath(spec("0.8")) });
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain("not semver");
  });

  it("needs a minor increase for a contract change, and names it", () => {
    const patch = checkVersion({ baseSpec: spec("0.7.0"), headSpec: withPath(spec("0.7.1")) });
    expect(patch.ok).toBe(false);
    expect(patch.message).toContain("0.8.0");
    expect(checkVersion({ baseSpec: spec("0.7.0"), headSpec: withPath(spec("0.8.0")) }).ok).toBe(true);
  });

  it("allows a patch increase for prose-only edits", () => {
    const outcome = checkVersion({ baseSpec: spec("0.7.0"), headSpec: reworded(spec("0.7.1")) });
    expect(outcome).toMatchObject({ ok: true, change: "prose", from: "0.7.0", to: "0.7.1" });
  });

  it("passes a version-only increase", () => {
    expect(checkVersion({ baseSpec: spec("0.7.0"), headSpec: spec("0.8.0") })).toMatchObject({ ok: true, change: "version" });
  });

  it("fails prose-only edits that keep the version", () => {
    expect(checkVersion({ baseSpec: spec("0.7.0"), headSpec: reworded(spec("0.7.0")) }).ok).toBe(false);
  });

  it("allows a major increase only with the breaking_api label", () => {
    const head = withPath(spec("1.0.0"));
    const unlabelled = checkVersion({ baseSpec: spec("0.7.0"), headSpec: head });
    expect(unlabelled.ok).toBe(false);
    expect(unlabelled.message).toContain("breaking_api");
    expect(checkVersion({ baseSpec: spec("0.7.0"), headSpec: head, breakingApproved: true }).ok).toBe(true);
  });

  it("lets a minor increase carry an approved break before 1.0.0", () => {
    expect(checkVersion({ baseSpec: spec("0.7.0"), headSpec: withPath(spec("0.8.0")), breakingApproved: true }).ok).toBe(true);
  });

  it("ships an approved break from 1.0.0 on in a new odd minor, the pre-release line", () => {
    const approved = (from: string, to: string) =>
      checkVersion({ baseSpec: spec(from), headSpec: withPath(spec(to)), breakingApproved: true });
    expect(approved("2.4.0", "2.5.0").ok).toBe(true);
    expect(approved("2.3.7", "2.5.0").ok).toBe(true);
    expect(approved("2.4.0", "3.0.0").ok).toBe(true);
    // Never in an even minor (a production line) or a patch.
    const even = approved("2.5.0", "2.6.0");
    expect(even.ok).toBe(false);
    expect(even.message).toContain("Keep 2.5.0 while it is unreleased");
    expect(approved("2.4.0", "2.6.0").ok).toBe(false);
    const patch = approved("2.5.0", "2.5.1");
    expect(patch.ok).toBe(false);
    expect(patch.message).toContain("2.7.0");
    expect(approved("2.4.0", "2.4.1").message).toContain("2.5.0");
  });

  it("measures an approved break that keeps an unreleased odd minor from the latest release", () => {
    const kept = checkUnreleased({
      baseSpec: spec("2.5.0"),
      releaseSpec: spec("2.4.0"),
      headSpec: withPath(spec("2.5.0")),
      breakingApproved: true,
    });
    expect(kept?.ok).toBe(true);
  });

  it("lets the api_override label carry an approved break in an even minor too", () => {
    const head = withPath(spec("1.4.0"));
    expect(checkVersion({ baseSpec: spec("1.2.0"), headSpec: head, breakingApproved: true, overridden: true }).ok).toBe(true);
    expect(checkVersion({ baseSpec: spec("1.2.0"), headSpec: withPath(spec("1.2.0")), overridden: true }).ok).toBe(false);
    expect(checkVersion({ baseSpec: spec("1.2.0"), headSpec: withPath(spec("1.2.1")), overridden: true }).ok).toBe(false);
    // The label never approves a break itself: a major increase still needs breaking_api.
    expect(checkVersion({ baseSpec: spec("1.2.0"), headSpec: withPath(spec("2.0.0")), overridden: true }).ok).toBe(false);
  });

  it("lets a change keep a version that is not released yet, measured from the latest release", () => {
    const kept = checkUnreleased({ baseSpec: spec("1.1.0"), releaseSpec: spec("1.0.0"), headSpec: withPath(spec("1.1.0")) });
    expect(kept?.ok).toBe(true);
    expect(kept?.message).toContain("1.0.0");
    // A patch above the release does not carry a contract change.
    expect(checkUnreleased({ baseSpec: spec("1.0.1"), releaseSpec: spec("1.0.0"), headSpec: withPath(spec("1.0.1")) })?.ok).toBe(false);
  });

  it("takes a major version already on the base branch as approved, and no other", () => {
    const onMain = { baseSpec: spec("3.0.0"), releaseSpec: spec("2.4.0") };
    expect(checkUnreleased({ ...onMain, headSpec: reworded(spec("3.0.0")) })?.ok).toBe(true);
    expect(checkUnreleased({ ...onMain, headSpec: withPath(spec("3.0.0")) })?.ok).toBe(true);
    expect(checkUnreleased({ baseSpec: spec("3.1.0"), releaseSpec: spec("2.4.0"), headSpec: withPath(spec("3.1.0")) })?.ok).toBe(true);
    // The pull request that first raises the major version, or raises it again, still needs the label.
    expect(checkVersion({ baseSpec: spec("2.4.0"), headSpec: withPath(spec("3.0.0")) }).ok).toBe(false);
    expect(checkVersion({ baseSpec: spec("3.0.0"), headSpec: withPath(spec("4.0.0")) }).ok).toBe(false);
    expect(checkUnreleased({ ...onMain, headSpec: withPath(spec("4.0.0")) })).toBeNull();
  });

  it("leaves the base branch to decide once its version is released, or when the version moves", () => {
    expect(checkUnreleased({ baseSpec: spec("1.1.0"), releaseSpec: spec("1.1.0"), headSpec: withPath(spec("1.1.0")) })).toBeNull();
    expect(checkUnreleased({ baseSpec: spec("1.1.0"), releaseSpec: spec("1.0.0"), headSpec: withPath(spec("1.0.5")) })).toBeNull();
    expect(checkUnreleased({ baseSpec: spec("1.1.0"), releaseSpec: null, headSpec: withPath(spec("1.1.0")) })).toBeNull();
  });
});

describe("latestReleaseTag", () => {
  const tags = ["v1.4.0", "v2.0.0", "v2.1.0", "v2.2.0", "v2.2.1", "v2.3.0-beta.1", "not-a-tag"];

  it("is the highest version tag", () => {
    expect(latestReleaseTag(tags, new Set())).toBe("v2.2.1");
  });

  it("skips tags GitHub marks as pre-releases, so a release worked on through them keeps its version", () => {
    expect(latestReleaseTag(tags, new Set(["v2.1.0", "v2.2.0", "v2.2.1"]))).toBe("v2.0.0");
  });

  it("is null with no release", () => {
    expect(latestReleaseTag(["v2.2.1"], new Set(["v2.2.1"]))).toBeNull();
  });
});
