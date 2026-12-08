#!/usr/bin/env bash
# Tests for cabin-env-check and for the backend deploy step's health check and rollback (2026-12-04 outage).
# Stub docker/curl/git/sleep on PATH and throwaway files; no real env file, container or service is touched.
#   bash scripts/host/test_cabin_env_check.sh
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
SCRIPT="$HERE/cabin-env-check"
WORKFLOW="$HERE/../../.github/workflows/deploy-cabin-backend.yml"
W=$(mktemp -d)
trap 'rm -rf -- "${W:?}"' EXIT
PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); echo "  ok   $1"; }
bad()  { FAIL=$((FAIL+1)); echo "  FAIL $1"; }
check(){ if eval "$2"; then ok "$1"; else bad "$1  [$2]"; fi; }
PY=$(command -v python3 || command -v python) || { echo "FAIL: needs python"; exit 1; }

export MSYS=winsymlinks:nativestrict
SYMLINKS=no
: >"$W/probe"; if ln -s "$W/probe" "$W/probe.link" 2>/dev/null && [ -L "$W/probe.link" ]; then SYMLINKS=yes; fi
if [ "$SYMLINKS" = no ] && [ "${CI:-}" = true ]; then echo "FAIL: CI must support symlinks"; exit 1; fi

mkdir -p "$W/bin"
cat >"$W/bin/docker" <<'EOF'
#!/usr/bin/env bash
echo "$*" >>"$W/argv.log"
case "$1" in
  inspect) case "$*" in *State.Running*) cat "$W/pg_running" ;; *Config.Image*) echo cabin-backend:previous1 ;; esac ;;
  exec) IFS= read -r p
        [ -f "$W/pg_unreachable" ] && { echo "psql: error: connection refused"; exit 2; }
        [ -f "$W/pg_trusts" ] && { echo 1; exit 0; }
        [ "$p" = "$(cat "$W/pg_password")" ] && { echo 1; exit 0; }
        echo 'psql: error: FATAL:  password authentication failed for user "cabin"'; exit 2 ;;
  compose) case "$*" in *" up "*) echo "$IMAGE_TAG" >"$W/running_tag" ;; esac ;;
  image|tag) exit 0 ;;
  logs) cat "$W/backend_log" 2>/dev/null ;;
