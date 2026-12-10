#!/usr/bin/env node
// Prints "true" when the pull request carries the label, "false" otherwise. A job reads a label with
// this rather than from its event: a re-run reuses the event's payload, so a label added after the
// push would never be seen there.
//
// Usage: node scripts/ci/pr-has-label.mjs <label>   (GITHUB_REPOSITORY, PR_NUMBER, GH_TOKEN from CI)

const [label] = process.argv.slice(2);
const { GITHUB_REPOSITORY: repo, PR_NUMBER: pr, GH_TOKEN: token } = process.env;
if (!label || !repo || !pr) {
  console.log("false");
} else {
  const read = () =>
    fetch(`https://api.github.com/repos/${repo}/issues/${pr}/labels?per_page=100`, {
      headers: { Accept: "application/vnd.github+json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  // One more try after a moment, so a passing GitHub error doesn't fail a run.
  let response = await read().catch(() => null);
  if (!response?.ok) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    response = await read();
  }
  if (!response.ok) throw new Error(`Reading the labels of #${pr} failed: ${response.status}`);
  const labels = await response.json();
  console.log(String(labels.some((each) => each.name === label)));
}
