#!/usr/bin/env node
// The "Locked files" check (.github/workflows/locked-files.yml): a pull request that changes how
// agents are instructed, guarded or checked fails until the operator adds the `rules_approved`
// label. An agent once turned the operator's one-time answer into a standing exception in the
// release scripts; docs/agent-rules.md (Changing the rules) in familyfi has the rule this backs up.
//
// The label covers the locked files as they were when it was added. The check writes them down in a
// comment, and when one changes later it takes the label off again.
//
// It runs from the default branch (`pull_request_target`), so a pull request can't change the check
// that judges it, and it only reads the pull request through GitHub's API: never check out or run
// its code here. The same file is copied into every FamilyFi repository with a check; change it in
// familyfi first and copy it across.
//
// Usage: node .github/locked-files.mjs   (GITHUB_REPOSITORY, PR_NUMBER, EVENT_ACTION, EVENT_LABEL,
// EVENT_HEAD and GH_TOKEN from the workflow)

import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

export const LABEL = "rules_approved";
const MARKER = "<!-- locked-files:";
const BOT = "github-actions[bot]";

const LOCKED = [
  // What agents are told, and the hooks that hold them to it.
  /(^|\/)(AGENTS|CLAUDE)(\.local|\.override)?\.md$/,
  /(^|\/)\.(agents|claude|codex|githooks)\//,
  /^scripts\/agent-guard\.py$/,
  /^docs\/(agent-rules|invariants|lean-rules|philosophy)\.md$/,
  // The checks and the release machinery.
  /^\.github\/(workflows|actions)\//,
  /^\.github\/[^/]+\.(mjs|sh)$/,
  /^\.github\/dependabot\.yml$/,
  /^scripts\/ci\//,
  /^scripts\/test\.py$/,
  /^scripts\/testing\/.+\.py$/,
  /^scripts\/check-[^/]+$/,
  /^scripts\/release(\.sh$|\/)/,
  /^eslint\.config\.[^/]+$/,
  /^ruff\.toml$/,
  /^(tests\/)?(vitest|stryker|playwright)(\.[a-z]+)*\.config\.[^/]+$/,
  /^tests\/pytest\.ini$/,
  // The tests that hold those in place.
  /^tests\/(unit|repo)\/(agent-guard|ci-scripts|invariants|locked-files|release-config|repository-hygiene|reviewer-agents|store-release)\.test\.ts$/,
  /^tests\/(test_agents|test_app_[^/]+)\.py$/,
  /^tests\/locked-files\.test\.mjs$/,
  /^scripts\/tests\//,
  /^tests\/release\//,
];
const WORKFLOW = /^\.github\/(workflows|actions)\//;

export const isLocked = (file) => LOCKED.some((pattern) => pattern.test(file));

/** The locked files a pull request changes, a renamed one's old name included. */
export const lockedFiles = (files) =>
  files.filter((file) => isLocked(file.filename) || (file.previous_filename && isLocked(file.previous_filename)));

/** Names the exact contents of the locked files, so any later change to one shows. */
export function fingerprint(locked) {
  const lines = locked.map((file) => [file.status, file.previous_filename ?? "", file.filename, file.sha].join("\t"));
  return createHash("sha256").update(lines.sort().join("\n")).digest("hex");
}

/**
 * What to do about a pull request.
 *
 * `labelledAt` is when the label now on was added (null when it is off), and `approval` the check's
 * newest record, `{ hash, at }`. The label is newer than the record until the run that the label
 * started has written one, so any other run waits for it. `ownLabelEvent` says this is that run, and
 * `headMoved` that a commit was pushed after the label.
 */
export function decide({ locked, truncated, dependabot, labelledAt, approval, ownLabelEvent, headMoved }) {
  if (truncated) return { pass: false, reason: "too-many-files" };
  if (locked.length === 0) return { pass: true, reason: "none-locked" };
  // Dependabot's weekly update moves the version of an action in a workflow, and nothing else here.
  if (dependabot && locked.every((file) => WORKFLOW.test(file.filename))) return { pass: true, reason: "dependabot" };
  if (!labelledAt) return { pass: false, reason: "not-approved" };
  if (approval?.hash === fingerprint(locked)) return { pass: true, reason: "approved" };
  if (approval && approval.at >= labelledAt) return { pass: false, reason: "changed-since", removeLabel: true };
  if (!ownLabelEvent) return { pass: false, reason: "not-recorded", wait: true };
  // This run may be older than the label now on, so it leaves the label alone.
  if (headMoved) return { pass: false, reason: "moved-first" };
  return { pass: true, reason: "approved", record: true };
}

