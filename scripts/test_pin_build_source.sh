#!/usr/bin/env bash
# Tests for pin-build-source.sh and for the "Pull latest" step of the two workflows that call it.
# Real git against throwaway repositories; no network, no docker. Run: bash scripts/test_pin_build_source.sh
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
PIN="$HERE/pin-build-source.sh"
PY=$(command -v python3 || command -v python) || { echo "FAIL: needs python"; exit 1; }
W=$(mktemp -d)
trap 'rm -rf -- "${W:?}"' EXIT
PASS=0; FAIL=0
check() { if eval "$2"; then PASS=$((PASS+1)); echo "  ok   $1"; else FAIL=$((FAIL+1)); echo "  FAIL $1  [$2]"; fi; }

export GIT_CONFIG_GLOBAL="$W/gitconfig" GIT_CONFIG_NOSYSTEM=1
git config --global user.email test@example.invalid
git config --global user.name test
git config --global init.defaultBranch main
git config --global core.autocrlf false

head_of() { git -C "$W/deploy" rev-parse HEAD; }
commit() { # commit <path> <content> -- on main, pushed; prints the SHA
  mkdir -p "$(dirname "$W/author/$1")"; echo "$2" >"$W/author/$1"
  git -C "$W/author" add -A && git -C "$W/author" commit -qm "$1" && git -C "$W/author" push -q origin main
  git -C "$W/author" rev-parse HEAD
}
fresh() { # deploy checkout at C0, on deploy-main, like the host's
  rm -rf "$W/origin.git" "$W/author" "$W/deploy" "$W/temp"
  git init -q --bare "$W/origin.git"
  git clone -q "$W/origin.git" "$W/author" 2>/dev/null
  mkdir -p "$W/author/scripts"; cp "$PIN" "$W/author/scripts/pin-build-source.sh"
  echo 'node_modules/' >"$W/author/.gitignore"
  C0=$(commit svc/app.txt v0)
  git clone -q "$W/origin.git" "$W/deploy"
  git -C "$W/deploy" checkout -q -b deploy-main
  mkdir -p "$W/temp"
  OUT="$W/temp/pinned-source"
}
pin() { # pin <sha> [paths...]
  local sha=$1; shift; [ $# -gt 0 ] || set -- svc
  : >"$W/env"; GITHUB_ENV="$W/env" GITHUB_STEP_SUMMARY="$W/summary" bash "$PIN" "$W/deploy" "$sha" "$OUT" "$@" >"$W/out" 2>&1
}

echo "pin: normal and advancing main"
fresh; C1=$(commit svc/app.txt v1)
check "a stale checkout moves forward to the requested commit" "pin $C1 && [ \$(head_of) = $C1 ] && [ \$(cat $OUT/svc/app.txt) = v1 ]"
check "the job gets the source path and the requested short SHA" "grep -qx BUILD_SOURCE=$OUT $W/env && grep -qx BUILD_SHA=\$(git -C $W/deploy rev-parse --short $C1) $W/env"
fresh; C1=$(commit svc/app.txt v1); C2=$(commit svc/app.txt v2)
check "main has moved on: the requested commit is built, not the tip" "pin $C1 && [ \$(head_of) = $C1 ] && [ \$(cat $OUT/svc/app.txt) = v1 ]"

echo "pin: checkout already ahead (late run)"
fresh; C1=$(commit svc/app.txt v1); C2=$(commit docs/note.txt n); git -C "$W/deploy" fetch -q && git -C "$W/deploy" reset -q --hard "$C2"
check "same inputs: continues, builds the requested commit, checkout does not move back" "pin $C1 && [ \$(head_of) = $C2 ] && [ ! -e $OUT/docs ] && grep -q 'deploy checkout:  $C2' $W/out"
fresh; C1=$(commit svc/app.txt v1); C2=$(commit svc/app.txt v2); git -C "$W/deploy" fetch -q && git -C "$W/deploy" reset -q --hard "$C2"
check "different inputs: stops as superseded" "! pin $C1 && grep -q superseded $W/out"
check "and leaves the checkout, the export and the job env untouched" "[ \$(head_of) = $C2 ] && [ ! -e $OUT ] && [ ! -s $W/env ]"
check "a second input path counts too" "! pin $C1 docs svc"

echo "pin: advancing main with configuration and docs changes"
for changed in cabin-orchestration-platform/infra/docker-compose.m920q.yml docs/ontology.yaml cabin-orchestration-platform/infra/init-db/01.sql; do
  fresh; C1=$(commit svc/app.txt v1); C2=$(commit "$changed" new)
  P="svc cabin-orchestration-platform/infra/docker-compose.m920q.yml docs cabin-orchestration-platform/infra/init-db"
  check "$changed only on the tip: the requested commit's configuration is used" "pin $C1 $P && [ \$(head_of) = $C1 ] && [ ! -e $W/deploy/$changed ]"
  git -C "$W/deploy" reset -q --hard "$C2"
  check "$changed already in the checkout: superseded" "! pin $C1 $P && grep -q superseded $W/out && [ \$(head_of) = $C2 ]"
done

echo "pin: the check before up"
fresh; C1=$(commit svc/app.txt v1); C2=$(commit docs/note.txt n); C3=$(commit svc/app.txt v3); pin "$C1" svc
check "nothing moved: the check passes" "bash $W/temp/pin-check.sh"
git -C "$W/deploy" reset -q --hard "$C2"
check "moved, inputs identical: passes" "bash $W/temp/pin-check.sh"
git -C "$W/deploy" reset -q --hard "$C3"
check "moved, an input differs: fails" "! bash $W/temp/pin-check.sh >$W/out 2>&1 && grep -q 'changed during this run' $W/out"
git -C "$W/deploy" reset -q --hard "$C1"; echo edit >"$W/deploy/svc/app.txt"
check "an input edited by hand: fails" "! bash $W/temp/pin-check.sh >/dev/null 2>&1"

echo "pin: rerun and another writer"
fresh; C1=$(commit svc/app.txt v1); pin "$C1"; echo junk >"$OUT/left-over"
check "a rerun gives the same source, without left-overs" "pin $C1 && [ \$(cat $OUT/svc/app.txt) = v1 ] && [ ! -e $OUT/left-over ]"
C2=$(commit svc/app.txt v2); git -C "$W/deploy" fetch -q && git -C "$W/deploy" reset -q --hard "$C2"
check "another writer moving the checkout does not change the build source" "[ \$(cat $OUT/svc/app.txt) = v1 ]"

echo "pin: refusals"
fresh; C1=$(commit svc/app.txt v1)
git -C "$W/author" checkout -q -b side "$C0"; echo s >"$W/author/svc/app.txt"; git -C "$W/author" commit -qam side; git -C "$W/author" push -q origin side
SIDE=$(git -C "$W/author" rev-parse HEAD); git -C "$W/author" checkout -q main
check "a commit that is not on main is refused" "! pin $SIDE && [ \$(head_of) = $C0 ] && [ ! -e $OUT ]"
check "a short SHA or a branch name is refused" "! pin ${C1:0:8} && ! pin main"
mkdir -p "$W/temp/other"; echo keep >"$W/temp/other/file"
check "only a directory named pinned-source is ever replaced" "! OUT=$W/temp/other pin $C1 && [ -f $W/temp/other/file ]"
git -C "$W/deploy" fetch -q; git -C "$W/deploy" reset -q --hard "$SIDE"
check "a diverged checkout is refused" "! pin $C1 && grep -q diverged $W/out && [ \$(head_of) = $SIDE ]"
git -C "$W/deploy" reset -q --hard "$C0"; git -C "$W/deploy" remote set-url origin "$W/nowhere"
check "a failed fetch stops before anything moves" "! pin $C1 && [ \$(head_of) = $C0 ] && [ ! -e $OUT ]"
fresh; C1=$(commit svc/app.txt v1); mkdir -p "$W/deploy/svc/node_modules"; echo x >"$W/deploy/svc/node_modules/m"
check "an ignored file under an input is named and left out" "pin $C1 && grep -q '::warning::ignored file not in the build source: svc/node_modules/' $W/out && [ ! -e $OUT/svc/node_modules ]"

echo "workflows: the Pull latest step as written"
cat >"$W/extract.py" <<'EOF'
import re, sys
text = open(sys.argv[1], encoding="utf-8").read().replace("\r\n", "\n")
m = re.search(r"- name: Pull latest\n\s*run: \|\n(.*?)\n        env:", text, re.S)
assert m, "could not find the Pull latest step"
body = m.group(1)
indent = min(len(l) - len(l.lstrip()) for l in body.split("\n") if l.strip())
sys.stdout.buffer.write(("\n".join(l[indent:] for l in body.split("\n")) + "\n").encode("utf-8"))
# Nothing after this step may move the checkout or build from it.
rest = text[m.end():]
assert "git reset" not in rest and "git fetch" not in rest
assert not re.search(r'cd "\$DEPLOY_PATH/(family-hub|cabin-orchestration-platform/backend)"', rest)
assert not re.search(r"rev-parse --short HEAD", rest)
assert "$BUILD_SOURCE" in rest
EOF
for wf in deploy-cabin-backend deploy-family-hub; do
  "$PY" "$W/extract.py" "$HERE/../.github/workflows/$wf.yml" >"$W/step.sh" 2>"$W/out"
  check "$wf builds only from the pinned source" "[ -s $W/step.sh ]"
  step() { : >"$W/env"; DEPLOY_PATH="$W/deploy" GITHUB_SHA="$1" RUNNER_TEMP="$W/temp" GITHUB_ENV="$W/env" bash -e "$W/step.sh" >"$W/out" 2>&1; }
  fresh; C1=$(commit cabin-orchestration-platform/backend/a v1); C2=$(commit cabin-orchestration-platform/backend/a v2)
  check "$wf: pins the commit it was started for" "step $C1 && [ \$(head_of) = $C1 ] && [ \$(cat $W/temp/pinned-source/cabin-orchestration-platform/backend/a) = v1 ]"
  fresh; C1=$(commit svc/app.txt v1); echo edit >"$W/deploy/svc/app.txt"
  check "$wf: a modified checkout is still refused, and kept" "! step $C1 && [ \$(head_of) = $C0 ] && [ \$(cat $W/deploy/svc/app.txt) = edit ]"
  fresh; C1=$(commit svc/app.txt v1); echo new >"$W/deploy/untracked"
  check "$wf: an untracked file is still refused" "! step $C1 && [ -f $W/deploy/untracked ]"
  fresh; C1=$(commit svc/app.txt v1); git -C "$W/deploy" checkout -q -b other
  check "$wf: a wrong branch is still refused" "! step $C1 && [ \$(head_of) = $C0 ]"
done

echo
echo "passed $PASS, failed $FAIL"
[ "$FAIL" -eq 0 ]
