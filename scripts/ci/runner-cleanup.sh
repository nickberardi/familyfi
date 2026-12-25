#!/bin/sh
# Return a self-hosted runner's disk to its resting state. Every self-hosted job runs it
# right after checkout (.github/actions/runner-cleanup), so a job starts on a clean disk
# whatever the last one left, even if that job crashed. Everything removed here is
# restored from the GitHub Actions cache or downloaded again by the step that needs it.
set -u

# Free space, and how busy the machine is: job logs are public, and device names and mounts describe
# the host. Every agent shares the machine, so a slow job reads its load here.
report() {
  df -hP / | awk 'NR > 1 { print "Disk: " $4 " free of " $2 }'
  if [ -r /proc/loadavg ] && command -v nproc >/dev/null 2>&1; then
    echo "CPUs: $(nproc); load over 1, 5 and 15 minutes: $(cut -d' ' -f1-3 /proc/loadavg)"
  fi
  [ -r /proc/meminfo ] && awk '/^MemTotal|^MemAvailable/ { kib[$1] = $2 } END { if (kib["MemTotal:"]) printf "Memory: %.1f GiB available of %.1f GiB\n", kib["MemAvailable:"] / 1048576, kib["MemTotal:"] / 1048576 }' /proc/meminfo
  return 0
}

report

# Two agents on one machine share Docker and, without per-runner paths, $HOME.
# A sibling job's cleanup must not delete the toolchain that job is compiling with.
runner_root=""
if [ -n "${RUNNER_WORKSPACE:-}" ]; then
  runner_root=$(CDPATH= cd "$(dirname "$(dirname "$RUNNER_WORKSPACE")")" && pwd)
fi
others=0
if command -v pgrep >/dev/null 2>&1; then
  workers=$(pgrep -c -x Runner.Worker 2>/dev/null || true)
  if [ "${workers:-0}" -gt 1 ]; then
    others=1
  fi
fi

# Only this runner's directory. A shared path is removed only when this job is alone.
remove_tree() {
  dir=$1
  [ -n "$dir" ] && [ -d "$dir" ] || return 0
  if [ -n "$runner_root" ]; then
    case "$dir" in
      "$runner_root"/*) ;;
      *) [ "$others" -eq 0 ] || return 0 ;;
    esac
  else
    [ "$others" -eq 0 ] || return 0
  fi
  chmod -R u+w "$dir" 2>/dev/null || true
  rm -rf "$dir"
}

# Docker is one daemon for every agent. Pruning it while another job builds deletes
# that job's cache and its Go-unrelated image layers, so while one runs, only data unused
# for a day goes. Five agents share one disk and are rarely all idle, so without this the
# full prune almost never ran and the disk filled.
# Tagged images stay while another job runs: `until` counts from when an image was built, so
# moby/buildkit and postgres always qualified, and the sibling had to download them again.
# Only when the disk runs low do they go anyway.
free_kib() {
  df -kP / | awk 'NR > 1 { print $4 }'
}
prune_docker() {
  if [ "$others" -ne 0 ]; then
    docker container prune --force --filter until=6h >/dev/null 2>&1 || true
    docker image prune --force --filter until=24h >/dev/null 2>&1 || true
    docker builder prune --all --force --filter until=24h >/dev/null 2>&1 || true
    if [ "$(free_kib)" -lt $((20 * 1024 * 1024)) ]; then
      docker image prune --all --force --filter until=24h >/dev/null 2>&1 || true
    fi
  else
    # Test databases of a job killed before scripts/test.py could remove them; prune skips running containers.
    ids=$(docker ps -aq --filter label=familyfi.test-run 2>/dev/null || true)
    [ -z "$ids" ] || docker rm --force --volumes $ids >/dev/null 2>&1 || true
    docker buildx rm --all-inactive --force >/dev/null 2>&1 || true
    docker builder prune --all --force >/dev/null || true
    docker system prune --all --force --volumes >/dev/null || true
  fi
}
# Even a prune that spares the image being downloaded can drop the lease its pull holds, so
# none runs during a download (docker-lock.sh). The next job to start prunes instead.
if command -v docker >/dev/null 2>&1; then
  if command -v flock >/dev/null 2>&1; then
    (
      if flock --exclusive --nonblock 9; then prune_docker; else echo "Docker: another job is downloading an image or pruning; not pruning."; fi
    ) 9<"$(sh "$(dirname "$0")/docker-lock.sh" path)" || true
  else
    prune_docker
  fi
fi

# Each runner keeps its own pnpm store between jobs, so an install fetches only what changed: emptying
# it here and restoring the 500 MB Actions cache into it took up to five minutes while the machine was
# busy. The store only grows, so it starts over once it is a week old, and now when the disk runs low.
if [ -n "${npm_config_store_dir:-}" ]; then
  if [ "$(free_kib)" -lt $((20 * 1024 * 1024)) ] || [ -n "$(find "$npm_config_store_dir" -maxdepth 0 -mtime +7 2>/dev/null)" ]; then
    remove_tree "$npm_config_store_dir"
  fi
else
  [ "$others" -eq 0 ] && rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/pnpm/store"
fi

# Go build and module caches from installing oasdiff, including GOTOOLCHAIN=auto toolchains.
# The toolchain is a directory inside the module cache; deleting a shared one mid-build
# makes compile disappear. Private caches are set on each runner service.
if [ -n "${GOMODCACHE:-}" ]; then
  remove_tree "$GOMODCACHE"
else
  remove_tree "${GOPATH:-$HOME/go}/pkg/mod"
fi
if [ -n "${GOCACHE:-}" ]; then
  remove_tree "$GOCACHE"
else
  remove_tree "$HOME/.cache/go-build"
fi

# Tool downloads (CodeQL bundles, Node versions) not refreshed in two weeks; the setup
# step that still needs one downloads it again.
if [ -n "${RUNNER_TOOL_CACHE:-}" ] && [ -d "$RUNNER_TOOL_CACHE" ]; then
  find "$RUNNER_TOOL_CACHE" -mindepth 2 -maxdepth 2 -type d -mtime +14 -exec rm -rf {} + 2>/dev/null || true
fi

# Packages apt downloaded for `playwright install --with-deps`, when sudo needs no password.
sudo -n apt-get clean >/dev/null 2>&1 || true

# Temp files from the test suite, container smoke and release digests. Only stale ones: runners
# share /tmp, and another job's cleanup must not delete a directory a running job is using
# (db-upgrade lost its config that way). Six hours outlasts the longest job.
find /tmp -maxdepth 1 -user "$(id -u)" -mmin +360 \( -name 'familyfi-*' -o -name 'digests' \) -exec rm -rf {} + 2>/dev/null || true

# Runner diagnostics older than a week. RUNNER_WORKSPACE is <runner>/_work/<repository>.
if [ -n "${RUNNER_WORKSPACE:-}" ]; then
  diag="$(dirname "$(dirname "$RUNNER_WORKSPACE")")/_diag"
  [ -d "$diag" ] && find "$diag" -type f -mtime +7 -delete 2>/dev/null
fi

report
