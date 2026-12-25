#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Whether a pull request's CI already tested exactly what a merge put on next (ci.yml's `changes`,
# ADR 0062's 2026-12-25 section). Prints `true` or `false` and, on stderr, why. Anything it can't
# show, a failed request included, is `false`, so the tests run.
#
#   SHA=<next's commit> REPO=<owner/name> GH_TOKEN=… bash .github/scripts/already-tested.sh
#
# A pull request's run checks out GitHub's test merge of its head into its base, not the head
# (https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request).
# next only moves forward, so when the head already holds next's commit before the merge, it holds
# whatever next was when the run started, and that test merge has the head's own files. So three
# things together show the same files were tested:
#   1. the head contains the merged commit's parent (the pull request was up to date);
#   2. the merged commit's tree is the head's (git compares trees by their content);
#   3. ci.yml passed for that head, on a pull request, and its `check` job ran. A pull request with
#      only internal docs skips the tests and passes, which says nothing about the code on next.
# A pull request that wasn't up to date fails the first, and next runs its tests as before.
set -euo pipefail

no() {
  echo "$1" >&2
  echo false
  exit 0
}

parent=$(git rev-parse --verify -q "$SHA^1") || no "$SHA has no parent here"

# the pull request this commit is the merge of
# (https://docs.github.com/en/rest/commits/commits#list-pull-requests-associated-with-a-commit),
# asked again when it isn't listed yet, just after the merge
pull=''
for try in 1 2 3; do
  pull=$(gh api "repos/$REPO/commits/$SHA/pulls" --jq \
    ".[] | select(.merged_at != null and .merge_commit_sha == \"$SHA\" and .base.ref == \"next\") | \"\(.number) \(.head.sha)\"") ||
    no "GitHub didn't say which pull request $SHA came from"
  [ -n "$pull" ] && break
  [ "$try" = 3 ] || sleep "${RETRY_SECONDS:-5}"
done
[ -n "$pull" ] || no "$SHA isn't a pull request's merge into next"
read -r number head <<< "$pull"

# GitHub keeps a pull request's head under refs/pull after its branch is deleted
git fetch -q origin "refs/pull/$number/head" || no "#$number's head couldn't be fetched"
git cat-file -e "$head^{commit}" 2> /dev/null || no "#$number's head $head isn't here"
git merge-base --is-ancestor "$parent" "$head" || no "#$number wasn't up to date with next when it merged"
[ "$(git rev-parse "$SHA^{tree}")" = "$(git rev-parse "$head^{tree}")" ] || no "#$number's merge doesn't have its head's files"

# https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow and
# https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run
run=$(gh api "repos/$REPO/actions/workflows/ci.yml/runs?event=pull_request&status=success&head_sha=$head&per_page=1" \
  --jq '.workflow_runs[0].id // ""') || no "GitHub didn't list #$number's runs"
[ -n "$run" ] || no "CI didn't pass for #$number's head $head"
check=$(gh api "repos/$REPO/actions/runs/$run/jobs?per_page=100" \
  --jq '.jobs[] | select(.name == "check") | .conclusion') || no "GitHub didn't list run $run's jobs"
[ "$check" = success ] || no "#$number's CI passed without running the tests (run $run)"
echo "#$number's CI tested these files: run $run" >&2
echo true
