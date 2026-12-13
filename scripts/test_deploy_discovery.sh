#!/usr/bin/env bash
# Offline test of scripts/deploy-discovery.sh with a fake docker on PATH (W-230). Real git, no docker, no network.
# Run: bash scripts/test_deploy_discovery.sh [other copy of the script, for mutation checks]
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
TARGET=${1:-$HERE/deploy-discovery.sh}; TARGET=$(cd "$(dirname "$TARGET")" && pwd)/$(basename "$TARGET")
FAKE="$HERE/fake_docker_discovery.py"
PY=$(command -v python3 || command -v python) || { echo "FAIL: needs python"; exit 1; }
REAL_TIMEOUT=$(command -v timeout) || { echo "FAIL: needs timeout"; exit 1; }
PASS=0; FAIL=0
T=$(mktemp -d); trap 'rm -rf -- "${T:?}"' EXIT
mkdir -p "$T/bin" "$T/infra" "$T/src/cabin-orchestration-platform/discovery-service"; echo "exit 0" >"$T/ok.sh"
printf 'services:\n  cabin-discovery:\n    build:\n      context: ../discovery-service\n' >"$T/infra/docker-compose.yml"
printf 'services:\n' >"$T/infra/docker-compose.m920q.yml"
native() { cygpath -m "$1" 2>/dev/null || printf %s "$1"; }
printf '#!/usr/bin/env bash\nexec "%s" "%s" "$@"\n' "$PY" "$FAKE" >"$T/bin/docker"
# The `timeout` shim hands the requested bound to the fake, then runs the command with no limit, so that slow
# process start-up cannot fail a case. A simulated timeout is a status the fake returns.
printf '#!/usr/bin/env bash\nexport TIMEOUT_LIMIT=$1\nshift\nexec "$@"\n' >"$T/bin/timeout"
chmod +x "$T/bin/docker" "$T/bin/timeout"
# Anything the harness itself writes to stderr is a harness error and fails the run.
exec 3>&2 2>"$T/harness.err"

