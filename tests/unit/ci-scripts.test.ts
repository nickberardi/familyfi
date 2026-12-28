/**
 * `scripts/test.py` is the one way tests and checks run: for people, agents, the pre-push
 * hook and the workflows. This holds the Makefile's test targets to being aliases for it,
 * and every `scripts/…` path anything names to existing after a move. `scripts/release.sh`
 * repeats release.yml.
 */

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseTag } from "../../scripts/ci/newest-tag.mjs";
import { isPreReleaseLine } from "../../scripts/ci/release-line.mjs";

const repoRoot = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(repoRoot, file), "utf8");
const workflows = readdirSync(path.join(repoRoot, ".github/workflows")).map((f) => `.github/workflows/${f}`);

const SCRIPT_PATH = /scripts\/[\w./-]+\.(?:sh|mjs|ts|py)/g;

function runScript(script: string, ...args: string[]) {
  return spawnSync("bash", [path.join(repoRoot, script), ...args], { cwd: repoRoot, encoding: "utf8" });
}

describe("the Makefile", () => {
  it("keeps its test and check targets as aliases for scripts/test.py", () => {
    const makefile = read("Makefile");
    const aliases = ["test", "test-unit", "test-coverage", "test-integration", "test-browser", "test-api",
      "test-api-breaking", "test-api-floors", "test-api-version", "test-mutation", "lint", "typecheck", "db-drift", "db-upgrade"];
    for (const target of aliases) {
      const recipe = makefile.match(new RegExp(`^${target}:\\n((?:\\t.*\\n)+)`, "m"));
      expect(recipe, `make ${target}`).not.toBeNull();
      for (const line of recipe![1].trim().split("\n")) {
        expect(line.trim(), `make ${target}`).toMatch(/^\$\(TEST\) (?:run|check) /);
      }
    }
  });
});

describe("scripts/release.sh", () => {
  it("prints its help, and refuses an unknown option or a missing tag", () => {
    expect(runScript("scripts/release.sh", "--help").status).toBe(0);
    expect(runScript("scripts/release.sh", "--no-such-option").status).toBe(2);
    expect(runScript("scripts/release.sh").status).toBe(2);
  });

  it("accepts --force", () => {
    const result = runScript("scripts/release.sh", "--force");
    expect(result.stderr).toContain("--tag is required");
  });
});

