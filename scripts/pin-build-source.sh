#!/usr/bin/env bash
# Give one deploy run a private copy of exactly the commit it was started for (R1a).
#
# Usage: pin-build-source.sh <deploy checkout> <full commit SHA> <export dir named pinned-source> <input path>...
# The input paths are everything the run reads: build sources, and what compose and the containers read from the
# checkout (compose files, mounted directories, checkout scripts the workflow runs).
#
# Five workflows reset the same deploy checkout, so tests and image builds must not read it. This exports the
# requested commit with `git archive` into the job's own temporary directory; nothing else writes there.
#
# This is not an isolated deployment. Compose files, env files and mounted directories are still read from the
# shared checkout. It only moves forward, to the requested commit. If it is already ahead of that commit, the run
# continues only when the listed inputs are identical in both; otherwise it stops as superseded, so a late run
# never puts older code next to newer configuration. The caller has already refused a dirty or off-branch checkout.
#
# Serialization assumption: one self-hosted runner, so no other job writes the checkout during a run. It is not
# enforced here. pin-check.sh, written next to the export, is run just before `up` and fails if a tracked input in
# the checkout no longer matches the requested commit. A write during `up` or later is not caught.
set -euo pipefail

die() { echo "::error::$*" >&2; exit 1; }

[ $# -ge 4 ] || die "usage: pin-build-source.sh <checkout> <sha> <export dir> <input path>..."
REPO=$1 REQUESTED=$2 OUT=$3
shift 3
[[ $REQUESTED =~ ^[0-9a-f]{40}$ ]] || die "not a full commit SHA: $REQUESTED"
[ "$(basename "$OUT")" = pinned-source ] || die "the export directory must be named pinned-source: $OUT"

git -C "$REPO" fetch --quiet origin main
git -C "$REPO" merge-base --is-ancestor "$REQUESTED" origin/main || die "$REQUESTED is not a commit on origin/main"

HEAD_BEFORE=$(git -C "$REPO" rev-parse HEAD)
MOVE=
if git -C "$REPO" merge-base --is-ancestor "$HEAD_BEFORE" "$REQUESTED"; then
  MOVE=1
elif git -C "$REPO" merge-base --is-ancestor "$REQUESTED" "$HEAD_BEFORE"; then
  git -C "$REPO" diff --quiet "$REQUESTED" "$HEAD_BEFORE" -- "$@" ||
    die "superseded: the deploy checkout is at $HEAD_BEFORE, whose inputs for this run differ from $REQUESTED. Run this workflow again from main (Run workflow), not Re-run."
else
  die "the deploy checkout ($HEAD_BEFORE) and $REQUESTED have diverged"
fi

rm -rf -- "$OUT"
mkdir -p "$OUT"
git -C "$REPO" archive "$REQUESTED" | tar -x -C "$OUT"

# PIN_VALIDATE, a script path inside the export, judges the commit before anything the live services read is
# moved: the checkout's docs/ is mounted into the running backend.
if [ -n "${PIN_VALIDATE:-}" ]; then
  bash "$OUT/$PIN_VALIDATE" "$OUT" || die "$REQUESTED failed validation ($PIN_VALIDATE); the deploy checkout was not moved"
fi
[ -z "$MOVE" ] || git -C "$REPO" reset --quiet --hard "$REQUESTED"
CHECKOUT=$(git -C "$REPO" rev-parse HEAD)

# Files git ignores are in the checkout but not in the export. Name any under the build inputs, so a build that
# used to pick one up does not change silently. Names only.
git -C "$REPO" ls-files --others --ignored --exclude-standard --directory -- "$@" |
  while IFS= read -r f; do echo "::warning::ignored file not in the build source: $f"; done

PIN_CHECK="$(dirname "$OUT")/pin-check.sh"
{
  echo 'set -eu'
  printf 'git -C %q diff --quiet %q --' "$REPO" "$REQUESTED"; printf ' %q' "$@"; echo ' || {'
  echo '  echo "::error::the deploy checkout changed during this run: its inputs no longer match the requested commit. Nothing was replaced."'
  echo '  exit 1'
  echo '}'
} >"$PIN_CHECK"

SHORT=$(git -C "$REPO" rev-parse --short "$REQUESTED")
echo "requested commit: $REQUESTED"
echo "deploy checkout:  $CHECKOUT"
if [ -n "${GITHUB_ENV:-}" ]; then
  { echo "BUILD_SHA=$SHORT"; echo "BUILD_SOURCE=$OUT"; } >>"$GITHUB_ENV"
fi
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  { echo "Build source: \`$REQUESTED\` (image tag \`$SHORT\`). Deploy checkout: \`$CHECKOUT\`."; echo; } >>"$GITHUB_STEP_SUMMARY"
fi
