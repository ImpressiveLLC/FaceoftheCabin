#!/usr/bin/env bash
# Tests for verify-guide-delivery.sh and the deploy-guide-docs workflow.
# Real git against throwaway repositories, a stand-in docker; no network, no host. Run: bash scripts/test_guide_delivery.sh
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
VERIFY="$HERE/verify-guide-delivery.sh"
PIN="$HERE/pin-build-source.sh"
WORKFLOW="$HERE/../.github/workflows/deploy-guide-docs.yml"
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

# Stand-in docker: records every call. `inspect` answers for the container; `exec` runs the real reader
# with this machine's Node against $W/mount in place of /app/docs.
mkdir -p "$W/bin"
cat >"$W/bin/docker" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "${*//$'\n'/ }" >>"$FAKE/calls"
case "$1" in
  inspect)
    n=$(cat "$FAKE/inspects" 2>/dev/null || echo 0); echo $((n+1)) >"$FAKE/inspects"
    [ -e "$FAKE/down" ] && { echo "abc false 1"; exit 0; }
    if [ -e "$FAKE/restarts" ]; then echo "abc true $n"; else echo "abc true 1"; fi ;;
  exec)
    [ "$2" = -i ] && [ "$3" = cabin-backend ] && [ "$4" = node ] && [ "$5" = - ] && [ "$6" = /app/docs/ai-assistant ] || exit 9
    if [ -e "$FAKE/noread" ]; then exit 1; fi
    if [ -e "$FAKE/nonode" ]; then exit 127; fi
    if [ -e "$FAKE/silent" ]; then exit 0; fi
    if [ -e "$FAKE/truncated" ]; then node - "$FAKE/mount/ai-assistant" | grep -v '^done'; exit 0; fi
    fault=$(cat "$FAKE/fault" 2>/dev/null || true)
    FAULT=$fault node ${fault:+-r "$FAKE/fault.js"} - "$FAKE/mount/ai-assistant"; rc=$?
    [ -e "$FAKE/late" ] && exit 77
    exit $rc ;;
  *) exit 9 ;;
esac
EOF
chmod +x "$W/bin/docker"
# Makes one kind of read fail for one name, the same way on every platform.
cat >"$W/fault.js" <<'EOF'
const fs = require('fs');
const [call, name] = process.env.FAULT.split(':');
const real = fs[call];
fs[call] = (p, ...rest) => {
  if (String(p).replace(/\\/g, '/').endsWith('/' + name)) throw Object.assign(new Error('denied'), { code: 'EACCES' });
  return real(p, ...rest);
};
EOF
export FAKE="$W" PATH="$W/bin:$PATH"

G=docs/ai-assistant/user-guide
commit() { # commit <message> -- everything in the author tree, pushed; prints the SHA
  git -C "$W/author" add -A && git -C "$W/author" commit -qm "$1" && git -C "$W/author" push -q origin main
  git -C "$W/author" rev-parse HEAD
}
fresh() {
  rm -rf "$W/origin.git" "$W/author" "$W/deploy" "$W/mount" "$W/temp" "$W/calls" "$W/inspects" "$W/down" "$W/restarts" "$W/late" "$W/noread" "$W/nonode" "$W/silent" "$W/truncated" "$W/fault"
  git init -q --bare "$W/origin.git"
  git clone -q "$W/origin.git" "$W/author" 2>/dev/null
  mkdir -p "$W/author/$G/sub" "$W/author/scripts" "$W/temp"
  echo one >"$W/author/$G/devices.md"; echo two >"$W/author/$G/sub/more.md"
  echo three >"$W/author/docs/ai-assistant/contributing.md"; echo other >"$W/author/docs/unrelated.md"
  C0=$(commit c0)
  git clone -q "$W/origin.git" "$W/deploy"; git -C "$W/deploy" checkout -q -b deploy-main
  mount_checkout
}
mount_checkout() { rm -rf "$W/mount"; cp -r "$W/deploy/docs" "$W/mount"; }
verify() { bash "$VERIFY" "$W/deploy" "$1" >"$W/out" 2>&1; }
pin() {
  GITHUB_ENV="$W/env" GITHUB_STEP_SUMMARY="$W/summary" bash "$PIN" "$W/deploy" "$1" "$W/temp/pinned-source" \
    "$G" docs/ai-assistant/contributing.md >"$W/out" 2>&1
}

