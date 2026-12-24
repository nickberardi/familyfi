#!/bin/sh
# One lock for every agent on a self-hosted machine, so none deletes Docker images while another
# downloads one: a pull whose lease a prune removed fails with "lease does not exist".
# runner-cleanup.sh takes it alone to prune, and skips the prune while anyone downloads.
#
#   pid=$(sh scripts/ci/docker-lock.sh hold)     # shared, once any prune has finished
#   sh scripts/ci/docker-lock.sh release "$pid"
#
# scripts/testing/resources.py takes the same lock, by this path.
set -eu
lock="${FAMILYFI_DOCKER_LOCK:-/tmp/ci-docker.lock}"

case "${1:-}" in
  path)
    # Agents run as different users: anyone may lock it, through a file opened only to read.
    [ -e "$lock" ] || (umask 0 && : >"$lock") 2>/dev/null || true
    echo "$lock" ;;
  hold)
    command -v flock >/dev/null 2>&1 || exit 0
    exec 9<"$(sh "$0" path)"
    flock --shared 9
    # The sleep inherits the lock. It ends by itself, so a job killed before `release` frees it.
    sleep 900 </dev/null >/dev/null 2>&1 &
    echo "$!" ;;
  release)
    [ -z "${2:-}" ] || kill "$2" 2>/dev/null || true ;;
  *)
    echo "usage: docker-lock.sh path | hold | release <pid>" >&2
    exit 2 ;;
esac
