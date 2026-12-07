/**
 * scripts/agent-guard.py is the hook Claude Code (.claude/settings.json) and Codex
 * (.codex/hooks.json) run before a shell command or a GitHub merge tool. It blocks what the agent
 * rules keep for the operator (direct merges, pushes to main or a production branch, plain
 * force-pushes) and lets everyday work through: pushing an agent's own branch, tags, auto-merge.
 */

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "../..");
const script = path.join(repoRoot, "scripts/agent-guard.py");

function run(tool: string, command: string) {
  const input = JSON.stringify({ tool_name: tool, tool_input: { command }, cwd: repoRoot });
  return spawnSync("python3", ["-I", script], { input, encoding: "utf8" });
}

describe("agent guard", () => {
  it.each([
    "git push origin main",
    "git push origin HEAD:main",
    "git push origin +release/2.2",
    "git -C ../familyfi-mobile push origin HEAD:refs/heads/main",
    "cd docs && git push --force origin claude/x",
    "git push -fu origin claude/x",
    "gh pr merge 12 --rebase",
    "gh api -X PUT repos/nickberardi/familyfi/pulls/5/merge -f merge_method=rebase",
    "gh api --method PATCH repos/nickberardi/familyfi/git/refs/heads/main -f sha=abc",
    "git push origin +claude/x",
    "git push -o ci.skip origin main",
    "git push origin --delete main",
    "git push origin :main",
    "gh pr merge 12 --admin --auto",
    "git status\ngit push origin main",
    "git status\ngh pr merge 3 --rebase",
    "git push \\\n  origin main",
    "git push --repo origin HEAD:main",
    "git push --repo=origin HEAD:main",
    "gh -R nickberardi/familyfi pr merge 12 --rebase",
    "gh --repo=nickberardi/familyfi pr merge 12",
    "git push origin --branches",
    "git commit -F - <<'EOF' && git push origin main\nA commit message\nEOF",
    'bash -c "git push origin main"',
    "timeout 60 git push origin main",
    "gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }'",
  ])("blocks %s", (command) => {
    const result = run("Bash", command);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("agent rules");
  });

  it.each([
    "git push -u origin claude/project-thread-x",
    "git push --force-with-lease origin claude/x",
    "git tag -a v2.3.4 -m v2.3.4 && git push origin v2.3.4",
    "git push origin release/version-2.3.4",
    "gh pr merge 12 --auto --rebase",
    "gh pr merge 12 --disable-auto",
    "git push origin fix/2.2-search release/2.2-fix",
    "gh api -X POST repos/nickberardi/familyfi/git/refs -f ref=refs/heads/release/2.4 -f sha=abc",
    "git commit -F - <<'EOF'\nguard: blocks; git push origin main\nEOF",
    "gh api -X PUT repos/nickberardi/familyfi/pulls/5/ccr/auto_merge -f merge_method=rebase",
    "echo 'git push origin main'",
    "git status\ngit push -u origin claude/x",
    "gh -R nickberardi/familyfi pr merge 12 --auto --rebase",
    'sh -c "git status"',
    "timeout 60 git push -u origin claude/x",
    "gh api graphql -f query='mutation { enablePullRequestAutoMerge(input: {pullRequestId: \"x\"}) { clientMutationId } }'",
    "git push origin --tags",
    "git push --repo origin claude/x",
    'git commit -m "first line\ngit push origin main"',
    "pnpm test",
  ])("allows %s", (command) => {
    expect(run("Bash", command).status).toBe(0);
  });

  it("blocks a GitHub merge tool", () => {
    expect(run("mcp__github__merge_pull_request", "").status).toBe(2);
  });

  it("runs from both tools' settings", () => {
    const claude = readFileSync(path.join(repoRoot, ".claude/settings.json"), "utf8");
    const codex = readFileSync(path.join(repoRoot, ".codex/hooks.json"), "utf8");
    for (const settings of [claude, codex]) {
      expect(settings).toContain("scripts/agent-guard.py");
      expect(settings).toContain("merge_pull_request");
    }
    // A hook that fails to start must not let the call through.
    expect(JSON.parse(claude).hooks.PreToolUse[0].hooks[0].onFailure).toBe("block");
  });
});