describe("the release version", () => {
  // v0.25.1 was tagged on a commit whose package.json said 0.25.0, so its image reported
  // 0.25.0 and the update check offered every household the release it already ran.
  it("is stamped into the image before next build bundles package.json", () => {
    const build = read("docker/Dockerfile").split(/^FROM deps AS build$/m)[1].split(/^FROM /m)[0];
    const stamp = build.indexOf('npm pkg set "version=$APP_VERSION"');
    expect(build).toMatch(/^ARG APP_VERSION$/m);
    expect(stamp).toBeGreaterThan(build.indexOf("COPY . ."));
    expect(stamp).toBeLessThan(build.indexOf("next build"));
  });

  it("is the tag's on both release paths", () => {
    expect(read("scripts/release.sh")).toContain('--build-arg "APP_VERSION=$version"');
    const workflow = read(".github/workflows/release.yml");
    expect(workflow).toContain('echo "APP_VERSION=${GITHUB_REF_NAME#v}" >> "$GITHUB_ENV"');
    expect(workflow).toContain("build-args: APP_VERSION=${{ env.APP_VERSION }}");
  });

  it("builds layers that keep their digests while their files do not change, on both release paths", () => {
    const epoch = "git log -1 --format=%ct -- docker/Dockerfile pnpm-lock.yaml";
    const script = read("scripts/release.sh");
    expect(script).toContain(`SOURCE_DATE_EPOCH="$(${epoch})"`);
    expect(script).toMatch(/--output "type=image,.*,push=true,rewrite-timestamp=true"/);
    const workflow = read(".github/workflows/release.yml");
    expect(workflow).toContain(`echo "SOURCE_DATE_EPOCH=$(${epoch})" >> "$GITHUB_ENV"`);
    expect(workflow).toMatch(/outputs: type=image,.*,rewrite-timestamp=true$/m);
  });

  it("opens a PR bringing main's package.json up to a newer stable tag", () => {
    const job = read(".github/workflows/release.yml").split(/^  version-pr:$/m)[1];
    expect(job).toBeDefined();
    expect(job).toContain('npm pkg set "version=$tag_version"');
    expect(job).toContain("openapi/familyfi.v1.yaml");
    expect(job).toContain("src/lib/api-compat.ts");
    expect(job).toContain(`{base: "main", head: $head, title: $title, body: $body}`);
    // release/ holds only production lines (docs/operations.md, Releases).
    expect(job).toContain('branch="version-bump/$tag_version"');
    expect(job).not.toMatch(/branch="release\//);
  });
});

describe("the cloudflared bump", () => {
  it("opens a PR from the update script's pin", () => {
    const workflow = read(".github/workflows/cloudflared.yml");
    expect(workflow).toContain('version="$(scripts/update-cloudflared.sh)"');
    expect(workflow).toContain(`{base: "main", head: $head, title: $title, body: $body}`);
  });

  it("refuses a version that is not one", () => {
    expect(runScript("scripts/update-cloudflared.sh", "latest; rm -rf /").status).toBe(2);
  });
});

describe("reusable workflows", () => {
  // In a called workflow `github.workflow` is the caller's name, so two workflows one run
  // calls (release.yml calls ci.yml and container.yml) would share a concurrency group and
  // cancel each other's jobs. Each names itself in its group instead.
  it("keep a concurrency group of their own when called", () => {
    const groups = workflows
      .filter((file) => /^\s+workflow_call:/m.test(read(file)))
      .map((file) => read(file).match(/^concurrency:\n\s+group: (.+)$/m)?.[1]);
    expect(groups.length).toBeGreaterThan(1);
    for (const group of groups) expect(group).toBeDefined();
    expect(new Set(groups).size).toBe(groups.length);
  });
});

describe("ci.yml's documentation-only skip", () => {
  // A pull request whose every file matches `docs=` skips contract, verify and browser, so no file a
  // test, lint, the build or a route reads may match it.
  const pattern = read(".github/workflows/ci.yml").match(/^\s+docs='(.+)'$/m)?.[1];
  const docs = new RegExp(pattern ?? "(?!)");
  const readPattern = read(".github/workflows/ci.yml").match(/^\s+read='(.+)'$/m)?.[1];
  const prose = { test: (file: string) => docs.test(file) && !new RegExp(readPattern ?? "(?!)").test(file) };

  it("skips prose", () => {
    expect(pattern).toBeDefined();
    for (const file of ["docs/design.md", "docs/images/x.png", "README.md", "CONTRIBUTING.md", ".agents/skills/release/SKILL.md"]) {
      expect(file).toMatch(docs);
    }
  });

  it("never skips a file something reads", () => {
    const readers = [
      "AGENTS.md", // tests/unit/invariants.test.ts
      "docs/invariants.md", // tests/unit/invariants.test.ts
      "scripts/agent-guard.py", // tests/unit/agent-guard.test.ts
      "openapi/agent-guide.md", // src/app/agents.md/route.ts
      ...readdirSync(path.join(repoRoot, ".claude/agents")).map((f) => `.claude/agents/${f}`), // reviewer-agents.test.ts
      "tests/fixtures/unifi/README.md", // repository-hygiene.test.ts
      "docs/.env", // repository-hygiene.test.ts
      "src/docs/x.md",
      "package.json",
      ".github/workflows/ci.yml",
    ];
    expect(readPattern).toBeDefined();
    for (const file of readers) expect(prose.test(file), file).toBe(false);
  });

  // A job skipped by its `if` reports success to a required check. A bare `needs` would also skip
  // every job when `changes` failed, so each runs unless changes said documentation only, and a
  // failed changes job runs everything. None waits for another, so none waits for contract.
  it("runs contract, verify and browser unless only documentation changed, and database unless nothing it reads did", () => {
    const ci = read(".github/workflows/ci.yml");
    for (const [job, output] of [["contract", "code"], ["verify", "code"], ["browser", "code"], ["database", "database"]]) {
      const body = ci.match(new RegExp(`^  ${job}:\\n((?:    .*\\n|\\s*\\n)+?)    steps:`, "m"))?.[1];
      expect(body, job).toContain("needs: changes");
      expect(body, job).toContain(`if: \${{ !cancelled() && needs.changes.outputs.${output} != 'false' }}`);
    }
  });
});

describe("Buildx setup", () => {
  // v0.32.0's container job lost its moby/buildkit pull to a sibling job on the same daemon:
  // "failed to lease content: NotFound: lease ... not found".
  it("tries a BuildKit pull a second time, or pulls none", () => {
    for (const file of workflows) {
      for (const step of read(file).split(/^\s+- /m).filter((s) => s.includes("docker/setup-buildx-action"))) {
        expect(step, file).toMatch(/driver: docker\s*$/m);
      }
    }
    const action = read(".github/actions/setup-buildx/action.yml");
    expect(action.match(/uses: docker\/setup-buildx-action@/g)).toHaveLength(2);
    expect(action).toMatch(/id: first\s+uses: docker\/setup-buildx-action@\S+\s+continue-on-error: true/);
    expect(action).toContain("if: steps.first.outcome == 'failure'");
  });
});

describe("scripts/ paths", () => {
  const sources = [
    ...workflows,
    ".github/actions/runner-cleanup/action.yml",
    ".github/actions/setup-buildx/action.yml",
    ".githooks/pre-push",
    "package.json",
    "Makefile",
    "docker/Dockerfile",
    "prisma.config.ts",
    "tests/playwright.config.ts",
    "scripts/release.sh",
    "scripts/runtime/docker-entrypoint.sh",
    ...readdirSync(path.join(repoRoot, "scripts/testing"))
      .filter((f) => f.endsWith(".py"))
      .map((f) => `scripts/testing/${f}`),
  ];

  it("exist wherever they are named", () => {
    for (const source of sources) {
      for (const [named] of read(source).matchAll(SCRIPT_PATH)) {
        expect(existsSync(path.join(repoRoot, named)), `${source} names ${named}`).toBe(true);
      }
    }
  });
});

describe("scripts/ci/runner-cleanup.sh", () => {
  /** The docker commands the cleanup runs while `workers` jobs share the daemon and `freeGiB` is free. */
  function dockerCalls(workers: number, freeGiB: number, lock?: string) {
    const bin = mkdtempSync(path.join(os.tmpdir(), "familyfi-cleanup-"));
    try {
      const fake = (name: string, body: string) => {
        writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`);
        chmodSync(path.join(bin, name), 0o755);
      };
      fake("docker", `echo "$*" >> "${bin}/calls"`);
      fake("pgrep", `echo ${workers}`);
      fake("df", `echo "Filesystem 1024-blocks Used Available Capacity Mounted"; echo "/dev/root 128000000 1 ${freeGiB * 1024 * 1024} 1% /"`);
      fake("sudo", "exit 1");
      fake("find", "exit 0");
      const result = spawnSync("sh", [path.join(repoRoot, "scripts/ci/runner-cleanup.sh")], {
        cwd: repoRoot,
        encoding: "utf8",
        // Only the fake directory: never this machine's caches, /tmp or Docker.
        env: { NODE_ENV: "test", PATH: `${bin}:/usr/bin:/bin`, HOME: bin, FAMILYFI_DOCKER_LOCK: lock ?? path.join(bin, "lock") },
      });
      expect(result.status).toBe(0);
      return existsSync(path.join(bin, "calls")) ? readFileSync(path.join(bin, "calls"), "utf8").trim().split("\n") : [];
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  }

  // v0.30.1's release lost its container job when a sibling job's cleanup removed
  // moby/buildkit mid-pull: "failed commit on ref ...: lease does not exist".
  it("keeps tagged images while another job shares the daemon", () => {
    const calls = dockerCalls(2, 80);
    expect(calls).toContain("image prune --force --filter until=24h");
    expect(calls.filter((c) => c.startsWith("image prune --all"))).toEqual([]);
    expect(calls.filter((c) => c.startsWith("system prune"))).toEqual([]);
  });

  it("removes old tagged images anyway when the disk runs low", () => {
    expect(dockerCalls(2, 10)).toContain("image prune --all --force --filter until=24h");
  });

  // Every "lease does not exist" failure since that release had a sibling's prune running beside it.
  it.runIf(process.platform === "linux")("prunes nothing while another job holds the lock to download an image", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "familyfi-lock-"));
    const lock = path.join(dir, "lock");
    const dockerLock = (...args: string[]) =>
      spawnSync("sh", [path.join(repoRoot, "scripts/ci/docker-lock.sh"), ...args], {
        encoding: "utf8",
        env: { ...process.env, FAMILYFI_DOCKER_LOCK: lock },
      }).stdout.trim();
    const holder = dockerLock("hold");
    try {
      expect(holder).toMatch(/^\d+$/);
      for (const workers of [1, 2]) expect(dockerCalls(workers, 10, lock)).toEqual([]);
    } finally {
      dockerLock("release", holder);
    }
    try {
      expect(dockerCalls(1, 80, lock)).toContain("system prune --all --force --volumes");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("prunes everything when it is the only job", () => {
    expect(dockerCalls(1, 80)).toContain("system prune --all --force --volumes");
  });

  /** Whether the runner's pnpm store survives a cleanup with `freeGiB` free, the store `ageDays` old. */
  function storeKept(freeGiB: number, ageDays: number) {
    const bin = mkdtempSync(path.join(os.tmpdir(), "familyfi-cleanup-"));
    try {
      const store = path.join(bin, "pnpm-store");
      mkdirSync(path.join(store, "v10"), { recursive: true });
      const then = new Date(Date.now() - ageDays * 86_400_000);
      utimesSync(store, then, then);
      const fake = (name: string, body: string) => {
        writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`);
        chmodSync(path.join(bin, name), 0o755);
      };
      fake("docker", "exit 0");
      fake("pgrep", "echo 1");
      fake("df", `echo "Filesystem 1024-blocks Used Available Capacity Mounted"; echo "/dev/root 128000000 1 ${freeGiB * 1024 * 1024} 1% /"`);
      fake("sudo", "exit 1");
      // Only the store's own age is looked up; never this machine's /tmp or tool caches.
      fake("find", `case " $* " in *" -maxdepth 0 "*) exec /usr/bin/find "$@" ;; esac; exit 0`);
      const result = spawnSync("sh", [path.join(repoRoot, "scripts/ci/runner-cleanup.sh")], {
        cwd: repoRoot,
        encoding: "utf8",
        env: { NODE_ENV: "test", PATH: `${bin}:/usr/bin:/bin`, HOME: bin, FAMILYFI_DOCKER_LOCK: path.join(bin, "lock"), npm_config_store_dir: store },
      });
      expect(result.status).toBe(0);
      return existsSync(store);
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  }

  // Emptying the store and restoring the 500 MB Actions cache into it took up to five minutes a job.
  it("keeps the runner's pnpm store between jobs, starting it over weekly or when the disk runs low", () => {
    expect(storeKept(80, 1)).toBe(true);
    expect(storeKept(80, 8)).toBe(false);
    expect(storeKept(10, 1)).toBe(false);
  });
});

describe("the :next and :latest tracks", () => {
  // Every release lands on :next as a Pre-release. Only promote.yml moves :latest, when a release
  // stops being a Pre-release, to the image its notes name; and never back to an older release.
  const node = (script: string, args: string[], input: string) =>
    spawnSync(process.execPath, [path.join(repoRoot, script), ...args], { cwd: repoRoot, encoding: "utf8", input });
  const digest = `sha256:${"a".repeat(64)}`;
  const built = (tag: string, prerelease: boolean) => ({
    tag_name: tag,
    prerelease,
    draft: false,
    body: `Image: \`ghcr.io/nickberardi/familyfi@${digest}\` (linux/amd64 and linux/arm64).\n\n## What's Changed`,
  });
  const plan = (tag: string, releases: unknown[]) =>
    node("scripts/ci/promote-plan.mjs", [tag, "nickberardi/FamilyFi"], JSON.stringify(releases));

  it("moves :next only to the newest tag, in SemVer order", () => {
    const newest = (tags: string[]) => node("scripts/ci/newest-tag.mjs", [], tags.join("\n")).stdout.trim();
    expect(newest(["v0.40.0", "v0.39.1", "v0.9.0", "build"])).toBe("v0.40.0");
    expect(newest(["v1.0.0-rc.2", "v1.0.0", "v1.0.0-rc.10"])).toBe("v1.0.0");
    expect(newest(["v1.0.0-rc.2", "v1.0.0-rc.10", "v0.99.0"])).toBe("v1.0.0-rc.10");
    expect(newest(["v0.10.0", "v0.9.9"])).toBe("v0.10.0");
  });

  it("promotes a full release by the digest in its notes, even behind the newest Pre-release", () => {
    const result = plan("v0.38.0", [built("v0.40.0", true), built("v0.38.0", false), built("v0.37.0", false)]);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`digest=${digest}\nminor=0.38\nlatest=true\n`);
  });

  it("moves only its line's tag to a fix behind a newer full release, and never a line's tag back", () => {
    const fix = plan("v0.38.1", [built("v0.39.0", false), built("v0.38.1", false), built("v0.38.0", false)]);
    expect(fix.status).toBe(0);
    expect(fix.stdout).toBe(`digest=${digest}\nminor=0.38\nlatest=false\n`);
    expect(fix.stderr).toContain("v0.38.1 is older than v0.39.0, which is already a full release, so only :0.38 moves to it.");

    const behindLatest = node("scripts/ci/promote-plan.mjs", ["v0.37.1", "nickberardi/familyfi", "v0.38.0"], JSON.stringify([built("v0.37.1", false)]));
    expect(behindLatest.status).toBe(0);
    expect(behindLatest.stdout).toContain("latest=false");

    const older = plan("v0.38.0", [built("v0.38.1", false), built("v0.38.0", false)]);
    expect(older.status).toBe(1);
    expect(older.stderr).toContain("v0.38.0 is older than v0.38.1, which is already a full release, so :latest and :0.38 stay where they are.");
  });

  it("leaves a full release whose image is still building to the Release workflow when it fires on the label", () => {
    const building = { ...built("v0.42.1", false), body: "## What's Changed" };
    const later = node("scripts/ci/promote-plan.mjs", ["--if-built", "v0.42.1", "nickberardi/familyfi"], JSON.stringify([building]));
    expect(later.status).toBe(0);
    expect(later.stdout).toBe("");
    expect(later.stderr).toContain("the Release workflow promotes it once it is");
    // By hand it says why nothing moved.
    expect(plan("v0.42.1", [building]).status).toBe(1);

    const release = read(".github/workflows/release.yml");
    expect(release).toMatch(/promote:\n {4}needs: manifest\n {4}if: needs\.manifest\.outputs\.full == 'true'[\s\S]*?uses: \.\/\.github\/workflows\/promote\.yml/);
    const promote = read(".github/workflows/promote.yml");
    expect(promote).toContain("  workflow_call:\n");
    expect(promote).toContain("IF_BUILT: ${{ github.event_name == 'release' && '--if-built' || '' }}");
    expect(promote).toContain('node scripts/ci/promote-plan.mjs $IF_BUILT "$TAG"');
    // By hand it ignores what :latest runs now, so a mistaken promotion can be undone.
    expect(promote).toContain('if [ "$GITHUB_EVENT_NAME" = workflow_dispatch ]; then current=""; fi');
  });

  it("refuses a Pre-release, a release whose notes name no image, and one older than a full release", () => {
    const pre = plan("v0.40.0", [built("v0.40.0", true)]);
    expect(pre.status).toBe(1);
    expect(pre.stderr).toContain("v0.40.0 is still a Pre-release");

    const unnamed = plan("v0.38.0", [{ ...built("v0.38.0", false), body: "Image: `ghcr.io/nickberardi/familyfi:0.38.0`" }]);
    expect(unnamed.status).toBe(1);
    expect(unnamed.stderr).toContain("v0.38.0's notes name no image");

    const older = plan("v0.37.0", [built("v0.37.1", false), built("v0.37.0", false)]);
    expect(older.status).toBe(1);
    expect(older.stderr).toContain("v0.37.0 is older than v0.37.1");

    expect(plan("v0.39.0", [built("v0.38.0", false)]).stderr).toContain("GitHub has no release for v0.39.0");

    // Before the first promotion :latest runs a build no full release names.
    const behind = node("scripts/ci/promote-plan.mjs", ["v0.38.0", "nickberardi/familyfi", "v0.38.1"], JSON.stringify([built("v0.38.0", false)]));
    expect(behind.status).toBe(1);
    expect(behind.stderr).toContain("v0.38.0 is older than v0.38.1, which :latest already runs");
    const again = node("scripts/ci/promote-plan.mjs", ["v0.38.0", "nickberardi/familyfi", "v0.38.0"], JSON.stringify([built("v0.38.0", false)]));
    expect(again.status).toBe(0);
  });

  it("never promotes an odd minor since 2.0, which release.yml keeps a Pre-release", () => {
    // The operator's rule: odd minors (2.1, 2.3) are pre-release lines on :next, even minors full releases.
    const line = (tag: string) => isPreReleaseLine(parseTag(tag)!);
    expect(["v2.1.0", "v2.3.1", "v3.5.12"].filter(line)).toHaveLength(3);
    expect(["v2.0.0", "v2.2.6", "v2.4.0", "v1.1.1", "v0.39.0"].filter(line)).toEqual([]);
    const release = read(".github/workflows/release.yml");
    expect(release).toContain('node scripts/ci/release-line.mjs "$GITHUB_REF_NAME"');
    expect(release).toContain("'{body: $body, prerelease: true}'");
  });

  it("prints a tag's line for release.yml, and refuses what is not a tag", () => {
    expect(["v2.3.1", "v2.4.0"].map((tag) => node("scripts/ci/release-line.mjs", [tag], "").stdout)).toEqual(["pre-release\n", "full\n"]);
    expect(node("scripts/ci/release-line.mjs", ["2.3.1"], "").status).toBe(2);
  });

  it("refuses to promote an odd minor, its image built or not, and promotes an even one past it", () => {
    const odd = plan("v2.3.1", [built("v2.3.1", false), built("v2.2.6", false)]);
    expect(odd.status).toBe(1);
    expect(odd.stdout).toBe("");
    expect(odd.stderr).toContain("v2.3.1 is on the 2.3 line, an odd minor");
    // On the label too, before its image exists.
    const building = { ...built("v2.3.1", false), body: "## What's Changed" };
    expect(node("scripts/ci/promote-plan.mjs", ["--if-built", "v2.3.1", "nickberardi/familyfi"], JSON.stringify([building])).status).toBe(1);

    const even = plan("v2.4.0", [built("v2.4.0", false), built("v2.3.1", true)]);
    expect(even.status).toBe(0);
    expect(even.stdout).toBe(`digest=${digest}\nminor=2.4\nlatest=true\n`);
  });

  it("is moved to :latest by promote.yml alone, and every release starts as a Pre-release", () => {
    const latest = /:latest\b/;
    const pushes = (text: string) => text.split("\n").filter((line) => /--tag\b|-t\b/.test(line) && latest.test(line));
    for (const file of [...workflows.filter((f) => !f.endsWith("promote.yml")), "scripts/release.sh"]) {
      expect(pushes(read(file)), file).toEqual([]);
      expect(read(file), file).not.toMatch(/type=raw,value=latest|image:latest"/);
    }
    const promote = read(".github/workflows/promote.yml");
    expect(promote).toMatch(/^on:\n {2}release:\n {4}types: \[released\]$/m);
    expect(promote).toContain('tags=(--tag "$image:${{ steps.plan.outputs.minor }}")');
    expect(promote).toMatch(/if \[ "\$\{\{ steps\.plan\.outputs\.latest \}\}" = "true" \]; then\n\s+tags\+=\(--tag "\$image:latest"\)/);
    expect(read(".github/workflows/release.yml")).toContain("body: $body, prerelease: true}");
    expect(read("scripts/release.sh")).toContain('--title "$tag" --prerelease --notes');
  });

  it("names the image in one line at the end of the notes, after what changed", () => {
    for (const file of [".github/workflows/release.yml", "scripts/release.sh"]) {
      const text = read(file);
      expect(text, file).toContain("(linux/amd64 and linux/arm64).\"");
      expect(text, file).not.toContain("Every release is on");
      expect(text, file).not.toMatch(/notes="Image:|header="Image:/);
      expect(text, file).toContain("generate-notes");
    }
    expect(read(".github/workflows/release.yml")).toContain('"$body$footer"');
    expect(read("scripts/release.sh")).toMatch(/--notes "\$\{(rest|generated):\+\$\1\$gap\}\$footer"/);
  });

  it("publishes a build by its digest, tagging nothing but :next", () => {
    for (const file of [".github/workflows/release.yml", "scripts/release.sh"]) {
      const tags = [...read(file).matchAll(/--tag "\$image([:@][^"]*)"/g)].map((match) => match[1]);
      expect(new Set(tags), file).toEqual(new Set(file.endsWith(".yml") ? ["@$digest", ":next"] : [":next"]));
    }
    expect(read("scripts/release.sh")).toContain("push-by-digest=true");
  });
});

