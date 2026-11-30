#!/usr/bin/env bash
# Offline test of cabin-alert-history-prune with a stub docker on PATH.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
FAILS=0
check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; FAILS=$((FAILS + 1)); fi; }
T=$(mktemp -d)
mkdir -p "$T/bin"
cat > "$T/bin/docker" <<'S'
#!/usr/bin/env bash
sql=${!#}
printf '%s\n---\n' "$sql" >> "$STUB/sql"
case $sql in
  "SELECT count(*)"*) cat "$STUB/count" ;;
  DO*) [ -f "$STUB/mismatch" ] && { echo "ERROR: confirmed rows differ" >&2; exit 3; }
       echo "NOTICE: DELETE $(cat "$STUB/count")" ;;
  *) echo "row | 1" ;;
esac
S
chmod +x "$T/bin/docker"
run() {
  : > "$T/sql"
  echo "${COUNT:-7}" > "$T/count"
  printf '%s' "${ANSWER:-}" | STUB="$T" PATH="$T/bin:$PATH" bash "$HERE/cabin-alert-history-prune" "$@" > "$T/out" 2>&1
  RC=$?
}
deleted() { grep -q '^DO ' "$T/sql"; }

run
check "default is a dry run that deletes nothing" '[ $RC -eq 0 ] && ! deleted && grep -q "would be deleted: 7" "$T/out"'
check "365 days is the default" 'grep -q "days => 365" "$T/sql"'
check "each alert key latest transition is excluded" 'grep -q "DISTINCT ON (alert_key)" "$T/sql"'
ANSWER=$'7\n' run --apply
check "apply with the typed count deletes" '[ $RC -eq 0 ] && deleted && grep -q "Done: 7 rows deleted" "$T/out"'
check "the delete is guarded by the confirmed count" 'grep -q "removed <> 7" "$T/sql" && grep -q "DELETE FROM alert_history" "$T/sql"'
touch "$T/mismatch"
ANSWER=$'7\n' run --apply
check "a changed count fails and does not claim success" '[ $RC -ne 0 ] && grep -q "nothing was deleted" "$T/out" && ! grep -q "Done:" "$T/out"'
rm -f "$T/mismatch"
run --list
check "list shows rows and deletes nothing" '[ $RC -eq 0 ] && ! deleted && grep -q "LIMIT 200" "$T/sql"'
ANSWER=$'y\n' run --apply
check "apply with a wrong answer deletes nothing" '[ $RC -ne 0 ] && ! deleted'
ANSWER="" run --apply
check "apply with no input deletes nothing" '[ $RC -ne 0 ] && ! deleted'
run --days 30
check "fewer than 365 days is refused before any query" '[ $RC -ne 0 ] && [ ! -s "$T/sql" ]'
run --days "365; DROP TABLE x"
check "a non-number is refused before any query" '[ $RC -ne 0 ] && [ ! -s "$T/sql" ]'
run --days
check "a missing number is refused" '[ $RC -ne 0 ] && [ ! -s "$T/sql" ]'
run --days 400
check "a longer retention is used" 'grep -q "days => 400" "$T/sql"'
COUNT=0 run --apply
check "nothing to delete runs no delete" '[ $RC -eq 0 ] && ! deleted'
run --apply --force
check "an unknown flag is refused" '[ $RC -ne 0 ] && [ ! -s "$T/sql" ]'
check "telemetry is never named" '! grep -q cabin_event "$T/sql"'

[ $FAILS -eq 0 ] && echo "all passed" || { echo "$FAILS failed"; cat "$T/out"; exit 1; }
