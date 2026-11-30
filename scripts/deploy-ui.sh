#!/usr/bin/env bash
# Build, restart and health-check the two static UI services (family-hub, cabin-ui); roll both back to the images
# that were running if the new ones fail (W-14). Used by .github/workflows/deploy-family-hub.yml.
#
# Usage: deploy-ui.sh <compose directory> <image tag, normally the git short SHA>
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

# Keep the images that are running now under a fixed tag, before anything is built.
HAVE_PREVIOUS=()
for s in "${SERVICES[@]}"; do
  id=$(docker inspect --format '{{.Image}}' "$s" 2>/dev/null || true)
  if [ -n "$id" ]; then
    docker tag "$id" "$s:previous"
    HAVE_PREVIOUS+=("$s")
    echo "previous $s image: $id"
  else
    echo "no running $s container: it cannot be rolled back"
  fi
done

UI_IMAGE_TAG="$TAG" compose build "${SERVICES[@]}"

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
if UI_IMAGE_TAG=previous compose up -d --no-deps --no-build "${HAVE_PREVIOUS[@]}" && wait_healthy "${HAVE_PREVIOUS[@]}"; then
  echo "DEPLOY FAILED, rolled back: ${HAVE_PREVIOUS[*]}"
else
  echo "::error::DEPLOY FAILED and the rollback is not healthy; the UI needs manual attention."
fi
exit 1
