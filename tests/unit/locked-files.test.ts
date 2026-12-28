/**
 * .github/locked-files.mjs fails a pull request that changes agent instructions, the agent guard,
 * the checks or the release machinery until the operator adds the `rules_approved` label, and takes
 * the label off when one of those files changes afterwards.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decide, fingerprint, isLocked, lockedFiles, newestApproval } from "../../.github/locked-files.mjs";

const repoRoot = path.resolve(__dirname, "../..");
const file = (filename: string, sha = "a", more = {}) => ({ filename, sha, status: "modified", ...more });
const given = (more = {}) => ({
  locked: [file("AGENTS.md")], truncated: false, dependabot: false, labelledAt: null as string | null, approval: null as { hash: string; at: string } | null, ownLabelEvent: false, headMoved: false, ...more,
});

describe("the locked list", () => {
  it.each([
    "AGENTS.md", "CLAUDE.md", "docs/AGENTS.md", "AGENTS.override.md", ".agents/skills/release/SKILL.md", ".claude/settings.json", ".claude/agents/reviewer.md",
    ".codex/hooks.json", ".githooks/pre-push", "scripts/agent-guard.py", "scripts/release.sh", "scripts/release/exportOptions.plist",
    "scripts/ci/check-openapi-version.mjs", ".github/workflows/locked-files.yml", ".github/locked-files.mjs", "docs/agent-rules.md",
    "tests/repo/release-config.test.ts", "tests/unit/locked-files.test.ts", "tests/test_agents.py", "tests/test_app_workflow.py", "tests/locked-files.test.mjs", "scripts/tests/test_engine.py",
    "scripts/test.py", "scripts/testing/checks.py", "scripts/check-sharing.mjs", "eslint.config.mjs", "vitest.config.mts", "tests/vitest.coverage.config.ts", "tests/pytest.ini",
  ])("holds %s", (name) => expect(isLocked(name)).toBe(true));

  it.each(["src/lib/display.ts", "docs/api.md", "README.md", "package.json", "tests/unit/rules.test.ts", ".github/PULL_REQUEST_TEMPLATE.md", "scripts/release-notes.md", "scripts/testing/catalog.json"])(
    "leaves %s open", (name) => expect(isLocked(name)).toBe(false));

  it("sees a locked file renamed away", () => {
    const moved = file("docs/old.md", "a", { status: "renamed", previous_filename: "AGENTS.md" });
    expect(lockedFiles([moved, file("src/a.ts")])).toEqual([moved]);
  });
});

describe("the check", () => {
  it("passes a pull request that changes no locked file", () => {
    expect(decide(given({ locked: [] })).pass).toBe(true);
  });

  const [early, late] = ["2026-01-01T00:00:00Z", "2026-01-01T00:01:00Z"];
  const record = (locked: unknown[], at: string) => ({ hash: fingerprint(locked), at });

  it("fails a locked change until the label is added, and writes down what it covers", () => {
    expect(decide(given())).toMatchObject({ pass: false, reason: "not-approved" });
    expect(decide(given({ labelledAt: early, ownLabelEvent: true }))).toMatchObject({ pass: true, record: true });
    expect(decide(given({ labelledAt: early, approval: record([file("AGENTS.md")], late) }))).toEqual({ pass: true, reason: "approved" });
  });

  it("takes the label off when a locked file changes after it", () => {
    const approval = record([file("AGENTS.md", "a")], late);
    expect(decide(given({ locked: [file("AGENTS.md", "b")], labelledAt: early, approval }))).toMatchObject({ pass: false, removeLabel: true });
    expect(decide(given({ locked: [file("AGENTS.md", "a"), file("scripts/release.sh")], labelledAt: early, approval }))).toMatchObject({ pass: false, removeLabel: true });
  });

  it("never records or removes from a label run that an unseen push overtook", () => {
    // The label now on may be a newer one than this run's, so it has to stay.
    expect(decide(given({ labelledAt: late, ownLabelEvent: true, headMoved: true }))).toEqual({ pass: false, reason: "moved-first" });
  });

  it("waits for the label's own run, and never takes a new label off meanwhile", () => {
    const waiting = decide(given({ labelledAt: early }));
    expect(waiting).toMatchObject({ pass: false, wait: true });
    expect(waiting.removeLabel).toBeUndefined();
    // The label is back on after a change: the old record is older than it.
    const again = given({ locked: [file("AGENTS.md", "b")], labelledAt: late, approval: record([file("AGENTS.md", "a")], early) });
    expect(decide(again).removeLabel).toBeUndefined();
    expect(decide({ ...again, ownLabelEvent: true })).toMatchObject({ pass: true, record: true });
  });

  it("lets Dependabot move a workflow's actions, and nothing else", () => {
    expect(decide(given({ dependabot: true, locked: [file(".github/workflows/ci.yml")] })).pass).toBe(true);
    expect(decide(given({ dependabot: true })).pass).toBe(false);
  });

  it("fails when GitHub didn't list every file", () => {
    expect(decide(given({ truncated: true, locked: [], labelledAt: early })).pass).toBe(false);
  });

  it("believes only its own newest comment", () => {
    const [one, two] = ["1".repeat(64), "2".repeat(64)];
    const comment = (login: string, hash: string) => ({ user: { login }, created_at: "t", body: `<!-- locked-files: ${hash} -->\ntext` });
    expect(newestApproval([comment("nickberardi", one)])).toBeNull();
    expect(newestApproval([comment("github-actions[bot]", one), comment("github-actions[bot]", two), comment("nickberardi", one)])).toEqual({ hash: two, at: "t" });
  });
});

describe("the workflow", () => {
  const workflow = readFileSync(path.join(repoRoot, ".github/workflows/locked-files.yml"), "utf8");

  it("runs from the default branch, and never takes the pull request's code", () => {
    expect(workflow).toMatch(/^ {2}pull_request_target:$/m);
    expect(workflow).not.toMatch(/^\s+ref:/m);
    expect(workflow).not.toMatch(/^concurrency:/m);
  });

  it("runs a script that exists", () => {
    expect(existsSync(path.join(repoRoot, ".github/locked-files.mjs"))).toBe(true);
  });
});
