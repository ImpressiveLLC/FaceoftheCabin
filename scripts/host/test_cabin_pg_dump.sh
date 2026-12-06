#!/usr/bin/env bash
# Offline test of cabin-pg-dump, cabin-pg-restore-check and cabin-pg-notice with a stub docker and curl on PATH.
# No database, no network. Needs flock (Linux).
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
FAILS=0
check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; FAILS=$((FAILS + 1)); fi; }
T=$(mktemp -d)
trap 'rm -rf "${T:?}"' EXIT
mkdir -p "$T/bin" "$T/dumps"

cat > "$T/bin/docker" <<'S'
#!/usr/bin/env bash
# docker exec -i CONTAINER <cmd> ...
shift 2; shift
cmd=$1; shift
echo "$cmd $*" >> "$STUB/calls"
tbl_of() { sed -n 's/.*"\([A-Za-z0-9_]*\)"\."\([A-Za-z0-9_]*\)".*/\1.\2/p' <<<"$1"; }
answer() { # answer MODE DB SQL
  local mode=$1 db=$2 sql=$3 t r
  echo "$mode $db $sql" >> "$STUB/sql"
  case $sql in
    *pg_export_snapshot*) [ -f "$STUB/snap_none" ] || echo "00000003-0000001B-1" ;;
    *"SELECT coalesce((SELECT extversion"*) if [ "$mode" = c ] && [ -f "$STUB/ts_container" ]; then cat "$STUB/ts_container"; else echo 2.28.3; fi ;;
    *server_version_num*) echo 160014 ;;
    *pg_get_userbyid*) echo cabin ;;
    *"FROM pg_roles"*) r=${sql##*= \'}; r=${r%%\'*}; grep -qx "$r" "$STUB/roles" && echo 1 ;;
    *"FROM pg_class"*) if [ "$mode" = c ] && [[ $db == cabin_rc_* ]]; then [ -f "$STUB/list_fail" ] && return 1; cat "$STUB/restored_tables"; else cat "$STUB/live_tables"; fi ;;
    *"SELECT count(*) FROM"*)
      t=$(tbl_of "$sql")
      if [ -f "$STUB/count_fail" ]; then if [ "$mode" = c ]; then return 1; else echo "ERROR: boom"; fi; return 0; fi
      if [ "$mode" = c ] && [[ $db == cabin_rc_* ]]; then cat "$STUB/rest_$t"; else cat "$STUB/live_$t"; fi ;;
    "CREATE DATABASE"*) [ -f "$STUB/create_fail" ] && return 1; echo "${sql#CREATE DATABASE }" >> "$STUB/created_names" ;;
    "DROP DATABASE"*) echo "$sql" >> "$STUB/drops"; [ -f "$STUB/drop_fail" ] && return 1 ;;
    *) : ;;
  esac
  return 0
}
case $cmd in
  pg_dump)
    [ -f "$STUB/dump_fail" ] && { echo "pg_dump: error: connection failed" >&2; exit 1; }
    [ -f "$STUB/dump_empty" ] && exit 0
    printf 'PGDMP-fake-%s' "$RANDOM$RANDOM" ;;
  pg_restore)
    case $1 in
      --list)
        cat > /dev/null
        [ -f "$STUB/list_unreadable" ] && { echo "pg_restore: error: unsupported version" >&2; exit 1; }
        if [ -f "$STUB/list_nodata" ]; then echo "; TABLE public t"; else
          echo "3; 3079 1 EXTENSION - timescaledb"; echo "9; 0 0 COMMENT - EXTENSION timescaledb"
          echo "10; 0 1 TABLE DATA public cabin_event cabin"; echo "11; 0 2 TABLE DATA public alert_history cabin"; fi ;;
      *) cat > /dev/null; echo "$*" >> "$STUB/restore_args"
         if [ -f "$STUB/restore_fail" ]; then exit 1; fi ;;
    esac ;;
  sh) cat > "$STUB/staged_list" ;;
  rm) : ;;
  psql)
    mode=i; db=""; sql=""
    args=("$@")
    for ((k=0; k<${#args[@]}; k++)); do
      case ${args[$k]} in -c) mode=c; sql=${args[$((k+1))]} ;; -d) db=${args[$((k+1))]} ;; esac
    done
    if [ "$mode" = c ]; then
      answer c "$db" "$sql"; exit $?
    fi
    while IFS= read -r line; do
      case $line in
        '\echo '*) echo "${line#\\echo }" ;;
        COMMIT*) echo "$line" >> "$STUB/sql" ;;
        *) answer i "$db" "$line" || true ;;
      esac
    done ;;