fail() { FAIL=$((FAIL+1)); echo "  FAIL $1"; }
check() { if eval "$2"; then PASS=$((PASS+1)); echo "  ok   $1"; else fail "$1"; diag; fi; }
diag() { echo "       exit=${RC:-?} elapsed=${ELAPSED:-?}s stage=$(q '([" ".join(c["args"][-3:]) for c in L if c["args"][0] in ("compose","tag")] or ["before any change"])[-1]') last=$(tail -1 "$T/out" | cut -c1-100)"; }
# state <faults json> [container json]; the default is a healthy old release
OLD='{"image":"sha256:old","ref":"cabin-discovery:latest","status":"running","health":"healthy"}'
state() { rm -f -- "${T:?}/pending" "${T:?}/state.json.release" "${T:?}/state.json.phase"; printf '{"faults":%s,"tags":{"cabin-discovery:latest":"sha256:old"},"container":%s,"log":[]}' "$1" "${2:-$OLD}" >"$T/state.json"; }
q() { "$PY" -c 'import json,sys; S=json.load(open(sys.argv[1])); C=S["container"] or {}; L=S["log"]; T=S["tags"]
U=[c for c in L if c["args"][0]=="compose" and "up" in c["args"]]; B=[c for c in L if c["args"][0]=="compose" and "build" in c["args"]]
print(eval(sys.argv[2]))' "$T/state.json" "$1"; }
is() { [ "$(q "$1")" = True ]; }
# Every docker call carries the bound for its operation: build 88, up 77, anything else 30. None is unbounded.
UNBOUNDED='[(" ".join(c["args"][:2]), c["limit"]) for c in L if c["limit"] != ("88" if c in B else "77" if c in U else "30")]'
bounds() { local bad; bad=$(q "$UNBOUNDED"); [ "$bad" = "[]" ] || fail "docker call without its bound: $(cut -c1-160 <<<"$bad")"; }
# Every build reads the pinned discovery directory, through an override naming that service only, for that
# service only, under the release tag.
sources() {
  local want bad; want=$(native "${1:-$T/src}/cabin-orchestration-platform/discovery-service")
  bad=$(WANT=$want q '[(c.get("context"), c.get("services"), c.get("overrides"), c["tag"]) for c in B if (c.get("context"), c.get("services"), c.get("overrides"), c["tag"]) != (__import__("os").environ["WANT"], ["cabin-discovery"], ["cabin-discovery"], "abc1234")]')
  [ "$bad" = "[]" ] || fail "build did not use the pinned source: $(cut -c1-160 <<<"$bad")"
}
settle() { "$PY" "$FAKE" --settle "$T/state.json" || fail "a fake docker call is still running"; }
ENVS() { export PATH="$T/bin:$PATH" STATE="$T/state.json" HEALTH_TRIES=3 HEALTH_SLEEP=0 UP_LIMIT=77 BUILD_LIMIT=88 PENDING_FILE="$T/pending" BUILD_SOURCE="$T/src" PIN_CHECK="$T/ok.sh"; unset TIMEOUT_LIMIT; }
run() { # EXTRA overrides settings; the watchdog ends a genuine hang, and is a failure unless WATCHDOG was set
  local start=$SECONDS
  ( ENVS; [ -z "${EXTRA:-}" ] || export ${EXTRA}; "$REAL_TIMEOUT" "${WATCHDOG:-300}" bash "$TARGET" "$T/infra" "${RELEASE_TAG:-abc1234}" ) >"$T/out" 2>&1; RC=$?
  ELAPSED=$((SECONDS-start))
  [ "$RC" -ne 124 ] || [ -n "${WATCHDOG:-}" ] || fail "unexpected watchdog after ${ELAPSED}s"
  [ -z "${WATCHDOG:-}" ] || : >"$T/state.json.release"
  settle; bounds; sources "${SOURCE:-}"
}
# every up: discovery alone, all three flags, and the release tag or the recovery tag only
SCOPED='all(c["args"][c["args"].index("up")+1:]==["-d","--no-deps","--no-build","cabin-discovery"] and c["tag"] in ("abc1234","lkg") for c in U)'
UPTAGS='[c["tag"] for c in U]'
KEPT='T["cabin-discovery:latest"]=="sha256:old"'
red() { [ "$RC" -ne 0 ]; }

echo "release"
state '{}'; run
check "healthy release: green, exact image running, latest promoted after it" "[ $RC -eq 0 ] && is 'C[\"image\"]==\"sha256:new\" and T[\"cabin-discovery:latest\"]==\"sha256:new\" and len(B)==1 and $UPTAGS==[\"abc1234\"] and $SCOPED'"
check "the build is one call, bounded by the build limit" "is 'len(B)==1 and B[0][\"limit\"]==\"88\"'"
state '{"containerd":true}'; run
check "containerd image store: same result" "[ $RC -eq 0 ] && is 'C[\"image\"]==\"sha256:new\" and T[\"cabin-discovery:latest\"]==\"sha256:new\" and $SCOPED'"

echo "failed release, recovery succeeds"
for f in wrong-id unhealthy starting exits up-fails times-out; do
  state "{\"release\":\"$f\"}"; run
  check "$f: recovers to the captured image, stays red, latest not moved" "red && is '$UPTAGS==[\"abc1234\",\"lkg\"] and C[\"image\"]==\"sha256:old\" and C[\"health\"]==\"healthy\" and $KEPT and $SCOPED' && grep -q 'rolled back' $T/out"
done
state '{"containerd":true,"release":"unhealthy"}'; run
check "containerd image store: recovery verified" "red && is 'C[\"image\"]==\"sha256:old\" and $KEPT' && grep -q 'rolled back' $T/out"

echo "failed release, recovery fails"
for f in up-fails unhealthy starting wrong-id times-out; do
  state "{\"release\":\"unhealthy\",\"recovery\":\"$f\"}"; run
  check "recovery $f: red, says manual attention, never says rolled back, latest not moved" "red && grep -q 'manual attention' $T/out && ! grep -q 'rolled back' $T/out && is '$KEPT and $UPTAGS==[\"abc1234\",\"lkg\"]'"
done
echo "watchdog for a genuine hang"
state '{"release":"wedged"}'; WATCHDOG=20 run
check "a wedged command is ended by the watchdog, reported, marker left" "[ $RC -eq 124 ] && [ -s $T/pending ] && is '$KEPT'"

echo "no verified recovery target: nothing is built or replaced"
refused() { red && is 'not U and not B and '"$KEPT"; }
state '{}' null; run;                                   check "no running container" refused
state '{}' "${OLD/healthy/unhealthy}"; run;             check "running container unhealthy" refused
state '{}' "${OLD/\"running\"/\"exited\"}"; run;        check "container not running" refused
state '{"gone":["sha256:old"]}'; run;                   check "prior image missing" refused
state '{"containerd":true}' "${OLD/:latest/:gone-tag}"; run; check "containerd: the container's reference no longer exists" refused
state '{"containerd":true}' "${OLD/sha256:old/sha256:older}"; run; check "containerd: the reference has moved to another build (stale)" refused
state '{"tag":true}'; run;                              check "the recovery tag cannot be written" refused
state '{"daemon":true}'; run;                           check "docker image inspect broken" refused

echo "failures before replacement"
state '{"build":true}'; run
check "failed build: red, no up, running and latest unchanged" "red && is 'not U and C[\"image\"]==\"sha256:old\" and $KEPT'"
printf 'exit 1\n' >"$T/pin.sh"; state '{}'; EXTRA="PIN_CHECK=$T/pin.sh" run
check "failed pin check: red, no up" "red && is 'len(B)==1 and not U and $KEPT'"
echo "identity: a healthy substitute never counts"
# hook <python statements on S>: run by the pin check, after the build and before up
hook() { printf '%s\n' "\"$PY\" -c 'import json,sys; S=json.load(open(sys.argv[1])); $1; json.dump(S,open(sys.argv[1],\"w\"))' \"$T/state.json\"" >"$T/hook.sh"; EXTRA="PIN_CHECK=$T/hook.sh"; }
nowrong() { red && ! grep -q 'rolled back' "$T/out" && ! grep -q SUCCEEDED "$T/out"; }
for store in false true; do
  s="containerd=$store"
  state "{\"containerd\":$store}"; hook 'S["tags"]["cabin-discovery:lkg"]="sha256:sub"'; run; EXTRA=
  check "$s: lkg moved before up: nothing replaced" "nowrong && is 'not U and $KEPT'"
  state "{\"containerd\":$store}"; hook 'S["tags"]["cabin-discovery:abc1234"]="sha256:sub"'; run; EXTRA=
  check "$s: build tag moved before up: nothing replaced" "nowrong && is 'not U and $KEPT'"
  state "{\"containerd\":$store,\"swap_at_up\":\"release\"}"; run
  check "$s: build tag swapped at up: detected, recovered to the captured image" "red && ! grep -q SUCCEEDED $T/out && grep -q 'rolled back' $T/out && is 'C[\"image\"]==\"sha256:old\" and $KEPT'"
  state "{\"containerd\":$store,\"release\":\"unhealthy\",\"lkg_moves_at_release\":true}"; run
  check "$s: lkg lost during release: wrong image refused, manual attention" "nowrong && grep -q 'manual attention' $T/out && is '$UPTAGS==[\"abc1234\"] and $KEPT'"
  state "{\"containerd\":$store,\"release\":\"unhealthy\",\"swap_at_up\":\"recovery\"}"; run
  check "$s: lkg swapped at recovery up: manual attention, never rolled back" "nowrong && grep -q 'manual attention' $T/out && is '$KEPT'"
done

echo "promotion"
state '{"tag_latest":true}'; run
check "latest cannot be moved: new service kept, red, reconcile message" "red && grep -q 'reconcile' $T/out && is 'C[\"image\"]==\"sha256:new\" and $UPTAGS==[\"abc1234\"] and $KEPT'"
state '{"swap_at_promote":true}'; run
check "latest ends on another image: red, reconcile message" "red && grep -q 'reconcile' $T/out && ! grep -q SUCCEEDED $T/out && is 'C[\"image\"]==\"sha256:new\" and $UPTAGS==[\"abc1234\"]'"

echo "running service changed before up"
for change in 'S["container"]["image"]="sha256:sub"' 'S["container"]["health"]="unhealthy"' 'S["container"]["cid"]="c9"'; do
  state '{}'; hook "$change"; run; EXTRA=
  check "$change: no up" "nowrong && is 'not U and $KEPT'"
done

echo "logs and cancellation"
state '{"release":"unhealthy"}'; run
check "no container log is read into CI output" "is 'not [c for c in L if c[\"args\"][0]==\"logs\"]'"
check "a verified recovery clears the pending marker" "[ ! -e $T/pending ]"
state '{}'; run
check "a verified release clears the pending marker" "[ $RC -eq 0 ] && [ ! -e $T/pending ]"
cancel() { # cancel <signal> <faults> <phase>: signal only once the fake reports that phase; wait at most 60 s
  state "$2"; REACHED=
  set -m
  ( ENVS; export HEALTH_TRIES=600 HEALTH_SLEEP=1; exec bash "$TARGET" "$T/infra" abc1234 ) >"$T/out" 2>&1 &
  local pid=$! i
  set +m
  local start=$SECONDS
  for ((i = 0; i < 1500; i++)); do [ "$(cat "$T/state.json.phase" 2>/dev/null)" = "$3" ] && { REACHED=1; break; }; sleep 0.2; done
  kill -"$1" "$pid" 2>/dev/null; : >"$T/state.json.release"
  for ((i = 0; i < 600; i++)); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
  if kill -0 "$pid" 2>/dev/null; then fail "unexpected watchdog: still running 60 s after SIG$1"; kill -KILL "$pid"; fi
  wait "$pid" 2>/dev/null; RC=$?; ELAPSED=$((SECONDS-start)); settle; bounds; sources
}
next_run_refuses() { # <label>
  cp "$T/pending" "$T/pending.keep"; : >"$T/out"
  "$PY" -c 'import json,sys; S=json.load(open(sys.argv[1])); S["log"]=[]; S["faults"]={}; json.dump(S,open(sys.argv[1],"w"))' "$T/state.json"; run
  check "$1: the next run refuses, marker intact" "red && grep -q 'unverified' $T/out && is 'not U and not B' && cmp -s $T/pending $T/pending.keep"
}
for case in 'starting:{"release":"starting"}:waiting' 'promoting:{"hold_promote":true}:promoting'; do
  name=${case%%:*}; rest=${case#*:}; faults=${rest%:*}; ph=${rest##*:}
  for sig in TERM INT KILL; do
    cancel $sig "$faults" "$ph"
    check "$sig while $name: phase reached, red, marker left, latest not moved, nothing claimed" "[ -n \"$REACHED\" ] && nowrong && [ -s $T/pending ] && is '$KEPT'"
    [ $sig = KILL ] || check "$sig while $name: says cancelled and unverified" "grep -q 'cancelled' $T/out"
    next_run_refuses "$sig while $name"
  done
done

echo "promotion keeps the marker until it is verified"
state '{"tag_latest":true}'; run
check "latest cannot be moved: marker kept" "red && [ -s $T/pending ]"
next_run_refuses "failed promotion"
state '{"swap_at_promote":true}'; run
check "latest on another image: marker kept" "red && [ -s $T/pending ]"

echo "reserved tags"
for reserved in latest lkg; do
  state '{}'; RELEASE_TAG=$reserved run
  check "tag $reserved: refused before any docker call, tags unchanged" "red && grep -q reserved $T/out && is 'L==[] and T=={\"cabin-discovery:latest\":\"sha256:old\"}' && [ ! -e $T/pending ]"
done

echo "mandatory inputs"
for bad in 'BUILD_SOURCE=' 'PIN_CHECK=' "BUILD_SOURCE=$T/nowhere" "PIN_CHECK=$T/nowhere" 'PENDING_FILE=relative/pending'; do
  state '{}'; EXTRA="$bad" run; EXTRA=
  check "${bad%%=*} unusable (${bad#*=}): refused, nothing built" "red && is 'not U and not B'"
done

echo "real pin helper: a discovery input that changes after pinning stops the release"
export GIT_CONFIG_GLOBAL="$T/gitconfig" GIT_CONFIG_NOSYSTEM=1
git config --global user.email test@example.invalid; git config --global user.name test
git config --global init.defaultBranch main; git config --global core.autocrlf false
D=cabin-orchestration-platform/discovery-service
git init -q --bare "$T/origin.git"; git clone -q "$T/origin.git" "$T/author" 2>/dev/null
publish() { mkdir -p "$T/author/$D"; echo "$1" >"$T/author/$D/app.py"; git -C "$T/author" add -A && git -C "$T/author" commit -qm "$1" && git -C "$T/author" push -q origin main; }
publish v1; C1=$(git -C "$T/author" rev-parse HEAD)
git clone -q "$T/origin.git" "$T/deploy"; git -C "$T/deploy" checkout -q -b deploy-main
bash "$HERE/pin-build-source.sh" "$T/deploy" "$C1" "$T/pinned-source" "$D" >"$T/pin.out" 2>&1; pinned=$?
PINNED="BUILD_SOURCE=$T/pinned-source PIN_CHECK=$T/pin-check.sh"
SOURCE="$T/pinned-source"
state '{}'; EXTRA="$PINNED" run; EXTRA=
check "pinned and unchanged: released" "[ $pinned -eq 0 ] && [ $RC -eq 0 ] && is 'len(U)==1'"
publish v2; git -C "$T/deploy" pull -q --ff-only origin main
state '{}'; EXTRA="$PINNED" run; EXTRA=
check "input moved after pinning: built, then refused before up" "red && grep -q 'changed during this run' $T/out && is 'len(B)==1 and not U and $KEPT' && [ ! -e $T/pending ]"
SOURCE=

errors=$(grep -v -E 'Killed|Terminated|Interrupt' "$T/harness.err")
[ -z "$errors" ] || fail "harness errors: $(head -5 <<<"$errors")"
exec 2>&3
echo
echo "passed $PASS, failed $FAIL"
[ "$FAIL" -eq 0 ]
