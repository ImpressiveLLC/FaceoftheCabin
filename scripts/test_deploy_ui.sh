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
  tag) echo "$2" > "$STUB/tagged-${3//[:\/]/_}" ;;
  inspect)
    name=${!#}
    [ -f "$STUB/no-$name" ] && exit 1
    case "$*" in
      *State.Status*) echo running ;;
      *ImageManifestDescriptor*) echo "sha256:manifest-$name linux/amd64" ;;
      *Config.Image*) echo "infra-$name" ;;
      *) echo "sha256:old-$name" ;;
    esac ;;
  image)
    ref=${!#}
    [ -f "$STUB/daemon-broken" ] && { echo "Cannot connect to the Docker daemon" >&2; exit 1; }
    case "$ref" in
      *:previous)
        # Read-back of what `docker tag` saved: the identity of the image the tag now points at.
        name=${ref%:previous}
        [ -f "$STUB/tag-mismatch-$name" ] && { echo "sha256:some-other-image"; exit 0; }
        src=$(cat "$STUB/tagged-${name}_previous" 2>/dev/null)
        [ -z "$src" ] && { echo "Error response from daemon: No such image: $ref" >&2; exit 1; }
        case $src in
          sha256:old-*) echo "$src" ;;
          infra-*) n=${src#infra-}; if [ -f "$STUB/moved-$n" ]; then echo "sha256:another-build"; else echo "sha256:manifest-$n"; fi ;;
        esac ;;
      sha256:old-*)
        name=${ref#sha256:old-}
        # containerd image store: the container's image id cannot be inspected.
        [ -f "$STUB/containerd" ] || [ -f "$STUB/gone-$name" ] && { echo "Error response from daemon: No such image: $ref" >&2; exit 1; }
        echo "$ref" ;;
      infra-*)
        name=${ref#infra-}
        [ -f "$STUB/gone-$name" ] && { echo "Error response from daemon: No such image: $ref" >&2; exit 1; }
        if [ -f "$STUB/moved-$name" ]; then echo "sha256:another-build"; else echo "sha256:manifest-$name"; fi ;;
    esac ;;
  compose)
    case "$*" in
      *" build "*) prev=; for a in "$@"; do [ "$prev" = -f ] && case $a in docker-compose*) ;; *) cp "$a" "$STUB/override" ;; esac; prev=$a; done
        [ -f "$STUB/build-fails" ] && exit 1; exit 0 ;;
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

# containerd image store (the M920q): .Image is not inspectable.
setup; touch "$T/state/containerd"; run
check "containerd store: deploy succeeds" '[ $RC -eq 0 ]'
check "containerd store: the running image is saved by its verified name" 'log | grep -q "tag infra-cabin-ui cabin-ui:previous" && log | grep -q "tag infra-family-hub family-hub:previous"'
check "containerd store: the uninspectable id is never tagged" '! log | grep -q "tag sha256:old"'
setup; touch "$T/state/containerd" "$T/state/new-unhealthy"; run
check "containerd store: an unhealthy deploy rolls both back" '[ $RC -ne 0 ] && log | grep -q "UI_IMAGE_TAG=previous compose .* up .* family-hub cabin-ui"'

setup; touch "$T/state/gone-family-hub" "$T/state/gone-cabin-ui"; run
check "missing running images do not abort: build proceeds and deploy succeeds" '[ $RC -eq 0 ] && log | grep -q " build "'
check "missing images are reported and not tagged" 'grep -q "no rollback image for cabin-ui" "$T/out" && ! log | grep -q ":previous"'
setup; touch "$T/state/gone-family-hub" "$T/state/gone-cabin-ui" "$T/state/new-unhealthy"; run
check "missing images and a bad deploy: says no rollback and fails" '[ $RC -ne 0 ] && grep -q "No previous images" "$T/out" && ! log | grep -q "UI_IMAGE_TAG=previous"'

setup; touch "$T/state/gone-cabin-ui" "$T/state/new-unhealthy"; run
check "mixed: only the saved service is rolled back" 'log | grep -qE "UI_IMAGE_TAG=previous compose .* up -d --no-deps --no-build family-hub$"'
check "mixed: the other service is named as having no rollback image" '[ $RC -ne 0 ] && grep -q "cabin-ui has no rollback image" "$T/out"'