esac
S
cat > "$T/bin/curl" <<'S'
#!/usr/bin/env bash
echo "curl $*" >> "$STUB/curl_calls"
[ -f "$STUB/curl_fail" ] && exit 22
exit 0
S
chmod +x "$T/bin/docker" "$T/bin/curl"
export STUB="$T" PATH="$T/bin:$PATH" CABIN_PGDUMP_DIR="$T/dumps"
unset HB_NTFY_TOPIC HB_NOTIFY_HOOK HB_NTFY_URL

dumps() { find "$T/dumps" -maxdepth 1 -name 'cabin-*.dump' | wc -l; }
FLAGS="dump_fail dump_empty list_unreadable list_nodata count_fail list_fail create_fail drop_fail restore_fail snap_none ts_container created_names drops staged_list restore_args curl_fail curl_calls hook_calls"
reset() {
  local f
  for f in $FLAGS; do rm -f "${T:?}/$f"; done
  : > "$T/calls"; : > "$T/sql"
  printf 'public.alert_history\npublic.cabin_event\n' > "$T/live_tables"
  cp "$T/live_tables" "$T/restored_tables"
  echo 50 > "$T/live_public.alert_history"; echo 1000 > "$T/live_public.cabin_event"
  echo 50 > "$T/rest_public.alert_history"; echo 1000 > "$T/rest_public.cabin_event"
  echo cabin > "$T/roles"
}
dump() { sleep 1.1; bash "$HERE/cabin-pg-dump" "$@" > "$T/out" 2>&1; RC=$?; }
recheck() { bash "$HERE/cabin-pg-restore-check" "$@" > "$T/out" 2>&1; RC=$?; }
newest() { find "$T/dumps" -maxdepth 1 -name 'cabin-*.dump' | sort | tail -n 1; }
clear_dumps() { find "$T/dumps" -maxdepth 1 -name 'cabin-*' -type f -delete; }

echo "--- cabin-pg-dump"
reset; dump
D=$(newest)
check "a good run writes the dump, a manifest and one sha256 sidecar for both" '[ $RC -eq 0 ] && [ "$(dumps)" -eq 1 ] && [ -f "$D.manifest" ] && [ "$(grep -c . "$D.sha256")" -eq 2 ]'
check "the manifest holds the timescaledb version, server, role and exact counts" 'grep -qx "timescaledb|2.28.3" "$D.manifest" && grep -qx "server|160014" "$D.manifest" && grep -qx "role|cabin" "$D.manifest" && grep -qx "count|public.cabin_event|1000" "$D.manifest" && grep -qx "count|public.alert_history|50" "$D.manifest"'
check "pg_dump is custom format and reads the exported snapshot" 'grep -q "^pg_dump -Fc --snapshot=00000003-0000001B-1 " "$T/calls"'
check "the counts are read in the snapshot session, not a second connection" '! grep -q "^c cabin .*count" "$T/sql" && grep -q "^i cabin SELECT count(\*) FROM \"public\".\"cabin_event\"" "$T/sql"'
check "the snapshot transaction is repeatable read and is committed" 'grep -q "REPEATABLE READ READ ONLY" "$T/sql" && grep -q "^COMMIT" "$T/sql"'
check "no password reaches a command line or the output" '! grep -qi "password\|PGPASSWORD" "$T/calls" "$T/out"'
check "files are private" '[ "$(stat -c %a "$D")" = "600" ] && [ "$(stat -c %a "$D.manifest")" = "600" ] && [ "$(stat -c %a "$T/dumps")" = "700" ]'
check "no partial file is left" '[ -z "$(ls "$T"/dumps/*.partial 2>/dev/null)" ]'

