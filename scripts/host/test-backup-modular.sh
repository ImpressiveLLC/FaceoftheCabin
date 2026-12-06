#!/bin/bash
# Offline test of backup-modular failure and retention handling (W-48). Stubs rsync; touches
# nothing real. Usage: bash scripts/host/test-backup-modular.sh   (from the repo root)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin"
sed "s#/storage#$T/storage#g" "$HERE/backup-modular" > "$T/bm"
printf '#!/bin/bash\ndest="${@: -1}"; mkdir -p "$dest"; [ "${FAKE_EMPTY:-0}" = 1 ] || echo content > "$dest/file.txt"; exit "${FAKE_RC:-0}"\n' > "$T/bin/rsync"
chmod +x "$T/bm" "$T/bin/rsync"

# seed TYPE DIR...  : fresh tree with the named source dirs present and 16 old snapshots
seed() {
  local type="$1"; shift
  rm -rf "$T/storage"; mkdir -p "$T/storage/backups/$type"
  for d in "$@"; do mkdir -p "$T/storage/$d"; done
  for i in $(seq 1 16); do mkdir -p "$T/storage/backups/$type/2026-11-$(printf %02d "$i")"; done
}
# run TYPE RSYNC_RC PRUNE   (PRUNE "" means unset = default on; sets RC and SNAPS = snapshot dirs left, including today's)
run() {
  set +e
  if [ -n "$3" ]; then
    PATH="$T/bin:$PATH" FAKE_RC="$2" FAKE_EMPTY="${EMPTY:-0}" BACKUP_PRUNE="$3" bash "$T/bm" "$1" >/dev/null 2>&1; RC=$?
  else
    PATH="$T/bin:$PATH" FAKE_RC="$2" FAKE_EMPTY="${EMPTY:-0}" bash "$T/bm" "$1" >/dev/null 2>&1; RC=$?
  fi
  set -e
  SNAPS=$(ls "$T/storage/backups/$1" | wc -l)
}
fail() { echo "FAIL: $1 (rc=$RC snaps=$SNAPS)"; exit 1; }
SV="services homeassistant"                 # required services sources; docker is optional and absent
DT="data documents cabin weather"           # required data sources

seed services $SV; run services 0 0;  [ "$RC" = 0 ]  && [ "$SNAPS" = 17 ] || fail "BACKUP_PRUNE=0 turns pruning off: keeps all 16 old plus today"
seed services $SV; run services 0 "";  [ "$RC" = 0 ]  && [ "$SNAPS" = 14 ] || fail "default is prune ON: clean run prunes to 14"
seed services $SV; run services 0 1;  [ "$RC" = 0 ]  && [ "$SNAPS" = 14 ] || fail "PRUNE=1 clean run prunes to 14; absent optional docker skipped"
seed services $SV; run services 24 1; [ "$RC" = 0 ]  && [ "$SNAPS" = 17 ] || fail "exit 24 finishes but never prunes"
seed services $SV; run services 23 1; [ "$RC" = 23 ] && [ "$SNAPS" = 17 ] || fail "exit 23 fails the run, no prune"
seed services $SV; run services 12 1; [ "$RC" = 12 ] && [ "$SNAPS" = 17 ] || fail "exit 12 fails the run, no prune"
seed services services;       run services 0 1; [ "$RC" = 2 ] && [ "$SNAPS" -ge 16 ] || fail "required homeassistant missing must fail and keep every old snapshot"
seed services;                run services 0 1; [ "$RC" = 2 ] && [ "$SNAPS" -ge 16 ] || fail "all services sources missing must fail and keep every old snapshot"
seed data $DT;                run data 0 1;     [ "$RC" = 0 ] && [ "$SNAPS" = 14 ] || fail "data clean run with PRUNE=1 prunes to 14"
seed data data documents;     run data 0 1;     [ "$RC" = 2 ] && [ "$SNAPS" -ge 16 ] || fail "data with required sources missing must fail and keep every old snapshot"
seed data;                    run data 0 1;     [ "$RC" = 2 ] && [ "$SNAPS" -ge 16 ] || fail "all data sources missing must fail and keep every old snapshot"
EMPTY=1
seed services $SV; run services 0 "";  [ "$RC" = 0 ] && [ "$SNAPS" -ge 17 ] || fail "existing but empty services sources must not prune"
seed data $DT;     run data 0 "";      [ "$RC" = 0 ] && [ "$SNAPS" -ge 17 ] || fail "existing but empty data sources must not prune"
EMPTY=0
echo "PASS: 13 cases"
