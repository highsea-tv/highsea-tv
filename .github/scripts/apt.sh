#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# apt on GitHub's Ubuntu runners, so a slow or stalled mirror costs minutes, not the job: every
# workflow's apt steps go through here (next-branch.md › Progress, 2026-11-19).
#
#   bash .github/scripts/apt.sh update
#   bash .github/scripts/apt.sh install <package>…
#
# Why it's needed. The image's own apt settings bound a *stalled* connection: Acquire::Retries 1
# and a 15 s Acquire::http(s)::Timeout, kept low so apt falls through to the next mirror quickly
# (images/ubuntu/scripts/build/configure-apt.sh in actions/runner-images, which writes them in
# /etc/apt/apt.conf.d/zz-retries so they win). So this adds no Acquire::Retries or
# Acquire::http::Timeout of its own: more retries on one URI would only delay that fallback
# (apt.conf(5), apt-transport-mirror(1)). What those settings can't catch is a *slow* transfer,
# which never trips a timeout.
#
# The mirror list. The image's sources point at mirror+file:/etc/apt/apt-mirrors.txt, which
# configure-apt-sources.sh (actions/runner-images) writes as one `<uri>\tpriority:<n>` line a
# mirror: the cloud's own mirror at priority 1 (azure.archive.ubuntu.com or, since the AWS images
# of 2026-11-17, <region>.ec2.archive.ubuntu.com), then https://archive.ubuntu.com/ubuntu/ at 2
# and https://security.ubuntu.com/ubuntu/ at 3. apt-transport-mirror(1): "The mirrors with the
# lowest number are tried first", lines without a priority are tried last, ties are random, and a
# file whose download *fails* is tried on the next mirror. A slow download doesn't fail, so every
# file comes from the lowest-numbered mirror however slowly it sends.
#
# Hence:
#
#   1. A mirror whose host doesn't resolve is moved last first, since each file would otherwise
#      wait about 20 s on DNS before falling back (ci.yml's note, 2026-11-11).
#   2. Each network part runs under `timeout` (coreutils), APT_ATTEMPT_SECONDS a try (default 180;
#      `update` 60), up to APT_ATTEMPTS tries (default 3). After a try that failed or ran out of
#      time, the mirror apt tried first (the lowest priority number) gets the highest number in the
#      list, so it is tried last and the next try goes to the next mirror, with a ::warning:: naming
#      it. It is moved, never removed, so the list keeps every mirror as a fallback and is never
#      empty; a list of one mirror, or with no priorities (apt's order is then random), is left as
#      it is. Mirrors are matched by priority, never by name, since the name depends on the cloud
#      and region the runner is in.
#   3. `install` first downloads with `--download-only`, which is safe to stop at any point (no
#      package is unpacked; apt-get(8)) and keeps what it fetched, and only then installs from what
#      it downloaded, with no timeout of its own: the step's `timeout-minutes` bounds it. Every try
#      has the same time: after a slow try the next goes to another mirror, which on a good run
#      fetches the lot in about a minute, and a longer last try on a slow mirror would only spend
#      more of the step's limit to fail the same way.
#
# History: azure.archive.ubuntu.com, then the list's first mirror, sent packages at about 40 kB/s
# and a step that takes 20 s took 20 to 29 minutes (ci.yml's note on the tests' apt steps,
# 2026-11-06; the 0.4.2 release's playback job, 2026-11-17; the 0.4.7 release's Linux desktop job,
# 28 minutes, 2026-11-19), when this only took Azure's line off. On 2026-12-01 the runners' list
# led with http://us-west-2.ec2.archive.ubuntu.com/ubuntu and had no Azure line, so nothing was
# taken off: the 0.4.15 release's Linux desktop job (run 46712532663) spent all three tries on
# that mirror at about 70 kB/s and failed three times, and next's Desktop workflow once. Since
# then the slow mirror is found by its priority (HT-138).
#
# APT_ARCHIVES, when set, is the folder the .debs are downloaded to and installed from
# (Dir::Cache::Archives, apt.conf(5)), for the jobs that keep them in the Actions cache.
# APT_MIRRORS_FILE replaces /etc/apt/apt-mirrors.txt, for scripts/apt.test.ts.
# On arm64 runners the sources are ports.ubuntu.com, with no mirror list; the tries still apply.
set -euo pipefail