# Retention: 5 old dumps plus the new one, keep 3. The newest verified one is old and must survive.
clear_dumps
for d in 2026-01-01T010101 2026-01-02T010101 2026-01-03T010101 2026-01-04T010101 2026-01-05T010101; do
  for s in "" .sha256 .manifest; do echo old > "$T/dumps/cabin-$d.dump$s"; done
done
echo ok > "$T/dumps/cabin-2026-01-02T010101.dump.verified"
dump --keep 3
check "keep 3 prunes to the newest three plus the verified one" '[ $RC -eq 0 ] && [ "$(dumps)" -eq 4 ] && [ -f "$T/dumps/cabin-2026-01-02T010101.dump" ] && [ -z "$(ls "$T"/dumps/cabin-2026-01-01* 2>/dev/null)" ]'
check "a pruned dump takes its sidecar, manifest and marker with it" '[ -z "$(ls "$T"/dumps/cabin-2026-01-03T010101.dump* 2>/dev/null)" ]'
check "the newest dump survives the prune" '[ -f "$(newest)" ] && [ "$(newest)" != "$T/dumps/cabin-2026-01-05T010101.dump" ]'

before=$(dumps)
fails_clean() { [ $RC -ne 0 ] && [ "$(dumps)" -eq "$before" ] && [ -z "$(ls "$T"/dumps/*.partial 2>/dev/null)" ]; }
reset; touch "$T/dump_fail"; dump --keep 3
check "pg_dump failure exits non-zero, keeps nothing, prunes nothing" 'fails_clean && grep -q "pg_dump failed" "$T/out"'
reset; touch "$T/dump_empty"; dump --keep 3
check "an empty dump is refused" 'fails_clean && grep -q "empty" "$T/out"'
reset; touch "$T/list_unreadable"; dump --keep 3
check "an unreadable dump is refused" 'fails_clean && grep -q "cannot read" "$T/out"'
reset; touch "$T/list_nodata"; dump --keep 3
check "a dump with no table data is refused" 'fails_clean && grep -q "no table data" "$T/out"'
reset; touch "$T/count_fail"; dump --keep 3
check "a failed or non-numeric count fails the run instead of becoming an empty count" 'fails_clean && grep -q "unexpected answer" "$T/out"'
reset; touch "$T/snap_none"; dump --keep 3
check "no snapshot id fails the run" 'fails_clean && ! grep -q "^pg_dump" "$T/calls"'
reset; : > "$T/live_tables"; dump --keep 3
check "a database with no user tables is refused" 'fails_clean && grep -q "no user tables" "$T/out"'
reset; dump --keep 2
check "keep below 3 is refused before any docker call" '[ $RC -ne 0 ] && [ ! -s "$T/calls" ]'
reset; dump --keep abc
check "a non-number is refused" '[ $RC -ne 0 ] && [ ! -s "$T/calls" ]'
reset; dump --force
check "an unknown flag is refused" '[ $RC -ne 0 ] && [ ! -s "$T/calls" ]'
reset; ( flock 9; sleep 4 ) 9>"$T/dumps/.lock" & sleep 0.5
bash "$HERE/cabin-pg-dump" > "$T/out" 2>&1; RC=$?; wait
check "a second dump while one runs is refused" '[ $RC -ne 0 ] && grep -q "already running" "$T/out"'