esac
EOF
cat >"$W/bin/curl" <<'EOF'
#!/usr/bin/env bash
grep -qx "$(cat "$W/running_tag" 2>/dev/null)" "$W/healthy_tags" 2>/dev/null && { echo '{"status":"UP"}'; exit 0; }
exit 22
EOF
cat >"$W/bin/git" <<'EOF'
#!/usr/bin/env bash
echo newsha1
EOF
cat >"$W/bin/sleep" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
chmod +x "$W"/bin/*
export W PATH="$W/bin:$PATH"

I=cabin-orchestration-platform/infra
export CABIN_ENV_OWNER="$W/owner" CABIN_ENV_DEPLOY="$W/deploy"
fresh() { # fresh [one]  -- "one": the deploy checkout IS the owner checkout (works without symlinks)
  rm -rf "$W/owner" "$W/deploy" "$W/argv.log" "$W/pg_unreachable" "$W/pg_trusts"
  mkdir -p "$W/owner/$I/production-stack" "$W/deploy/$I/production-stack"
  printf 'POSTGRES_PASSWORD=s3cret-value\nOTHER=1\n' >"$W/owner/$I/.env"
  echo 'X=1' >"$W/owner/$I/production-stack/.env"
  export CABIN_ENV_DEPLOY="$W/deploy"
  if [ "${1:-}" = one ]; then export CABIN_ENV_DEPLOY="$W/owner"
  elif [ "$SYMLINKS" = yes ]; then
    ln -s "$W/owner/$I/.env" "$W/deploy/$I/.env"; ln -s "$W/owner/$I/production-stack/.env" "$W/deploy/$I/production-stack/.env"
  fi
  echo true >"$W/pg_running"; echo s3cret-value >"$W/pg_password"
}
run() { bash "$SCRIPT" >"$W/out" 2>&1; echo $?; }

echo "env check"
fresh one
check "good files and password: exit 0" "[ \$(run) = 0 ]"
check "the password is never printed or put on a command line" "! grep -q s3cret $W/out $W/argv.log"
if [ "$SYMLINKS" = yes ]; then
  fresh; check "linked deploy files: exit 0" "[ \$(run) = 0 ]"
  fresh; rm "$W/deploy/$I/.env"; cp "$W/owner/$I/.env" "$W/deploy/$I/.env"
  check "a copy in place of the link, even identical: exit 1" "[ \$(run) = 1 ]"
else
  echo "  SKIP linked-file cases: no symlinks on this platform (run in Linux CI)"
fi
fresh; cp "$W/owner/$I/.env" "$W/deploy/$I/.env"; rm -f "$W/deploy/$I/production-stack/.env"
cp "$W/owner/$I/production-stack/.env" "$W/deploy/$I/production-stack/.env"
[ -L "$W/deploy/$I/.env" ] && { rm "$W/deploy/$I/.env"; echo 'POSTGRES_PASSWORD=s3cret-value' >"$W/deploy/$I/.env"; }
check "separate deploy files are refused" "[ \$(run) = 1 ] && grep -q 'BAD link: deploy infra/.env ' $W/out"
fresh one; echo other-password >"$W/pg_password"
check "a password the database refuses: exit 1" "[ \$(run) = 1 ] && grep -q 'database refuses' $W/out && ! grep -q s3cret $W/out"
fresh one; printf 'POSTGRES_PASSWORD="s3cret-value"\r\n' >"$W/owner/$I/.env"
check "quotes and a carriage return are not part of the password" "[ \$(run) = 0 ]"
fresh one; printf 'POSTGRES_PASSWORD=old\nPOSTGRES_PASSWORD=s3cret-value\n' >"$W/owner/$I/.env"
check "the last assignment wins, as in compose" "[ \$(run) = 0 ]"
fresh one; echo 'OTHER=1' >"$W/owner/$I/.env"
check "no password at all: exit 1" "[ \$(run) = 1 ]"
fresh one; printf 'POSTGRES_PASSWORD=s3cret-value # note\n' >"$W/owner/$I/.env"
check "syntax compose would read differently is not guessed: exit 2" "[ \$(run) = 2 ]"
fresh one; printf 'POSTGRES_PASSWORD=s3cret${X}\n' >"$W/owner/$I/.env"
check "an interpolated value is not guessed: exit 2" "[ \$(run) = 2 ]"
fresh one
check "a variable in the environment wins over .env, as in compose" "[ \$(POSTGRES_PASSWORD=wrong-one run) = 1 ]"
fresh one; : >"$W/pg_trusts"
check "a database that accepts any password proves nothing: exit 2" "[ \$(run) = 2 ]"
fresh one; echo false >"$W/pg_running"
check "postgres not running: exit 2" "[ \$(run) = 2 ]"
fresh one; : >"$W/pg_unreachable"
check "database unreachable: exit 2" "[ \$(run) = 2 ]"

echo "backend deploy step: health check and rollback"
cat >"$W/extract.py" <<'EOF'
import re, sys
text = open(sys.argv[1], encoding="utf-8").read().replace("\r\n", "\n")
m = re.search(r"- name: Build, deploy, health-check, roll back on failure\n.*?run: \|\n(.*?)\n        env:", text, re.S)
assert m, "could not find the deploy step"
body = m.group(1)
indent = min(len(l) - len(l.lstrip()) for l in body.split("\n") if l.strip())
sys.stdout.buffer.write(("\n".join(l[indent:] for l in body.split("\n")) + "\n").encode("utf-8"))
EOF
"$PY" "$W/extract.py" "$WORKFLOW" >"$W/step.sh" || { echo "FAIL: could not extract the deploy step"; exit 1; }
mkdir -p "$W/repo/$I"
export RUNNER_TEMP="$W" BUILD_SHA=newsha1 BUILD_SOURCE="$W/src"
: >"$W/pin-check.sh"
deploy() { rm -f "$W/running_tag"; DEPLOY_PATH="$W/repo" bash -e "$W/step.sh" >"$W/out" 2>&1; echo $?; }

echo newsha1 >"$W/healthy_tags"; : >"$W/backend_log"
check "a healthy new image deploys" "[ \$(deploy) = 0 ] && grep -q 'DEPLOY SUCCEEDED' $W/out"
echo 'exit 1' >"$W/pin-check.sh"; : >"$W/argv.log"
check "a failed pin check stops before compose up" "[ \$(deploy) = 1 ] && ! grep -q ' up ' $W/argv.log"
: >"$W/pin-check.sh"
echo previous1 >"$W/healthy_tags"
check "unhealthy new image, healthy rollback: fails and says the previous image is healthy" "[ \$(deploy) = 1 ] && grep -q 'previous image is healthy' $W/out && ! grep -q 'ROLLBACK DID NOT RECOVER' $W/out"
: >"$W/healthy_tags"; echo 'FATAL: password authentication failed for user "cabin"' >"$W/backend_log"
check "rollback also unhealthy: says the backend is DOWN" "[ \$(deploy) = 1 ] && grep -q 'ROLLBACK DID NOT RECOVER' $W/out && ! grep -q 'previous image is healthy' $W/out"
check "and names the database password failure" "grep -q '::error::The backend log shows a database password failure' $W/out"
echo "backend deploy preflight step: only a verified result reaches compose up"
cat >"$W/extract_pre.py" <<'EOF'
import re, sys
text = open(sys.argv[1], encoding="utf-8").read().replace("\r\n", "\n")
start = text.index("- name: Preflight -- deploy reads the live env files")
build = text.index("- name: Build, deploy, health-check, roll back on failure")
assert start < build, "the preflight must precede the deploy step"
step = text[start:text.index("\n      - name:", start + 10)]
# Actions skips later steps after a failure only while neither of these is present.
between = text[start:text.index("\n        env:", build)]
assert "continue-on-error" not in between and "always()" not in between and "failure()" not in between
m = re.search(r"run: \|\n(.*?)\n        env:", step, re.S)
assert m, "could not find the preflight script"
body = m.group(1)
indent = min(len(l) - len(l.lstrip()) for l in body.split("\n") if l.strip())
sys.stdout.buffer.write(("\n".join(l[indent:] for l in body.split("\n")) + "\n").encode("utf-8"))
EOF
"$PY" "$W/extract_pre.py" "$WORKFLOW" >"$W/pre.sh" || { echo "FAIL: could not extract the preflight step"; exit 1; }
mkdir -p "$W/repo/scripts/host"
job() { # job RC -- the two steps in order, as Actions runs them: the deploy runs only if the preflight succeeded
  printf 'exit %s\n' "$1" >"$W/repo/scripts/host/cabin-env-check"
  rm -f "$W/argv.log" "$W/running_tag"
  DEPLOY_PATH="$W/repo" bash -e "$W/pre.sh" >"$W/out" 2>&1 || return 1
  DEPLOY_PATH="$W/repo" bash -e "$W/step.sh" >>"$W/out" 2>&1
}
ups() { cat "$W/argv.log" 2>/dev/null | grep -c ' up ' || true; } # 0 also when docker was never called
echo newsha1 >"$W/healthy_tags"
check "result 0: the deploy runs" "job 0 && [ \$(ups) -ge 1 ]"
check "result 1: fails and compose up is never called" "! job 1 && [ \$(ups) -eq 0 ]"
check "result 2, unverified: fails closed and compose up is never called" "! job 2 && [ \$(ups) -eq 0 ] && grep -q 'could not be verified' $W/out"
check "a missing or crashing checker also stops the deploy" "! job 127 && [ \$(ups) -eq 0 ]"

echo
echo "passed $PASS, failed $FAIL"
[ "$FAIL" -eq 0 ]