setup; touch "$T/state/containerd" "$T/state/moved-cabin-ui"; run
check "a name that now points at another build is not saved" '! log | grep -q "cabin-ui:previous" && log | grep -q "family-hub:previous"'

setup; touch "$T/state/daemon-broken"; run
check "a Docker failure stops before anything is built" '[ $RC -ne 0 ] && ! log | grep -qE " (build|up) "'

# The markers must still be in the pages the images are built from.
check "family-hub.html contains its health marker" 'grep -q "id=\"chores-card\"" "$HERE/../family-hub/family-hub.html"'
check "ui/index.html contains its health marker" 'grep -q "id=\"root\"" "$HERE/../cabin-orchestration-platform/ui/index.html"'


# BUILD_SOURCE: only the build reads the pinned copy; up and rollback use the compose files as they are.
setup; mkdir -p "$T/src/family-hub" "$T/src/cabin-orchestration-platform/ui"; BUILD_SOURCE="$T/src" run
check "a pinned source deploys" '[ $RC -eq 0 ]'
check "the build gets the context override" 'log | grep -qE "compose -f docker-compose.yml -f docker-compose.m920q.yml -f [^ ]+ build family-hub cabin-ui"'
check "up does not get the override" 'log | grep -qE "compose -f docker-compose.yml -f docker-compose.m920q.yml up -d"'
printf 'services:\n  family-hub:\n    build:\n      context: "%s"\n  cabin-ui:\n    build:\n      context: "%s"\n' "$T/src/family-hub" "$T/src/cabin-orchestration-platform/ui" > "$T/want"
check "the override holds exactly the two contexts" 'diff "$T/want" "$T/state/override"'
setup; BUILD_SOURCE="$T/nowhere" run
check "a missing pinned source stops before any build" '[ $RC -ne 0 ] && ! log | grep -q " build "'
setup; echo 'exit 1' >"$T/pin-check.sh"; PIN_CHECK="$T/pin-check.sh" run
check "a failed pin check stops after the build, before anything is replaced" '[ $RC -ne 0 ] && log | grep -q " build " && ! log | grep -q " up "'

# REQUIRE_PREVIOUS: opt-in guard. A named service must have its running image identified and read back under
# :previous before anything is built; the default (unset) keeps warn-and-proceed.
runreq() { REQUIRE_PREVIOUS="$1" run; }
setup; runreq cabin-ui
check "required, classic store: deploys" '[ $RC -eq 0 ]'
check "required, classic store: :previous is read back by image id" 'log | grep -q "image inspect --format {{.Id}} cabin-ui:previous"'
check "required: the verified identity is written to the log" 'grep -q "rollback capture verified: cabin-ui:previous = sha256:old-cabin-ui" "$T/out"'
check "required: a service not named is not read back" '! log | grep -q "image inspect .*family-hub:previous"'
setup; touch "$T/state/containerd"; runreq cabin-ui
check "required, containerd fallback: deploys" '[ $RC -eq 0 ]'
check "required, containerd fallback: read back on the container's platform" 'log | grep -q "image inspect --platform linux/amd64 --format {{.Id}} cabin-ui:previous"'
check "required, containerd fallback: the manifest identity is logged" 'grep -q "rollback capture verified: cabin-ui:previous = sha256:manifest-cabin-ui (linux/amd64)" "$T/out"'
setup; runreq cabin-ui,family-hub
check "required, both services: both read back" '[ $RC -eq 0 ] && log | grep -q "image inspect .*cabin-ui:previous" && log | grep -q "image inspect .*family-hub:previous"'