echo "--- cabin-pg-restore-check"
clear_dumps
reset; dump; D=$(newest)
reset; recheck
check "passes when every restored count equals the manifest" '[ $RC -eq 0 ] && grep -q "PASS, 2 tables" "$T/out" && [ ! -e "$D.verified" ]'
check "counts are read from the scratch database only, never the live one" '! grep -E "^[ci] cabin SELECT count" "$T/sql" && grep -q "^c cabin_rc_.* SELECT count" "$T/sql"'
check "live counts that moved on do not matter (same snapshot)" 'reset; echo 99999 > "$T/live_public.cabin_event"; recheck; [ $RC -eq 0 ]'
check "pre and post restore run, pg_restore fails on the first error" 'reset; recheck; grep -q timescaledb_pre_restore "$T/sql" && grep -q timescaledb_post_restore "$T/sql" && grep -q -- "--exit-on-error" "$T/restore_args"'
check "the extension entries are left out of the restore list, the tables are not" 'reset; recheck; ! grep -q "EXTENSION" "$T/staged_list" && grep -q "TABLE DATA public cabin_event" "$T/staged_list"'
check "the scratch database is dropped, and it is the one that was created" 'reset; recheck; [ "$(cat "$T/created_names")" = "$(sed "s/DROP DATABASE IF EXISTS //" "$T/drops")" ]'
check "--mark writes the verified marker on a pass" 'reset; recheck --mark; [ $RC -eq 0 ] && [ -f "$D.verified" ] && rm -f "$D.verified"'
check "only counts and names are printed" '! grep -q "PGDMP" "$T/out"'
reset; echo 0 > "$T/rest_public.cabin_event"; recheck --mark
check "an empty restored table fails and writes no marker" '[ $RC -eq 1 ] && grep -q "FAIL public.cabin_event EMPTY" "$T/out" && [ ! -e "$D.verified" ]'
reset; echo 999 > "$T/rest_public.cabin_event"; recheck
check "one row off is a failure, not drift" '[ $RC -eq 1 ] && grep -q "FAIL public.cabin_event MISMATCH" "$T/out"'
reset; printf 'public.cabin_event\n' > "$T/restored_tables"; recheck
check "a missing table fails" '[ $RC -eq 1 ] && grep -q "alert_history MISSING" "$T/out"'
reset; printf 'public.alert_history\npublic.cabin_event\npublic.extra\n' > "$T/restored_tables"; recheck
check "an unexpected extra table fails" '[ $RC -eq 1 ] && grep -q "public.extra UNEXPECTED" "$T/out"'
reset; echo 2.30.0 > "$T/ts_container"; recheck
check "a timescaledb version that differs from the manifest fails" '[ $RC -eq 1 ] && grep -q "FAIL timescaledb manifest 2.28.3, container 2.30.0" "$T/out"'
reset; : > "$T/roles"; recheck
check "a missing owning role fails" '[ $RC -eq 1 ] && grep -q "FAIL role cabin is missing" "$T/out"'
reset; touch "$T/restore_fail"; recheck
check "a non-zero pg_restore fails whatever its stderr says" '[ $RC -ne 0 ] && grep -q "pg_restore exited 1" "$T/out" && ! grep -q "PASS" "$T/out"'
reset; touch "$T/count_fail"; recheck
check "a failed count fails closed" '[ $RC -ne 0 ] && ! grep -q "PASS" "$T/out"'
reset; touch "$T/list_fail"; recheck
check "a failed table listing fails closed" '[ $RC -ne 0 ] && ! grep -q "PASS" "$T/out"'
reset; touch "$T/create_fail"; recheck
check "a failed create runs no restore and drops nothing it does not own" '[ $RC -ne 0 ] && [ ! -s "$T/restore_args" ] && [ ! -e "$T/drops" ]'
reset; touch "$T/drop_fail"; recheck
check "a failed cleanup fails the run even when every check passed" '[ $RC -ne 0 ] && grep -q "could not drop scratch database" "$T/out"'
reset; recheck; a=$(cat "$T/created_names"); reset; sleep 1.1; recheck; b=$(cat "$T/created_names")
check "each run uses its own scratch name" '[ -n "$a" ] && [ "$a" != "$b" ]'
reset; ( flock 8; sleep 4 ) 8>"$T/dumps/.restorecheck.lock" & sleep 0.5
recheck; wait
check "a second check while one runs is refused and touches nothing" '[ $RC -ne 0 ] && grep -q "already running" "$T/out" && [ ! -s "$T/calls" ]'
reset; echo tampered >> "$D"; recheck
check "a dump that no longer matches its sha256 is refused before any database call" '[ $RC -ne 0 ] && grep -q "sha256" "$T/out" && [ ! -s "$T/sql" ]'
clear_dumps; reset; dump; D=$(newest); echo "count|public.cabin_event|1" >> "$D.manifest"; reset; recheck
check "an edited manifest is refused by the sidecar" '[ $RC -ne 0 ] && grep -q "sha256" "$T/out"'
clear_dumps; reset; dump; D=$(newest); rm -f "$D.sha256"; reset; recheck
check "a dump with no sidecar is refused" '[ $RC -ne 0 ] && grep -q "no sha256" "$T/out"'
clear_dumps; reset; dump; D=$(newest); touch -d '3 days ago' "$D"; reset; recheck
check "a stale newest dump is refused: the nightly dump has stopped" '[ $RC -ne 0 ] && grep -q "dump has stopped" "$T/out" && [ ! -s "$T/sql" ]'
reset; recheck --dump "$D"
check "an old dump named on purpose may still be checked" '[ $RC -eq 0 ]'
reset; recheck --dump "$T/none.dump"
check "a missing dump is refused" '[ $RC -ne 0 ]'