echo "verify: the approved file set"
fresh
check "matching mount passes and counts exactly the approved files" "verify $C0 && grep -q 'scan=ok approved=3 mismatched=0 missing=0 unexpected=0' $W/out"
check "the container was only inspected and read" "! grep -qvE '^(inspect |exec -i cabin-backend node - )' $W/calls"
echo changed >"$W/mount/unrelated.md"
check "a file Ask cannot read is not compared" "verify $C0"
fresh; echo stale >"$W/mount/ai-assistant/user-guide/devices.md"
check "a changed file fails and is named" "! verify $C0 && grep -q 'mismatched=1 ' $W/out && grep -q 'mismatch: ai-assistant/user-guide/devices.md' $W/out"
fresh; rm "$W/mount/ai-assistant/user-guide/sub/more.md"
check "a missing file fails" "! verify $C0 && grep -q 'missing=1 ' $W/out"
fresh; echo old >"$W/mount/ai-assistant/user-guide/removed.md"
check "a file removed from the revision but still mounted fails" "! verify $C0 && grep -q 'unexpected=1' $W/out"
fresh; rm "$W/mount/ai-assistant/contributing.md"
check "the single allowed file outside the guide is required" "! verify $C0 && grep -q 'missing=1 ' $W/out"
fresh; touch "$W/down"
check "a stopped container fails" "! verify $C0"
fresh; touch "$W/restarts"
check "a container replaced during the read fails" "! verify $C0 && grep -q 'changed while' $W/out"
fresh; touch "$W/late"
check "correct digests from a reader that then fails: fails" "! verify $C0 && grep -q 'scan=failed approved=3 mismatched=0 missing=0 unexpected=0' $W/out"
fresh; touch "$W/noread"
check "a failed read with no output fails and names every file" "! verify $C0 && grep -q 'scan=failed approved=3 mismatched=0 missing=3 ' $W/out && grep -q 'missing: ai-assistant/contributing.md' $W/out"
for f in readFileSync:devices.md readdirSync:sub lstatSync:contributing.md; do
  fresh; echo "$f" >"$W/fault"
  check "a denied ${f%:*} fails the scan" "! verify $C0 && grep -q 'scan=failed' $W/out"
done
fresh; touch "$W/silent"
check "a read that succeeds and prints nothing is a failed scan, not an empty guide" "! verify $C0 && grep -q 'reader reported no result' $W/out && grep -q 'scan=failed approved=3 ' $W/out"
fresh; touch "$W/truncated"
check "a read without its final line fails even when every digest matches" "! verify $C0 && grep -q 'scan=failed approved=3 mismatched=0 missing=0 unexpected=0' $W/out"
fresh; touch "$W/nonode"
check "no Node in the container fails and says so" "! verify $C0 && grep -q 'no node in cabin-backend' $W/out"
fresh; mv "$W/mount/ai-assistant/user-guide" "$W/temp/moved"
check "a root the commit has and the container lacks is named" "! verify $C0 && grep -q 'root absent in cabin-backend: user-guide' $W/out"
fresh; if ln -s sub "$W/mount/ai-assistant/user-guide/linked" 2>/dev/null && [ -L "$W/mount/ai-assistant/user-guide/linked" ]; then
  check "a linked directory is reported and not followed" "! verify $C0 && grep -q 'unexpected: ai-assistant/user-guide/linked$' $W/out && grep -q 'unexpected=1' $W/out"
