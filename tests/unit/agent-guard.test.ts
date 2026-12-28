/**
 * scripts/agent-guard.py is the hook Claude Code (.claude/settings.json) and Codex
 * (.codex/hooks.json) run before a shell command or a GitHub merge tool. It blocks what the agent
 * rules keep for the operator (merges, turning on auto-merge, pushes to main or a production branch, plain
 * force-pushes, labels that record the operator's approval) and lets everyday work through: pushing an agent's own branch, tags.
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
    "gh pr merge 12 --auto --rebase",
    "gh api -X PUT repos/nickberardi/familyfi/pulls/5/ccr/auto_merge -f merge_method=rebase",
    "gh -R nickberardi/familyfi pr merge 12 --auto --rebase",
    "gh api graphql -f query='mutation { enablePullRequestAutoMerge(input: {pullRequestId: \"x\"}) { clientMutationId } }'",
    "gh pr -R nickberardi/familyfi merge 12 --auto",
    "for n in 1 2; do gh pr merge $n --auto; done",
    "until gh pr merge 3; do sleep 5; done",
    "bash -lc 'gh pr merge 3'",
    "gh api -X PUT repos/nickberardi/familyfi/pulls/$N/merge",
    "gh pr edit 12 --add-label rules_approved",
    "gh pr edit 12 --add-label=bug,rules_approved",
    "gh -R nickberardi/familyfi issue edit 12 --add-label breaking_api",
    "gh pr create --title x --body y -l api_override",
    "gh pr create --draft --label rules_approved --title x",
    "gh pr create -f --label rules_approved",
    "gh api -X PATCH repos/nickberardi/familyfi/issues/12 --input -",
    "gh issue -R nickberardi/familyfi edit 5 --add-label rules_approved",
    "gh pr edit 12 --add-label 'needs review,rules_approved'",
    "gh pr edit 12 --add-label Rules_Approved",
    "gh api repos/nickberardi/familyfi/issues/12/labels/ -f 'labels[]=rules_approved'",
    "gh api repos/nickberardi/familyfi/issues -f title=x -f 'labels[]=breaking_api'",
    "gh api repos/nickberardi/familyfi/issues/12/labels -f 'labels[]=rules_approved'",
    "gh api -X POST repos/nickberardi/familyfi/issues/12/labels --input labels.json",
    "gh api -X PATCH repos/nickberardi/familyfi/issues/12 -f 'labels[]=rules_approved'",
    "gh api graphql -f query='mutation { addLabelsToLabelable(input: {labelableId: \"x\", labelIds: [\"y\"]}) { clientMutationId } }'",
  ])("blocks %s", (command) => {
    const result = run("Bash", command);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("agent rules");
  });

  it.each([
    "git push -u origin claude/project-thread-x",
    "git push --force-with-lease origin claude/x",
    "git tag -a v2.3.4 -m v2.3.4 && git push origin v2.3.4",
    "git push origin version-bump/2.3.4",
    "gh pr merge 12 --disable-auto",
    "git push origin fix/2.2-search release/2.2-fix",
    "gh api -X POST repos/nickberardi/familyfi/git/refs -f ref=refs/heads/release/2.4 -f sha=abc",
    "git commit -F - <<'EOF'\nguard: blocks; git push origin main\nEOF",
    "echo 'git push origin main'",
    "git status\ngit push -u origin claude/x",
    'sh -c "git status"',
    "timeout 60 git push -u origin claude/x",
    "git push origin --tags",
    "git push --repo origin claude/x",
    'git commit -m "first line\ngit push origin main"',
    "pnpm test",
    "gh pr edit 12 --add-label bug",
    "gh pr edit 12 --remove-label rules_approved",
    "gh pr list --label rules_approved",
    "gh pr create --title 'Lock the rules' --body 'Needs the rules_approved label'",
    "gh api repos/nickberardi/familyfi/issues/12/labels",
    "gh api repos/nickberardi/familyfi/issues/12/comments -f body='This needs rules_approved'",
    "gh api -X PATCH repos/nickberardi/familyfi/pulls/12 -f body='This needs rules_approved'",
    "gh api repos/nickberardi/familyfi/labels -f name=rules_approved",
    "gh api -X PATCH repos/nickberardi/familyfi/pulls/12 --input -",
    "gh pr create --title x --body 'Never run gh pr edit --add-label rules_approved'",
    "gh api -X PATCH repos/nickberardi/familyfi/pulls/12 -f body='Needs the rules_approved label; other labels are fine'",
    "gh api graphql -f query='mutation { updatePullRequest(input: {body: \"needs the rules_approved label\"}) { clientMutationId } }'",
  ])("allows %s", (command) => {
    expect(run("Bash", command).status).toBe(0);
  });

  it("blocks a GitHub merge tool", () => {
    expect(run("mcp__github__merge_pull_request", "").status).toBe(2);
  });

  it("blocks a tool that turns on auto-merge, and lets it be turned off", () => {
    const set = (enabled: boolean) => {
      const input = JSON.stringify({ tool_name: "mcp__ccd_pr__set_auto_merge", tool_input: { enabled }, cwd: repoRoot });
      return spawnSync("python3", ["-I", script], { input, encoding: "utf8" }).status;
    };
    expect(set(true)).toBe(2);
    expect(set(false)).toBe(0);
  });

  it("blocks a GitHub tool that adds the operator's label, and lets other labels through", () => {
    const set = (tool: string, labels: string[]) => {
      const input = JSON.stringify({ tool_name: tool, tool_input: { labels }, cwd: repoRoot });
      return spawnSync("python3", ["-I", script], { input, encoding: "utf8" }).status;
    };
    expect(set("mcp__github__issue_write", ["bug", "rules_approved"])).toBe(2);
    expect(set("mcp__widget_github__issue_write", ["RULES_APPROVED"])).toBe(2);
    expect(set("mcp__github__add_labels_to_issue", ["breaking_api"])).toBe(2);
    expect(set("mcp__github__issue_write", ["bug"])).toBe(0);
    expect(set("mcp__github__remove_label", ["rules_approved"])).toBe(0);
  });

  it("runs from both tools' settings", () => {
    const claude = readFileSync(path.join(repoRoot, ".claude/settings.json"), "utf8");
    const codex = readFileSync(path.join(repoRoot, ".codex/hooks.json"), "utf8");
    for (const settings of [claude, codex]) {
      expect(settings).toContain("scripts/agent-guard.py");
      expect(settings).toContain("merge_pull_request");
      expect(settings).toContain("auto_merge");
      expect(settings).toContain("label");
    }
    // A hook that fails to start must not let the call through.
    expect(JSON.parse(claude).hooks.PreToolUse[0].hooks[0].onFailure).toBe("block");
  });
});
