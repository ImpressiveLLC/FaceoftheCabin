#!/usr/bin/env bash
# Offline test of cabin-pg-dump and cabin-pg-restore-check with a stub docker on PATH. No database, no network.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
FAILS=0
check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; FAILS=$((FAILS + 1)); fi; }
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin" "$T/dumps"
cat > "$T/bin/docker" <<'S'
#!/usr/bin/env bash
# docker exec -i CONTAINER <cmd> ...
shift 2   # exec -i
shift     # container
cmd=$1; shift
echo "$cmd $*" >> "$STUB/calls"
case $cmd in
  pg_dump)
    [ -f "$STUB/dump_fail" ] && { echo "pg_dump: error: connection failed" >&2; exit 1; }
    [ -f "$STUB/dump_empty" ] && exit 0
    printf 'PGDMP-fake-%s' "$RANDOM$RANDOM" ;;
  pg_restore)
    case $1 in
      --list)
        cat > /dev/null
        [ -f "$STUB/list_fail" ] && { echo "pg_restore: error: unsupported version" >&2; exit 1; }
        if [ -f "$STUB/list_nodata" ]; then echo "; TABLE public t"; else echo "10; 0 1 TABLE DATA public cabin_event cabin"; echo "11; 0 2 TABLE DATA public alert_history cabin"; fi ;;
      *) cat > /dev/null; if [ -f "$STUB/restore_err" ]; then cat "$STUB/restore_err" >&2; fi ;;
    esac ;;
  psql)
    cat > /dev/null   # like the real client given a pipe: it reads (and so swallows) whatever stdin it is handed
    sql=${!#}
    echo "$sql" >> "$STUB/sql"
    case $sql in
      *"FROM pg_database"*) if [ -f "$STUB/scratch_exists" ]; then echo 1; fi ;;
      *"FROM pg_class"*) printf 'public.cabin_event\npublic.alert_history\n' ;;
      *'"public"."cabin_event"'*) if [[ " $* " == *" -d cabin_restorecheck "* ]]; then cat "$STUB/restored_event"; else echo 1000; fi ;;
      *'"public"."alert_history"'*) if [[ " $* " == *" -d cabin_restorecheck "* ]]; then cat "$STUB/restored_alert"; else echo 50; fi ;;
      *) : ;;
    esac ;;
esac
S
chmod +x "$T/bin/docker"
export STUB="$T" PATH="$T/bin:$PATH" CABIN_PGDUMP_DIR="$T/dumps"
dumps() { find "$T/dumps" -maxdepth 1 -name 'cabin-*.dump' | wc -l; }
reset() { rm -f "$T"/dump_fail "$T"/dump_empty "$T"/list_fail "$T"/list_nodata "$T"/scratch_exists "$T"/restore_err; : > "$T/calls"; : > "$T/sql"; echo 1000 > "$T/restored_event"; echo 50 > "$T/restored_alert"; }
dump() { sleep 1.1; bash "$HERE/cabin-pg-dump" "$@" > "$T/out" 2>&1; RC=$?; }
recheck() { bash "$HERE/cabin-pg-restore-check" "$@" > "$T/out" 2>&1; RC=$?; }

reset
dump
check "a good run writes one dump and a sha256 sidecar" '[ $RC -eq 0 ] && [ "$(dumps)" -eq 1 ] && ls "$T"/dumps/cabin-*.dump.sha256 >/dev/null'
check "the dump is custom format run in the container" 'grep -q "^pg_dump -Fc " "$T/calls"'
check "no password reaches a command line or the output" '! grep -qi "password\|PGPASSWORD" "$T/calls" "$T/out"'
check "files are private" '[ "$(stat -c %a "$T"/dumps/cabin-*.dump)" = "600" ] && [ "$(stat -c %a "$T/dumps")" = "700" ]'
check "no partial file is left" '[ -z "$(ls "$T"/dumps/*.partial 2>/dev/null)" ]'

# Retention: 5 old dumps plus the new one, keep 3 leaves the newest 3 and removes sidecars with them.
for d in 2026-01-01T010101 2026-01-02T010101 2026-01-03T010101 2026-01-04T010101 2026-01-05T010101; do
  echo old > "$T/dumps/cabin-$d.dump"; echo x > "$T/dumps/cabin-$d.dump.sha256"
done
dump --keep 3
check "keep 3 prunes to three dumps after a good run" '[ $RC -eq 0 ] && [ "$(dumps)" -eq 3 ]'
check "the newest dump survives the prune" 'ls "$T"/dumps | grep -q "^cabin-$(date +%Y)-.*T.*\.dump$" && [ -z "$(ls "$T"/dumps/cabin-2026-01-01* 2>/dev/null)" ]'
check "a pruned dump takes its sidecar with it" '[ -z "$(ls "$T"/dumps/cabin-2026-01-02*.sha256 2>/dev/null)" ]'

