#!/bin/sh
# Fails when openapi/familyfi.v1.yaml makes a breaking change against the base branch.
# Whether a breaking change ships is the operator's decision (AGENTS.md, OpenAPI
# consumer coordination): BREAKING_API_APPROVED=true, which CI sets from the pull
# request's `breaking_api` label, records that decision and lets the change through.
#
# Usage: sh scripts/ci/check-openapi-breaking.sh [base-ref]
# Without a ref it fetches origin/$BASE_REF (default main), the way CI runs it. With one
# (scripts/test.py passes origin/main) it compares against that ref and fetches nothing.
set -eu

spec=openapi/familyfi.v1.yaml
base_ref="${BASE_REF:-main}"
if [ -n "${RUNNER_TEMP:-}" ]; then
  work="$RUNNER_TEMP"
else
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
fi
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"

if [ $# -gt 0 ]; then
  base_ref="$1"
  base="$1"
else
  git fetch --quiet --depth=1 origin "$base_ref"
  base=FETCH_HEAD
fi
if git diff --quiet "$base" -- "$spec"; then
  echo "$spec is unchanged from $base_ref."
  exit 0
fi
git show "$base:$spec" > "$work/base-openapi.yaml"

{
  echo "### OpenAPI changed"
  echo
  echo "Name the affected endpoints and the apps' work in this pull request. The apps adopt an additive change with their next real change; for a breaking one, open their pull requests beside this one (AGENTS.md, OpenAPI consumer coordination)."
} >> "$summary"
echo "$spec changed: name the affected endpoints and the apps' work in this pull request."

if sh scripts/ci/oasdiff.sh breaking "$work/base-openapi.yaml" "$spec" --fail-on ERR; then
  echo "No breaking changes against $base_ref."
  exit 0
fi
if [ "${BREAKING_API_APPROVED:-false}" = "true" ]; then
  echo "The breaking changes above are approved by the breaking_api label."
  echo "Breaking changes approved by the \`breaking_api\` label." >> "$summary"
  exit 0
fi
echo "Breaking changes against $base_ref (above). The operator decides whether they ship:" >&2
echo "add the breaking_api label to approve them, or make the change compatible." >&2
exit 1