echo "--- cabin-pg-notice"
reset
bash "$HERE/cabin-pg-notice" cabin-pg-dump.service > "$T/out" 2>&1; RC=$?
check "no channel configured exits 2 and says so, never silent" '[ $RC -eq 2 ] && grep -q "no notice channel" "$T/out"'
HB_NTFY_TOPIC=secret-topic-xyz bash "$HERE/cabin-pg-notice" cabin-pg-dump.service > "$T/out" 2>&1; RC=$?
check "an ntfy send exits 0 and the topic is never printed" '[ $RC -eq 0 ] && grep -q "curl" "$T/curl_calls" && ! grep -q "secret-topic-xyz" "$T/out"'
check "the message names the unit and no database content" 'grep -q "cabin-pg-dump.service failed" "$T/out" && ! grep -qi "count\|dump file\|/storage" "$T/out"'
touch "$T/curl_fail"; HB_NTFY_TOPIC=secret-topic-xyz bash "$HERE/cabin-pg-notice" cabin-pg-restore-check.service > "$T/out" 2>&1; RC=$?
check "a failed send exits 1" '[ $RC -eq 1 ]'
bash "$HERE/cabin-pg-notice" "evil; rm -f x" > "$T/out" 2>&1; RC=$?
check "an unknown unit name is refused" '[ $RC -eq 64 ]'
printf '#!/bin/sh\necho "$@" >> "%s/hook_calls"\nexit 0\n' "$T" > "$T/hook"; chmod +x "$T/hook"
HB_NOTIFY_HOOK="$T/hook" bash "$HERE/cabin-pg-notice" cabin-pg-dump.service > "$T/out" 2>&1; RC=$?
check "the notify hook is called with level title message" '[ $RC -eq 0 ] && grep -q "^critical Database backup problem" "$T/hook_calls"'

echo "--- units"
check "the dump service reports its own failure and is bounded" 'grep -q "^OnFailure=cabin-pg-notice@%n.service" "$HERE/cabin-pg-dump.service" && grep -q "^TimeoutStartSec=" "$HERE/cabin-pg-dump.service"'
check "the restore-check service reports failure and marks verified dumps" 'grep -q "^OnFailure=cabin-pg-notice@%n.service" "$HERE/cabin-pg-restore-check.service" && grep -q "cabin-pg-restore-check --mark" "$HERE/cabin-pg-restore-check.service"'
check "both timers are nightly and persistent, restore check after the dump" 'grep -q "03:15:00" "$HERE/cabin-pg-dump.timer" && grep -q "04:30:00" "$HERE/cabin-pg-restore-check.timer" && grep -q "Persistent=true" "$HERE/cabin-pg-restore-check.timer"'
check "the notice template reads the heartbeat environment file" 'grep -q "EnvironmentFile=-/etc/cabin-recovery-heartbeat.env" "$HERE/cabin-pg-notice@.service"'

[ $FAILS -eq 0 ] && echo "all passed" || { echo "$FAILS failed"; cat "$T/out"; exit 1; }
