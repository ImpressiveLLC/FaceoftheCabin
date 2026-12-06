#!/bin/bash
# Offline test of backup-modular failure handling (W-48). Stubs rsync; touches nothing real.
# Usage: bash scripts/host/test-backup-modular.sh   (from the repo root)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin"
sed "s#/storage#$T/storage#g" "$HERE/backup-modular" > "$T/bm"
printf '#!/bin/bash\ndest="${@: -1}"; mkdir -p "$dest"; exit "${FAKE_RC:-0}"\n' > "$T/bin/rsync"
chmod +x "$T/bm" "$T/bin/rsync"
seed() {
  rm -rf "$T/storage"; mkdir -p "$T/storage/services" "$T/storage/homeassistant" "$T/storage/backups/services"
  for i in $(seq 1 16); do mkdir -p "$T/storage/backups/services/2026-11-$(printf %02d "$i")"; done
}
run() { set +e; PATH="$T/bin:$PATH" FAKE_RC="$1" bash "$T/bm" services >/dev/null 2>&1; RC=$?; set -e; SNAPS=$(ls "$T/storage/backups/services" | wc -l); }
fail() { echo "FAIL: $1"; exit 1; }
seed; run 0;  [ "$RC" = 0 ]  && [ "$SNAPS" = 14 ] || fail "success should prune to 14 (rc=$RC snaps=$SNAPS); missing /storage/docker must be skipped"
seed; run 24; [ "$RC" = 0 ]  && [ "$SNAPS" = 14 ] || fail "exit 24 (vanished files) is accepted and prunes"
seed; run 23; [ "$RC" = 23 ] && [ "$SNAPS" = 17 ] || fail "exit 23 must stop the run and not prune (rc=$RC snaps=$SNAPS)"
seed; run 12; [ "$RC" = 12 ] && [ "$SNAPS" = 17 ] || fail "exit 12 must stop the run and not prune (rc=$RC snaps=$SNAPS)"
echo "PASS: 4 cases"
