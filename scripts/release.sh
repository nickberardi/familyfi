#!/usr/bin/env bash
# Publish a release from this machine: what .github/workflows/release.yml does, without the runners.
#
#   scripts/release.sh --tag v0.12.1               # checks and tests, build, push, publish
#   scripts/release.sh --tag v0.12.1 --skip-ci
#   scripts/release.sh --tag v0.12.1 --no-push     # build both architectures, publish nothing
#   scripts/release.sh --tag v0.12.1 --force       # rebuild and push a released tag checked out at HEAD
#
# Options:
#   --tag vX.Y.Z    the release to publish; must start with v, and must not exist on GitHub yet
#                   unless --force
#   --force         allow a tag that already exists, if it is HEAD: rebuild and push its image,
#                   create the GitHub Release if it is missing, and name the new image in its notes;
#                   :next moves only if it is the newest tag
#   --skip-ci       don't run the checks and tests (ci.yml's checks and host tests, and container.yml) first
#   --no-push       build only: no GHCR login, no push, no GitHub Release
#   --allow-dirty   allow uncommitted changes in the working tree (the build uses them)
#   -h, --help      print this help
#
# Steps, as in release.yml: HEAD must be on origin/main; CI passes; one buildx build for
# linux/amd64 and linux/arm64 pushes ghcr.io/<owner>/familyfi by digest, under no tag of its own,
# and moves :next to it for the newest tag; then a Pre-release with generated notes that name the
# image by digest, which creates the tag on GitHub at HEAD. Making it a full release later moves
# :latest and :X.Y to that image (.github/workflows/promote.yml); this script never does. The
# architecture this machine isn't is built under emulation, which takes a while.
#
# The image reports the tag's version, whatever package.json says (docker/Dockerfile).
# Creating the tag starts release.yml, which finds the image its notes name on GHCR and skips
# the build. Bump main's version before tagging (docs/operations.md, Releases); if main's
# package.json is still behind the tag, release.yml opens a PR bringing it up.
#
# GHCR credentials: GHCR_TOKEN from the environment or a gitignored .release.env, otherwise
# `gh auth token`, which needs the write:packages scope (gh auth refresh -s write:packages).
# The login lives in a temporary Docker config that is removed on exit. See scripts/README.md.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

tag="" run_ci=1 push=1 allow_dirty=0 force=0
while (($#)); do
  case "$1" in
    --tag) tag="${2:-}"; shift 2 ;;
    --skip-ci) run_ci=0; shift ;;
    --no-push) push=0; shift ;;
    --allow-dirty) allow_dirty=1; shift ;;
    --force) force=1; shift ;;
    -h|--help) awk 'NR > 1 && !/^#/ { exit } NR > 1 { sub(/^# ?/, ""); print }' "$0"; exit 0 ;;
    *) echo "unknown argument $1" >&2; exit 2 ;;
  esac
done

die() { echo "release: $*" >&2; exit 1; }

[[ -n "$tag" ]] || { echo "release: --tag is required" >&2; exit 2; }
[[ "$tag" =~ ^v([0-9]+)\.([0-9]+)\.([0-9]+)(-[0-9A-Za-z.-]+)?$ ]] ||
  die "$tag is not vMAJOR.MINOR.PATCH[-PRERELEASE] (release.yml triggers on v*)"
version="${tag#v}"

if [[ -f .release.env ]]; then
  set -a; source .release.env; set +a
fi

# The on-main job in release.yml.
git fetch --quiet origin main
git merge-base --is-ancestor HEAD origin/main || die "HEAD is not on origin/main"
if ((!allow_dirty)) && [[ -n "$(git status --porcelain)" ]]; then
  die "working tree is dirty (commit, stash, or pass --allow-dirty)"
fi
# A lightweight tag lists its commit; an annotated one also lists the commit it peels to, last.
remote_commit=$(git ls-remote origin "refs/tags/$tag" "refs/tags/$tag^{}" | tail -n 1 | cut -f 1)
if [[ -n "$remote_commit" ]]; then
  ((force)) || die "$tag already exists on GitHub (pass --force to rebuild it)"
  [[ "$remote_commit" == "$(git rev-parse HEAD)" ]] ||
    die "$tag on GitHub is $remote_commit, not HEAD (git switch --detach $tag)"
fi
# As release.yml: a fix to an older line (v0.39.1 while :next has v0.40.0) leaves :next alone.
newest=$( { git ls-remote --tags --refs origin 'v*' | sed 's#.*refs/tags/##'; echo "$tag"; } |
  node scripts/ci/newest-tag.mjs)
if git rev-parse --verify --quiet "refs/tags/$tag" >/dev/null; then
  [[ "$(git rev-parse "$tag^{commit}")" == "$(git rev-parse HEAD)" ]] || die "local tag $tag is not HEAD"
fi

repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner) || die "gh could not read this repository (gh auth login)"
image="ghcr.io/$(tr '[:upper:]' '[:lower:]' <<<"$repo")"
sha=$(git rev-parse HEAD)