fi
fresh; rm -r "$W/mount/ai-assistant/user-guide"
check "a root that is not mounted is missing files, not a failed scan" "! verify $C0 && grep -q 'scan=ok approved=3 mismatched=0 missing=2 ' $W/out"
fresh; git -C "$W/author" rm -q docs/ai-assistant/contributing.md; C3=$(commit drop); git -C "$W/deploy" pull -q origin main; mount_checkout
check "a root removed by the revision passes" "verify $C3 && grep -q 'scan=ok approved=2 ' $W/out"
check "a revision the checkout does not hold fails" "! verify 0000000000000000000000000000000000000001"

echo "delivery: pin then verify"
fresh; echo new >"$W/author/$G/devices.md"; rm "$W/author/$G/sub/more.md"; C1=$(commit c1)
check "before the pin the mount is behind" "! verify $C1"
check "pin moves the checkout; the mount then matches, removal included" "pin $C1 && mount_checkout && verify $C1 && grep -q 'approved=2 ' $W/out"
git -C "$W/author" revert --no-edit HEAD >/dev/null && git -C "$W/author" push -q origin main
C2=$(git -C "$W/author" rev-parse HEAD)
check "rollback is a forward revert, delivered the same way" "pin $C2 && mount_checkout && verify $C2 && grep -q 'approved=3 ' $W/out"
check "a late run for an older guide stops as superseded" "! pin $C1 && grep -q superseded $W/out"

echo "container test: removes only the container it created"
mkdir -p "$W/stub"
cat >"$W/stub/docker" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "${*//$'\n'/ }" >>"$STUB_CALLS"
case "$1" in
  build) cat >/dev/null; exit "${STUB_BUILD:-0}" ;;
  run) [ "${STUB_RUN:-ok}" = ok ] && { echo owned123; exit 0; }; exit 125 ;;
  rm) exit 0 ;;
  *) exit 1 ;;
esac
EOF
chmod +x "$W/stub/docker"
stubbed() { : >"$W/stubcalls"; env "$@" STUB_CALLS="$W/stubcalls" PATH="$W/stub:$PATH" bash "$HERE/test_guide_delivery_container.sh" >"$W/out" 2>&1; }
check "a failed create removes nothing, even after a failed inspect" "! stubbed STUB_RUN=fail && grep -q '^run ' $W/stubcalls && ! grep -q '^rm ' $W/stubcalls"
check "a failed build removes nothing" "! stubbed STUB_BUILD=1 && ! grep -qE '^(run|rm) ' $W/stubcalls"
check "a created container is removed once, by its own id" "! stubbed STUB_RUN=ok; [ \"\$(grep '^rm ' $W/stubcalls)\" = 'rm -f owned123' ]"

echo "workflow"
"$PY" - "$WORKFLOW" >"$W/wf" 2>&1 <<'EOF'
import sys, yaml
w = yaml.safe_load(open(sys.argv[1], encoding="utf-8"))
on = w.get("on", w.get(True))
job, = w["jobs"].values()
run = "\n".join(s.get("run", "") for s in job["steps"])
code = "\n".join(l for l in run.splitlines() if not l.strip().startswith("#"))
def ok(name, value): print(("ok " if value else "BAD ") + name)
ok("paths", set(on["push"]["paths"]) == {"docs/ai-assistant/user-guide/**", "docs/ai-assistant/contributing.md",
   "scripts/verify-guide-delivery.sh", "scripts/read-guide.js", ".github/workflows/deploy-guide-docs.yml"} and on["push"]["branches"] == ["main"])
ok("runner", job["runs-on"] == ["self-hosted", "cabin-m920q"])
ok("serialized", w["concurrency"] == {"group": "cabin-guide-docs", "cancel-in-progress": False})
ok("nobuild", not any(t in code for t in ("docker", "compose", "restart", "git reset", "git pull")))
ok("pinned", "pin-build-source.sh" in code and "PIN_VALIDATE" in str(job["steps"]) and "verify-guide-delivery.sh" in code)
ok("cleanliness", "git status --porcelain" in code and "deploy-main" in code)
EOF
for t in paths runner serialized nobuild pinned cleanliness; do check "workflow: $t" "grep -qx 'ok $t' $W/wf"; done

echo "passed=$PASS failed=$FAIL"
[ "$FAIL" -eq 0 ]