mirrors="${APT_MIRRORS_FILE:-/etc/apt/apt-mirrors.txt}"
attempts="${APT_ATTEMPTS:-3}"

# The mirror lines' URIs, in file order (comments and blank lines skipped).
mirror_uris() {
  [ -f "$mirrors" ] || return 0
  awk '/^[[:space:]]*(#|$)/ { next } { print $1 }' "$mirrors"
}

# The URI of the mirror apt tries first: the lowest priority number, the earlier line on a tie.
first_mirror() {
  [ -f "$mirrors" ] || return 0
  awk '
    /^[[:space:]]*(#|$)/ { next }
    {
      for (i = 2; i <= NF; i++) {
        if ($i ~ /^priority:[0-9]+$/) {
          p = substr($i, 10) + 0
          if (uri == "" || p < best) { best = p; uri = $1 }
        }
      }
    }
    END { if (uri != "") print uri }
  ' "$mirrors"
}

# demote <uri> <why>: give the mirror the list's highest priority number plus one, keeping its
# other metadata, so apt tries it last. Written through `sudo tee` rather than `sed -i`, whose
# flags differ between GNU and BSD.
demote() {
  local uri="$1" why="$2" count updated
  count=$(mirror_uris | wc -l | tr -d ' ')
  [ "$count" -gt 1 ] || return 0
  updated=$(awk -v uri="$uri" '
    NR == FNR {
      for (i = 2; i <= NF; i++) if ($i ~ /^priority:[0-9]+$/ && substr($i, 10) + 0 > max) max = substr($i, 10) + 0
      next
    }
    /^[[:space:]]*(#|$)/ || $1 != uri { print; next }
    {
      line = $1 "\tpriority:" (max + 1)
      for (i = 2; i <= NF; i++) if ($i !~ /^priority:/) line = line " " $i
      print line
    }
  ' "$mirrors" "$mirrors")
  printf '%s\n' "$updated" | sudo tee "$mirrors" > /dev/null
  echo "::warning::$why; apt now tries $uri last"
}

# A mirror whose host doesn't resolve goes last before the first try.
for uri in $(mirror_uris); do
  host="${uri#*://}"
  host="${host%%/*}"
  case "$uri" in
    http://* | https://*)
      if ! timeout 10 getent hosts "$host" > /dev/null; then
        demote "$uri" "$host doesn't resolve"
      fi
      ;;
  esac
done

# try <seconds> <apt-get arguments…>
try() {
  local seconds="$1" first
  shift
  for i in $(seq 1 "$attempts"); do
    first=$(first_mirror)
    if sudo timeout --kill-after=15 "$seconds" apt-get "$@"; then
      return 0
    fi
    echo "apt-get $1: try $i of $attempts failed or took over $seconds s${first:+ (first mirror $first)}"
    if [ "$i" -lt "$attempts" ] && [ -n "$first" ]; then
      demote "$first" "apt-get $1 was slow or failed on try $i"
    fi
  done
  echo "apt-get $1 failed $attempts times" >&2
  return 1
}

archives=()
if [ -n "${APT_ARCHIVES:-}" ]; then
  mkdir -p "$APT_ARCHIVES/partial"
  archives=(-o "Dir::Cache::Archives=$APT_ARCHIVES")
fi

case "${1:-}" in
  update)
    try "${APT_ATTEMPT_SECONDS:-60}" update
    ;;
  install)
    shift
    [ "$#" -gt 0 ] || { echo "apt.sh install: no packages" >&2; exit 2; }
    # ${a[@]+"${a[@]}"}: an empty array under `set -u` is an error in bash before 4.4.
    try "${APT_ATTEMPT_SECONDS:-180}" install -y --no-install-recommends --download-only ${archives[@]+"${archives[@]}"} "$@"
    sudo apt-get install -y --no-install-recommends ${archives[@]+"${archives[@]}"} "$@"
    ;;
  *)
    echo "usage: apt.sh update | apt.sh install <package>…" >&2
    exit 2
    ;;
esac
