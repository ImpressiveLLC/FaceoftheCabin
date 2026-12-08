#!/usr/bin/env bash
# Build, restart and health-check the two static UI services (family-hub, cabin-ui); roll both back to the images
# that were running if the new ones fail (W-14). Used by .github/workflows/deploy-family-hub.yml.
#
# Usage: deploy-ui.sh <compose directory> <image tag, normally the git short SHA>
# BUILD_SOURCE, if set, is a copy of the repository to build from (scripts/pin-build-source.sh). Compose still runs
# in the compose directory; only the two build contexts change.
# PIN_CHECK, if set, is a script run after the build and before `up`; if it fails, nothing is replaced.
# A failed build stops before anything is replaced. A failed `up` or health check redeploys the previous images
# through docker compose, and the script still exits non-zero.
set -euo pipefail

INFRA_DIR=${1:?compose directory}
TAG=${2:?image tag}
SERVICES=(family-hub cabin-ui)
TRIES=${HEALTH_TRIES:-30}
PAUSE=${HEALTH_SLEEP:-2}

compose() { docker compose -f docker-compose.yml -f docker-compose.m920q.yml "$@"; }

health_url() {
  case $1 in
    family-hub) echo "${FAMILY_HUB_HEALTH_URL:-http://localhost:4081/}" ;;
    cabin-ui)   echo "${CABIN_UI_HEALTH_URL:-http://localhost:4080/}" ;;
  esac
}

# An element only this application serves, so an nginx welcome page (which has its own <title>) or an empty reply
# does not count as healthy. If family-hub.html ever drops the element, change it here in the same PR
# (scripts/test_deploy_ui.sh checks that both source pages still contain their marker).
expected_text() {
  case $1 in
    family-hub) echo 'id="chores-card"' ;;
    cabin-ui)   echo 'id="root"' ;;
  esac
}

healthy_one() {
  local body
  [ "$(docker inspect --format '{{.State.Status}}' "$1" 2>/dev/null)" = "running" ] || return 1
  body=$(curl -sf --max-time 5 "$(health_url "$1")") || return 1
  grep -qiF -- "$(expected_text "$1")" <<<"$body"
}

wait_healthy() {
  local i s ok
  for ((i = 1; i <= TRIES; i++)); do
    ok=true
    for s in "$@"; do healthy_one "$s" || ok=false; done
    [ "$ok" = true ] && return 0
    sleep "$PAUSE"
  done
  return 1
}

cd "$INFRA_DIR"

# `docker image inspect` with absent and broken told apart: 0 found (prints the format), 1 no such image,
# anything else is a Docker failure and stops the deploy before anything is built.
image_inspect() {
  local out
  if out=$(docker image inspect "$@" 2>&1); then printf '%s
' "$out"; return 0; fi
  case $out in *"No such image"*|*"no such image"*|*"not found"*) return 1 ;; esac
  echo "::error::docker image inspect failed: $out" >&2
  exit 2
}

# Prints a reference that names the image this container is running, or returns 1.
# Classic image store: the container's .Image is an image id. containerd image store (the M920q): .Image cannot be
# inspected at all ("No such image", found on the first real run), so accept the name the container was created
# from, but only when that name still resolves to the very platform manifest the container runs. A tag that has
# moved since, or an older :previous, never stands in for the running image.
running_image_ref() {
  local name=$1 id ref manifest platform found rc
  id=$(docker inspect --format '{{.Image}}' "$name" 2>/dev/null) || return 1
  rc=0; image_inspect --format '{{.Id}}' "$id" >/dev/null || rc=$?
  [ $rc -eq 0 ] && { echo "$id"; return 0; }
  [ $rc -eq 1 ] || exit "$rc"
  ref=$(docker inspect --format '{{.Config.Image}}' "$name" 2>/dev/null) || return 1
  read -r manifest platform < <(docker inspect --format     '{{.ImageManifestDescriptor.digest}} {{.ImageManifestDescriptor.platform.os}}/{{.ImageManifestDescriptor.platform.architecture}}'     "$name" 2>/dev/null) || return 1
  [ -n "$ref" ] && [[ $manifest == sha256:* ]] || return 1
  rc=0; found=$(image_inspect --platform "$platform" --format '{{.Id}}' "$ref") || rc=$?
  [ $rc -le 1 ] || exit "$rc"
  [ $rc -eq 0 ] && [ "$found" = "$manifest" ] && { echo "$ref"; return 0; }
  return 1
}

# Keep the images that are running now under a fixed tag, before anything is built. A service whose running image
# cannot be named is deployed anyway, without a rollback image, and is left out of any rollback.
HAVE_PREVIOUS=()
for s in "${SERVICES[@]}"; do
  rc=0; ref=$(running_image_ref "$s") || rc=$?
  [ $rc -le 1 ] || exit "$rc"
  if [ $rc -eq 0 ]; then
    docker tag "$ref" "$s:previous"
    HAVE_PREVIOUS+=("$s")
    echo "previous $s image: $ref"
  else
    echo "::warning::no rollback image for $s: its running image cannot be named. If $s:previous exists it is older; do not use it."
  fi
done

BUILD_OVERRIDE=()
if [ -n "${BUILD_SOURCE:-}" ]; then
  for d in family-hub cabin-orchestration-platform/ui; do
    [ -d "$BUILD_SOURCE/$d" ] || { echo "::error::build source is missing $BUILD_SOURCE/$d"; exit 1; }
  done
  override=$(mktemp)
  trap 'rm -f -- "$override"' EXIT
  printf 'services:\n  family-hub:\n    build:\n      context: "%s"\n  cabin-ui:\n    build:\n      context: "%s"\n' \
    "$BUILD_SOURCE/family-hub" "$BUILD_SOURCE/cabin-orchestration-platform/ui" > "$override"
  BUILD_OVERRIDE=(-f "$override")
fi

UI_IMAGE_TAG="$TAG" compose ${BUILD_OVERRIDE[@]+"${BUILD_OVERRIDE[@]}"} build "${SERVICES[@]}"
[ -z "${PIN_CHECK:-}" ] || bash "$PIN_CHECK"

if UI_IMAGE_TAG="$TAG" compose up -d --no-deps --no-build "${SERVICES[@]}" && wait_healthy "${SERVICES[@]}"; then
  for s in "${SERVICES[@]}"; do docker tag "$s:$TAG" "$s:latest"; done
  echo "DEPLOY SUCCEEDED: ${SERVICES[*]} at $TAG"
  exit 0
fi

echo "::error::UI deploy of $TAG failed its health check."
for s in "${SERVICES[@]}"; do echo "--- $s"; docker logs "$s" --tail 40 2>&1 || true; done

if [ ${#HAVE_PREVIOUS[@]} -eq 0 ]; then
  echo "::error::No previous images to roll back to; the UI needs manual attention."
  exit 1
fi
for s in "${SERVICES[@]}"; do
  case " ${HAVE_PREVIOUS[*]} " in *" $s "*) ;; *) echo "::error::$s has no rollback image and stays on $TAG." ;; esac
done
if UI_IMAGE_TAG=previous compose up -d --no-deps --no-build "${HAVE_PREVIOUS[@]}" && wait_healthy "${HAVE_PREVIOUS[@]}"; then
  echo "DEPLOY FAILED, rolled back: ${HAVE_PREVIOUS[*]}"
else
  echo "::error::DEPLOY FAILED and the rollback is not healthy; the UI needs manual attention."
fi
exit 1
