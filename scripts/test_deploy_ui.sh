#!/usr/bin/env bash
# Offline test of scripts/deploy-ui.sh with stub docker and curl on PATH. Run: bash scripts/test_deploy_ui.sh
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
FAILS=0
check() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; FAILS=$((FAILS + 1)); fi; }

setup() {
  T=$(mktemp -d); mkdir -p "$T/bin" "$T/infra" "$T/state"
  cat > "$T/bin/docker" <<'S'
#!/usr/bin/env bash
echo "UI_IMAGE_TAG=${UI_IMAGE_TAG:-} $*" >> "$STUB/log"
case "$1" in
  inspect)
    name=${!#}
    [ -f "$STUB/no-$name" ] && exit 1
    case "$*" in *State.Status*) echo running ;; *) echo "sha256:old-$name" ;; esac ;;
  compose)
    case "$*" in
      *" build "*) [ -f "$STUB/build-fails" ] && exit 1; exit 0 ;;
      *" up "*)
        [ "${UI_IMAGE_TAG:-}" != previous ] && [ -f "$STUB/up-fails" ] && exit 1
        echo "${UI_IMAGE_TAG:-}" > "$STUB/running-tag"; exit 0 ;;
    esac ;;
esac
exit 0
S
  cat > "$T/bin/curl" <<'S'
#!/usr/bin/env bash
url=${!#}
tag=$(cat "$STUB/running-tag" 2>/dev/null)
if [ "$tag" != previous ] && [ -f "$STUB/new-unhealthy" ]; then exit 22; fi
welcome="<html><title>Welcome to nginx!</title></html>"
if [ "$tag" != previous ] && [ -f "$STUB/default-page-${url: -5:4}" ]; then echo "$welcome"; exit 0; fi
case "$url" in *4081*) echo '<html><div id="chores-card"></div></html>' ;; *) echo '<div id="root"></div>' ;; esac
S
  chmod +x "$T/bin/docker" "$T/bin/curl"
}
run() { STUB="$T/state" PATH="$T/bin:$PATH" HEALTH_TRIES=2 HEALTH_SLEEP=0 bash "$HERE/deploy-ui.sh" "$T/infra" abc1234 > "$T/out" 2>&1; RC=$?; }
log() { cat "$T/state/log"; }

setup; run
check "healthy deploy exits 0" '[ $RC -eq 0 ]'
check "running images are kept as :previous" 'log | grep -q "tag sha256:old-cabin-ui cabin-ui:previous"'
check "new images are promoted to :latest" 'log | grep -q "tag cabin-ui:abc1234 cabin-ui:latest" && log | grep -q "tag family-hub:abc1234 family-hub:latest"'
check "backend is never touched" '! log | grep -q cabin-backend'

setup; touch "$T/state/new-unhealthy"; run
check "unhealthy deploy fails" '[ $RC -ne 0 ]'
check "unhealthy deploy rolls back to :previous" 'log | grep -q "UI_IMAGE_TAG=previous compose .* up -d --no-deps --no-build family-hub cabin-ui"'
check "rollback is reported" 'grep -q "rolled back" "$T/out"'
check "unhealthy images are not promoted" '! log | grep -q "cabin-ui:latest"'

setup; touch "$T/state/up-fails"; run
check "a failed up rolls back and fails" '[ $RC -ne 0 ] && grep -q "rolled back" "$T/out"'

setup; touch "$T/state/build-fails"; run
check "a failed build replaces nothing" '[ $RC -ne 0 ] && ! log | grep -q " up -d"'

setup; touch "$T/state/no-family-hub" "$T/state/no-cabin-ui" "$T/state/new-unhealthy"; run
check "first-ever deploy failure says there is nothing to roll back to" '[ $RC -ne 0 ] && grep -q "No previous images" "$T/out"'

for port in 4081 4080; do
  setup; touch "$T/state/default-page-$port"; run
  check "an nginx default page on $port fails, rolls back and is not promoted"     '[ $RC -ne 0 ] && grep -q "rolled back" "$T/out" && ! log | grep -q ":latest"'
done

# The markers must still be in the pages the images are built from.
check "family-hub.html contains its health marker" 'grep -q "id=\"chores-card\"" "$HERE/../family-hub/family-hub.html"'
check "ui/index.html contains its health marker" 'grep -q "id=\"root\"" "$HERE/../cabin-orchestration-platform/ui/index.html"'

[ $FAILS -eq 0 ] && echo "all passed" || { echo "$FAILS failed"; cat "$T/out"; exit 1; }
