#!/usr/bin/env bash
# Check that the running backend reads exactly the Ask guide files of one commit.
#
# Usage: verify-guide-delivery.sh <deploy checkout> <full commit SHA>
#
# The set is what ReviewedDocumentSource may read: ai-assistant/user-guide/**/*.md and
# ai-assistant/contributing.md. It reads the container only (inspect, and read-guide.js run by the
# container's Node). Output holds paths and counts, never file content.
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

# The scan must succeed as well as match: a read that fails part way can leave unexpected files unseen,
# and a reader that prints nothing must not pass for an empty guide. Links are reported without a digest,
# so they can never match.
SCAN=ok
READER="$(cd "$(dirname "$0")" && pwd)/read-guide.js"
[ -f "$READER" ] || die "missing $READER"
RC=0
docker exec -i "$CONTAINER" node - /app/docs/ai-assistant <"$READER" >"$T/raw" 2>"$T/err" || RC=$?
if [ "$RC" -ne 0 ]; then
  SCAN=failed
  [ "$RC" -ne 127 ] || echo "no node in $CONTAINER: the guide cannot be read" >&2
  grep '^guide read failed: ' "$T/err" >&2 || true
fi
: >"$T/have"; : >"$T/absent"; DONE=
while IFS=$'\t' read -r kind name value; do
  case $kind in
    file) printf 'ai-assistant/%s\t%s\n' "$name" "$value" >>"$T/have" ;;
    link|other) printf 'ai-assistant/%s\tnot-a-file\n' "$name" >>"$T/have" ;;
    root) [ "$value" != absent ] || echo "$name" >>"$T/absent" ;;
    done) DONE=1 ;;
  esac
done <"$T/raw"
if [ -z "$DONE" ]; then
  SCAN=failed
  echo "the reader reported no result" >&2
fi
# An absent root is fine only when the commit has nothing under it.
while read -r root; do
  if grep -q "^ai-assistant/$root[/$(printf '\t')]" "$T/want"; then echo "root absent in $CONTAINER: $root"; fi
done <"$T/absent"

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