/** The check's own newest record. Anyone else's comment counts for nothing. */
export function newestApproval(comments) {
  const own = comments.filter((comment) => comment.user?.login === BOT && comment.body?.startsWith(MARKER)).at(-1);
  const hash = own?.body.slice(MARKER.length).match(/^ ([0-9a-f]{64}) -->/)?.[1];
  return hash ? { hash, at: own.created_at } : null;
}

const REASONS = {
  "too-many-files":
    "This pull request changes more files than GitHub lists, so the check can't tell whether one is locked. Split it.",
  "none-locked": "No locked file changes.",
  dependabot: "Dependabot's update to the workflows' actions.",
  "not-approved": `Only the operator clears this, by adding the \`${LABEL}\` label. Agents never add it.`,
  approved: `The operator added \`${LABEL}\` for these files as they are.`,
  "not-recorded": `\`${LABEL}\` is on, but the run it started has not written down what it covers. Re-run that one, then this one; or the operator takes the label off and adds it again.`,
  "moved-first": `A commit was pushed before \`${LABEL}\` was written down, so it covers nothing. The operator takes it off and adds it again.`,
  "changed-since": `A locked file changed after the operator added \`${LABEL}\`, so the label is off again. Only the operator adds it back.`,
};

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const number = process.env.PR_NUMBER;
  const token = process.env.GH_TOKEN;
  if (!repo || !number || !token) throw new Error("GITHUB_REPOSITORY, PR_NUMBER and GH_TOKEN are needed");

  const api = async (path, init = {}) => {
    const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
      ...init,
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` },
    });
    if (!response.ok && !(init.method === "DELETE" && response.status === 404)) {
      throw new Error(`${init.method ?? "GET"} ${path} failed: ${response.status}`);
    }
    return init.method === "DELETE" ? null : response.json();
  };
  const all = async (path) => {
    const items = [];
    for (let page = 1; ; page++) {
      const batch = await api(`${path}?per_page=100&page=${page}`);
      items.push(...batch);
      if (batch.length < 100) return items;
    }
  };

  const ownLabelEvent = process.env.EVENT_ACTION === "labeled" && process.env.EVENT_LABEL === LABEL;
  const look = async () => {
    const files = await all(`pulls/${number}/files`);
    // Read after the files: a push between the two then shows as a moved head.
    const pull = await api(`pulls/${number}`);
    const commits = pull.user.login === "dependabot[bot]" ? await all(`pulls/${number}/commits`) : [];
    const events = await all(`issues/${number}/events`);
    const labelled = events.filter((event) => event.event === "labeled" && event.label?.name === LABEL).at(-1);
    const locked = lockedFiles(files);
    const result = decide({
      locked,
      truncated: files.length < pull.changed_files,
      dependabot:
        commits.length > 0 &&
        commits.every((each) => each.author?.login === "dependabot[bot]" && each.commit.verification?.verified),
      labelledAt: pull.labels.some((each) => each.name === LABEL) ? (labelled?.created_at ?? pull.created_at) : null,
      approval: newestApproval(await all(`issues/${number}/comments`)),
      ownLabelEvent,
      headMoved: process.env.EVENT_HEAD !== pull.head.sha,
    });
    return { locked, result };
  };

  let { locked, result } = await look();
  for (let tries = 0; result.wait && tries < 12; tries++) {
    await new Promise((resolve) => setTimeout(resolve, Number(process.env.WAIT_MS ?? 10_000)));
    ({ locked, result } = await look());
  }

  const list = locked.map((file) => `- \`${file.filename}\``).join("\n");
  if (result.record) {
    const body = `${MARKER} ${fingerprint(locked)} -->\nThe \`${LABEL}\` label covers these files as they are now. A later change to one takes the label off.\n\n${list}`;
    await api(`issues/${number}/comments`, { method: "POST", body: JSON.stringify({ body }) });
  }
  if (result.removeLabel) await api(`issues/${number}/labels/${LABEL}`, { method: "DELETE" });

  console.log([REASONS[result.reason], list].filter(Boolean).join("\n\n"));
  if (!result.pass) {
    console.log(`::error title=Locked files::${REASONS[result.reason]}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
