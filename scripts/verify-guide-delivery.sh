#!/usr/bin/env bash
# Check that the running backend reads exactly the Ask guide files of one commit.
#
# Usage: verify-guide-delivery.sh <deploy checkout> <full commit SHA>
#
# The set is what ReviewedDocumentSource may read: ai-assistant/user-guide/**/*.md and
# ai-assistant/contributing.md. It reads the container only (inspect, find, sha256sum). Output holds
# paths and counts, never file content.
set -euo pipefail

die() { echo "::error::$*" >&2; exit 1; }

[ $# -eq 2 ] || die "usage: verify-guide-delivery.sh <checkout> <sha>"
REPO=$1 SHA=$2
CONTAINER=cabin-backend
[[ $SHA =~ ^[0-9a-f]{40}$ ]] || die "not a full commit SHA: $SHA"

T=$(mktemp -d)
trap 'rm -rf -- "${T:?}"' EXIT

git -C "$REPO" -c core.quotepath=off ls-tree -r "$SHA" -- \
  docs/ai-assistant/user-guide docs/ai-assistant/contributing.md >"$T/tree" || die "cannot list $SHA"
: >"$T/want"
while IFS=$'\t' read -r meta path; do
  [[ $path == *.md ]] || continue
  read -r mode _ blob <<<"$meta"
  [[ $mode == 100644 || $mode == 100755 ]] || die "not a regular file in $SHA: $path"
  sum=$(git -C "$REPO" cat-file blob "$blob" | sha256sum)
  printf '%s\t%s\n' "${path#docs/}" "${sum%% *}" >>"$T/want"
done <"$T/tree"
[ -s "$T/want" ] || die "$SHA holds no guide files"

identity() { docker inspect --format '{{.Id}} {{.State.Running}} {{.State.StartedAt}}' "$CONTAINER"; }
BEFORE=$(identity) || die "cannot inspect $CONTAINER"
[[ $BEFORE == *" true "* ]] || die "$CONTAINER is not running"

# The scan must succeed as well as match: a read that fails part way can leave unexpected files unseen.
# A root that is absent is simply not scanned, so its files show as missing. Any link, whatever its
# name, is reported without a digest and can never match.
SCAN=ok
docker exec "$CONTAINER" sh -c 'cd /app/docs/ai-assistant || exit 1
  set --
  for root in user-guide contributing.md; do
    if [ -e "$root" ] || [ -L "$root" ]; then set -- "$@" "$root"; fi
  done
  [ $# -gt 0 ] || exit 0
  find "$@" \( -type f -name "*.md" -exec sha256sum {} + \) -o \
    \( \( -type l -o \( -name "*.md" ! -type d ! -type f \) \) -exec echo "not-a-file " {} \; \)' \
  >"$T/raw" 2>/dev/null || SCAN=failed
while read -r sum path; do
  if [ -n "$path" ]; then printf 'ai-assistant/%s\t%s\n' "${path#\*}" "$sum"; fi
done <"$T/raw" >"$T/have"

[ "$(identity)" = "$BEFORE" ] || die "$CONTAINER changed while it was being read"

awk -F'\t' -v scan="$SCAN" '
  NR == FNR { want[$1] = $2; approved++; next }
  { seen[$1] = 1
    if (!($1 in want)) { unexpected++; print "unexpected: " $1 }
    else if (want[$1] != $2) { mismatched++; print "mismatch: " $1 } }
  END {
    for (p in want) if (!(p in seen)) { missing++; print "missing: " p }
    printf "scan=%s approved=%d mismatched=%d missing=%d unexpected=%d\n", scan, approved, mismatched, missing, unexpected
    exit scan != "ok" || (mismatched + missing + unexpected) > 0
  }' "$T/want" "$T/have" | tee "$T/report" && status=0 || status=1

if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  { echo "Guide delivery for \`$SHA\`:"; echo '```'; cat "$T/report"; echo '```'; } >>"$GITHUB_STEP_SUMMARY"
fi
[ "$SCAN" = ok ] || die "reading $CONTAINER failed: its guide files are not verified"
[ "$status" -eq 0 ] || die "the running $CONTAINER does not read the guide of $SHA"