setup; touch "$T/state/gone-cabin-ui"; runreq cabin-ui
check "required, running image cannot be named: stops before build and up" '[ $RC -ne 0 ] && ! log | grep -qE " (build|up) "'
check "required, running image cannot be named: says why" 'grep -q "refusing to deploy: cabin-ui has no identifiable running image" "$T/out"'
setup; touch "$T/state/containerd" "$T/state/moved-cabin-ui"; runreq cabin-ui
check "required, the name now points at another build: stops before build" '[ $RC -ne 0 ] && ! log | grep -qE " (build|up) "'
setup; touch "$T/state/gone-family-hub"; runreq cabin-ui
check "required cabin-ui only: a missing family-hub image still proceeds" '[ $RC -eq 0 ] && log | grep -q " build "'
setup; touch "$T/state/tag-mismatch-cabin-ui"; runreq cabin-ui
check "required, :previous differs after tagging: stops before build and up" '[ $RC -ne 0 ] && ! log | grep -qE " (build|up) "'
check "required, :previous differs: says so" 'grep -q "refusing to deploy: cabin-ui:previous does not match the running image" "$T/out"'
setup; touch "$T/state/containerd" "$T/state/tag-mismatch-cabin-ui"; runreq cabin-ui
check "required, containerd fallback, read-back differs: stops before build" '[ $RC -ne 0 ] && ! log | grep -qE " (build|up) "'
setup; touch "$T/state/daemon-broken"; runreq cabin-ui
check "required, Docker failure: still stops before build with the Docker error" '[ $RC -ne 0 ] && ! log | grep -qE " (build|up) " && grep -q "docker image inspect failed" "$T/out"'

setup; touch "$T/state/gone-cabin-ui" "$T/state/tag-mismatch-cabin-ui"; run
check "default (unset): a missing running image still warns and proceeds" '[ $RC -eq 0 ] && grep -q "no rollback image for cabin-ui" "$T/out"'
setup; touch "$T/state/tag-mismatch-cabin-ui"; run
check "default (unset): no read-back, deploy unchanged" '[ $RC -eq 0 ] && ! log | grep -q "image inspect .*cabin-ui:previous"'
setup; REQUIRE_PREVIOUS= run
check "empty setting behaves as unset" '[ $RC -eq 0 ] && ! log | grep -q "image inspect .*cabin-ui:previous"'

for bad in backend all cabin-ui,backend ",cabin-ui" "cabin-ui, family-hub" "Cabin-UI" "family-hub cabin-ui" "cabin-ui," "cabin-ui,,family-hub" " cabin-ui" "cabin-ui " $'cabin-ui\nfamily-hub' $'cabin-ui\n' "family-hub;cabin-ui" "cabin-ui,cabin-uix"; do
  setup; REQUIRE_PREVIOUS="$bad" run
  check "invalid setting '$bad' is rejected before any Docker call" '[ $RC -eq 2 ] && [ ! -f "$T/state/log" ] && grep -q "REQUIRE_PREVIOUS" "$T/out"'
done
for good in family-hub,cabin-ui cabin-ui,family-hub family-hub cabin-ui; do
  setup; REQUIRE_PREVIOUS="$good" run
  check "valid setting '$good' is accepted and every listed service is read back" '[ $RC -eq 0 ] && for n in ${good//,/ }; do log | grep -q "image inspect .*$n:previous" || exit 1; done'
done

setup; echo 'exit 1' >"$T/pin-check.sh"; REQUIRE_PREVIOUS=cabin-ui PIN_CHECK="$T/pin-check.sh" run
check "required: a failed pin check still stops after the build, before anything is replaced" '[ $RC -ne 0 ] && log | grep -q " build " && ! log | grep -q " up "'
setup; touch "$T/state/new-unhealthy"; runreq cabin-ui
check "required: an unhealthy deploy still rolls back to the verified image" '[ $RC -ne 0 ] && grep -q "rolled back" "$T/out"'

# The hosted workflow turns the guard on for cabin-ui only (parsed, not grepped).
check "the UI deploy step sets REQUIRE_PREVIOUS=cabin-ui" 'python3 - "$HERE/../.github/workflows/deploy-family-hub.yml" <<PY
import sys, yaml
steps = [st for job in yaml.safe_load(open(sys.argv[1], encoding="utf-8"))["jobs"].values() for st in job.get("steps", [])
         if "BUILD_SOURCE/scripts/deploy-ui.sh" in str(st.get("run", ""))]
sys.exit(0 if len(steps) == 1 and steps[0].get("env", {}).get("REQUIRE_PREVIOUS") == "cabin-ui" else 1)
PY'

[ $FAILS -eq 0 ] && echo "all passed" || { echo "$FAILS failed"; cat "$T/out"; exit 1; }