# Failures never prune and never keep a partial.
before=$(dumps)
reset; touch "$T/dump_fail"; dump --keep 3
check "pg_dump failure exits non-zero, keeps nothing new, prunes nothing" '[ $RC -ne 0 ] && [ "$(dumps)" -eq "$before" ] && [ -z "$(ls "$T"/dumps/*.partial 2>/dev/null)" ] && grep -q "pg_dump failed" "$T/out"'
reset; touch "$T/dump_empty"; dump --keep 3
check "an empty dump is refused" '[ $RC -ne 0 ] && [ "$(dumps)" -eq "$before" ] && grep -q "empty" "$T/out"'
reset; touch "$T/list_fail"; dump --keep 3
check "an unreadable dump is refused" '[ $RC -ne 0 ] && [ "$(dumps)" -eq "$before" ] && grep -q "cannot read" "$T/out"'
reset; touch "$T/list_nodata"; dump --keep 3
check "a dump with no table data is refused" '[ $RC -ne 0 ] && [ "$(dumps)" -eq "$before" ] && grep -q "no table data" "$T/out"'
reset; dump --keep 2
check "keep below 3 is refused before any docker call" '[ $RC -ne 0 ] && [ ! -s "$T/calls" ]'
reset; dump --keep abc
check "a non-number is refused" '[ $RC -ne 0 ] && [ ! -s "$T/calls" ]'
reset; dump --force
check "an unknown flag is refused" '[ $RC -ne 0 ] && [ ! -s "$T/calls" ]'

# Restore check.
reset; rm -f "$T"/dumps/*; dump; D=$(ls "$T"/dumps/cabin-*.dump)
recheck
check "restore check passes when counts match" '[ $RC -eq 0 ] && grep -q "PASS, 2 tables" "$T/out"'
check "pre and post restore calls are made, scratch is dropped" 'grep -q timescaledb_pre_restore "$T/sql" && grep -q timescaledb_post_restore "$T/sql" && grep -q "DROP DATABASE IF EXISTS cabin_restorecheck" "$T/sql"'
check "the live database is only counted, never written" '! grep -E "(INSERT|UPDATE|DELETE|DROP TABLE|TRUNCATE)" "$T/sql"'
check "only counts and table names are printed" '! grep -q "PGDMP" "$T/out"'
reset; echo 0 > "$T/restored_event"; recheck
check "an empty restored table fails" '[ $RC -eq 1 ] && grep -q "FAIL public.cabin_event EMPTY" "$T/out"'
reset; echo 800 > "$T/restored_event"; recheck
check "a 20 percent drift fails at the default 10 percent" '[ $RC -eq 1 ] && grep -q "DRIFT" "$T/out"'
reset; echo 950 > "$T/restored_event"; recheck
check "a 5 percent drift passes" '[ $RC -eq 0 ]'
reset; echo 800 > "$T/restored_event"; recheck --max-drift-pct 25
check "the drift limit can be widened" '[ $RC -eq 0 ]'
reset; touch "$T/scratch_exists"; recheck
check "an existing scratch database is refused and not dropped" '[ $RC -ne 0 ] && grep -q "already exists" "$T/out" && ! grep -q "DROP DATABASE" "$T/sql"'
reset; echo 'pg_restore: error: could not execute query: relation "x" violates something' > "$T/restore_err"; recheck
check "an unexpected pg_restore error fails and still drops the scratch database" '[ $RC -ne 0 ] && grep -q "unexpected error" "$T/out" && grep -q "DROP DATABASE IF EXISTS" "$T/sql"'
reset; echo 'pg_restore: error: extension "timescaledb" already exists' > "$T/restore_err"; recheck
check "the expected already-exists errors are tolerated" '[ $RC -eq 0 ]'
reset; echo tampered >> "$D"; recheck
check "a dump that no longer matches its sha256 is refused before any database call" '[ $RC -ne 0 ] && grep -q "sha256" "$T/out" && [ ! -s "$T/sql" ]'
reset; rm -f "$D.sha256"; recheck
check "a dump with no sidecar is refused" '[ $RC -ne 0 ] && grep -q "no sha256" "$T/out"'
reset; recheck --dump "$T/none.dump"
check "a missing dump is refused" '[ $RC -ne 0 ]'

[ $FAILS -eq 0 ] && echo "all passed" || { echo "$FAILS failed"; cat "$T/out"; exit 1; }
