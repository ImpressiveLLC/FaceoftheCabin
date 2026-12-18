#!/usr/bin/env bash
# Run verify-guide-delivery.sh against a real container of the backend's runtime base image, with real docker.
# Synthetic files only. For a CI runner: it takes the name cabin-backend, so it refuses to run if one exists.
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
! docker inspect cabin-backend >/dev/null 2>&1 || { echo "FAIL: a cabin-backend container already exists"; exit 1; }
W=$(mktemp -d)
# Only a container this run created is removed, by its id. The name may belong to something else.
CID=
trap '[ -z "$CID" ] || docker rm -f "$CID" >/dev/null 2>&1; rm -rf -- "${W:?}"' EXIT
PASS=0; FAIL=0
check() { if eval "$2"; then PASS=$((PASS+1)); echo "  ok   $1"; else FAIL=$((FAIL+1)); echo "  FAIL $1"; cat "$W/out"; fi; }

export GIT_CONFIG_GLOBAL="$W/gitconfig" GIT_CONFIG_NOSYSTEM=1
git config --global user.email test@example.invalid
git config --global user.name test
git config --global init.defaultBranch main
G=$W/repo/docs/ai-assistant
mkdir -p "$G/user-guide/sub"
echo one >"$G/user-guide/devices.md"; echo two >"$G/user-guide/sub/more.md"; echo three >"$G/contributing.md"
git -C "$W/repo" init -q && git -C "$W/repo" add -A && git -C "$W/repo" commit -qm c0
SHA=$(git -C "$W/repo" rev-parse HEAD)
cp -r "$W/repo/docs" "$W/mount"; chmod -R a+rX "$W/mount"

# Same base and Node package as cabin-orchestration-platform/backend/Dockerfile's runtime stage.
BASE=$(grep '^FROM' "$HERE/../cabin-orchestration-platform/backend/Dockerfile" | tail -1 | awk '{print $2}')
printf 'FROM %s\nRUN apk add --no-cache nodejs\n' "$BASE" | docker build -q -t guide-reader-test - >/dev/null || exit 1
created=$(docker run -d --name cabin-backend -v "$W/mount:/app/docs:ro" guide-reader-test sleep 600) || exit 1
CID=$created
verify() { bash "$HERE/verify-guide-delivery.sh" "$W/repo" "$SHA" >"$W/out" 2>&1; }

check "a matching mount passes in the runtime image" "verify && grep -q 'scan=ok approved=3 mismatched=0 missing=0 unexpected=0' $W/out"
echo extra >"$W/mount/ai-assistant/user-guide/extra.md"; chmod a+r "$W/mount/ai-assistant/user-guide/extra.md"
check "an extra file fails" "! verify && grep -q 'unexpected=1' $W/out"
rm "$W/mount/ai-assistant/user-guide/extra.md"; ln -s sub "$W/mount/ai-assistant/user-guide/linked"
check "a link fails" "! verify && grep -q 'unexpected=1' $W/out"
rm "$W/mount/ai-assistant/user-guide/linked"; echo stale >"$W/mount/ai-assistant/user-guide/devices.md"
check "a changed file fails" "! verify && grep -q 'mismatched=1 ' $W/out"

if [ "$FAIL" -ne 0 ]; then
  echo "--- diagnosis (synthetic files)"
  docker exec cabin-backend sh -c 'cd /app/docs/ai-assistant && ls -R . && find user-guide contributing.md \( -type f -name "*.md" -exec sha256sum {} + \) -o \( -type l -exec echo link {} \; \); echo "rc=$?"; find --help 2>&1 | head -30'
fi
echo "passed=$PASS failed=$FAIL"
[ "$FAIL" -eq 0 ]