# ci.yml's checks and host tests, and container.yml, through the same harness. ci.yml's browser tests and
# the OpenAPI checks are not repeated here.
if ((run_ci)); then
  npx --yes "pnpm@$(node -p 'require("./package.json").packageManager.split("@")[1]')" install --frozen-lockfile
  scripts/test.py check audit lint typecheck api db-drift db-upgrade catalog container
  scripts/test.py run --platform host --coverage
  scripts/test.py run --platform host --layer unit --timezone Pacific/Kiritimati
  scripts/test.py build
fi

# A private Docker config, so the GHCR login and the builder never outlive this run. It
# keeps the current context and CLI plugins, and none of the stored credentials.
docker_config=$(mktemp -d)
builder="familyfi-release-$$"
cleanup() {
  DOCKER_CONFIG="$docker_config" docker buildx rm --force "$builder" >/dev/null 2>&1 || true
  rm -rf "$docker_config"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
home_config="${DOCKER_CONFIG:-$HOME/.docker}"
for dir in contexts cli-plugins; do
  [[ -e "$home_config/$dir" ]] && ln -s "$home_config/$dir" "$docker_config/$dir"
done
node -e '
  const fs = require("fs");
  const [from, to] = process.argv.slice(1);
  let config = {};
  try { config = JSON.parse(fs.readFileSync(from, "utf8")); } catch {}
  const kept = {};
  if (config.currentContext) kept.currentContext = config.currentContext;
  if (config.cliPluginsExtraDirs) kept.cliPluginsExtraDirs = config.cliPluginsExtraDirs;
  fs.writeFileSync(to, JSON.stringify(kept));
' "$home_config/config.json" "$docker_config/config.json"
export DOCKER_CONFIG="$docker_config"

if ((push)); then
  token="${GHCR_TOKEN:-}"
  if [[ -z "$token" ]]; then
    gh auth status 2>&1 | grep -q "write:packages" ||
      die "gh's token lacks write:packages: run gh auth refresh -s write:packages, or set GHCR_TOKEN"
    token=$(gh auth token)
  fi
  user=$(gh api user --jq .login)
  printf '%s' "$token" | docker login ghcr.io --username "$user" --password-stdin >/dev/null
  unset token
fi

# The ghcr and manifest jobs, as one multi-platform build pushed by its digest, under no tag of
# its own: the Release's notes name it, and promote.yml reads it from there.
# As release.yml: file times clamped to when the Dockerfile or lockfile last changed, so unchanged
# layers keep their digests and an update downloads only what changed.
SOURCE_DATE_EPOCH="$(git log -1 --format=%ct -- docker/Dockerfile pnpm-lock.yaml)"
export SOURCE_DATE_EPOCH
if ((push)); then
  output=(--output "type=image,name=$image,push-by-digest=true,name-canonical=true,push=true,rewrite-timestamp=true")
else
  output=(--output type=cacheonly)
fi
docker buildx create --name "$builder" --driver docker-container >/dev/null
echo "==> build $image for $tag"
docker buildx build --builder "$builder" --file docker/Dockerfile \
  --platform linux/amd64,linux/arm64 \
  --label "org.opencontainers.image.source=https://github.com/$repo" \
  --label "org.opencontainers.image.version=$version" \
  --build-arg "APP_VERSION=$version" \
  --label "org.opencontainers.image.revision=$sha" \
  --metadata-file "$docker_config/build.json" \
  "${output[@]}" .

if ((!push)); then
  echo "built $tag for linux/amd64 and linux/arm64; nothing pushed or published (--no-push)"
  exit 0
fi

digest=$(node -p 'require(process.argv[1])["containerimage.digest"]' "$docker_config/build.json")
[[ "$digest" == sha256:* ]] || die "the build reported no image digest"
image_ref="$image@$digest"
if [[ "$tag" == "$newest" ]]; then
  docker buildx imagetools create --tag "$image:next" "$image_ref"
else
  echo "==> $tag is older than $newest; :next is left as it is"
fi
# One line at the end of the notes, so they open with what changed; release.yml writes it the same way.
footer="Image: \`$image_ref\` (linux/amd64 and linux/arm64)."
gap=$'\n\n'
strip() { sed -e '/^Image: `ghcr\.io\//d' -e '/^Licensed under the Business Source License/d' | sed '/./,$!d'; }

# The GitHub Release step, always a Pre-release. Creating it creates the tag at HEAD.
if ((force)) && gh release view "$tag" --repo "$repo" >/dev/null 2>&1; then
  # Name the rebuilt image, keeping the rest of the notes.
  rest=$(gh release view "$tag" --repo "$repo" --json body --jq .body | strip)
  gh release edit "$tag" --repo "$repo" --notes "${rest:+$rest$gap}$footer" >/dev/null
  echo "published $image_ref; GitHub Release $tag now names it"
  exit 0
fi
echo "==> GitHub Release $tag"
generated=$(gh api "repos/$repo/releases/generate-notes" -f tag_name="$tag" -f target_commitish="$sha" --jq .body)
gh release create "$tag" --repo "$repo" --target "$sha" --title "$tag" --prerelease --notes "${generated:+$generated$gap}$footer"
git fetch --quiet origin "refs/tags/$tag:refs/tags/$tag"
echo "published $tag: $image_ref"
