#!/bin/bash
# Tests the "deploys read the env files this rotation writes" preflight of
# ansible/playbooks/rotate-secrets.yml (2026-12-04 outage).
#
#   bash ansible/tests/test_rotate_env_link.sh
#
# The shell block under test is EXTRACTED FROM THE PLAYBOOK. It runs against
# throwaway files; no real env file, vault or container is touched.

set -u
HERE=$(cd "$(dirname "$0")" && pwd)
PLAYBOOK="$HERE/../playbooks/rotate-secrets.yml"
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT

PASS=0; FAIL=0
ok()  { PASS=$((PASS + 1)); echo "  PASS  $1"; }
bad() { FAIL=$((FAIL + 1)); echo "  FAIL  $1"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (expected '$2', got '$3')"; fi; }

PYBIN=$(command -v python3 || command -v python) || { echo "FAIL: needs python"; exit 1; }
cat > "$T/extract.py" <<'EXTRACT'
import re, sys
text = open(sys.argv[1], encoding="utf-8").read().replace("\r\n", "\n")
name = "Preflight — deploys read the env files this rotation writes"
m = re.search(r"- name: " + name + r"\n.*?cmd: \|\n(.*?)\n\s+executable:", text, re.S)
assert m, "could not find the env link preflight in the playbook"
body = m.group(1)
indent = min(len(l) - len(l.lstrip()) for l in body.split("\n") if l.strip())
out = "\n".join(l[indent:] for l in body.split("\n"))
out = out.replace("{{ infra_dir | quote }}", '"$WRITTEN"').replace("{{ deploy_infra_dir | quote }}", '"$DEPLOYED"')
assert "{{" not in out, "an unsubstituted variable is left in the step"
sys.stdout.buffer.write((out + "\n").encode("utf-8"))
EXTRACT
"$PYBIN" "$T/extract.py" "$PLAYBOOK" > "$T/step.sh" || { echo "FAIL: could not extract the step"; exit 1; }

# Linux CI makes real symlinks. Git Bash may copy instead, so fall back to a hard link.
link() { ln -s "$1" "$2" 2>/dev/null && [ -L "$2" ] && return 0; rm -f "$2"; ln "$1" "$2"; }

fresh() {
    rm -rf "$T/w" "$T/d"
    mkdir -p "$T/w/production-stack" "$T/d/production-stack"
    echo "K=1" > "$T/w/.env"; echo "K=2" > "$T/w/production-stack/.env"
    link "$T/w/.env" "$T/d/.env"; link "$T/w/production-stack/.env" "$T/d/production-stack/.env"
}
run() { WRITTEN="$T/w" DEPLOYED="${1:-$T/d}" bash "$T/step.sh" > "$T/out.txt" 2>&1; echo $?; }

echo "== linked env files pass"
fresh
check "the preflight succeeds" "0" "$(run)"

echo "== one checkout for both passes"
fresh
check "the preflight succeeds" "0" "$(run "$T/w")"

echo "== a deploy copy in place of the link is refused, even with identical contents"
fresh
rm "$T/d/.env"; cp "$T/w/.env" "$T/d/.env"
check "the preflight fails" "1" "$(run)"
if grep -qF "$T/d/.env is not the same file" "$T/out.txt"; then ok "it names the file"; else bad "it names the file"; fi
if grep -qF "K=1" "$T/out.txt"; then bad "it prints no file contents"; else ok "it prints no file contents"; fi

echo "== the production-stack file is checked too"
fresh
rm "$T/d/production-stack/.env"; cp "$T/w/production-stack/.env" "$T/d/production-stack/.env"
check "the preflight fails" "1" "$(run)"

echo "== a missing deploy file is refused"
fresh
rm "$T/d/.env"
check "the preflight fails" "1" "$(run)"

echo "== the preflight runs before the live password changes"
order=$("$PYBIN" -c 'import sys; t=open(sys.argv[1],encoding="utf-8").read(); print("yes" if t.index("deploys read the env files") < t.index("ALTER USER cabin") else "no")' "$PLAYBOOK")
check "it precedes the ALTER" "yes" "$order"

echo "== dependents are recreated from the deployed checkout"
check "both recreate steps use it" "2" "$(grep -c 'chdir: "{{ deploy_infra_dir }}"' "$PLAYBOOK")"

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
