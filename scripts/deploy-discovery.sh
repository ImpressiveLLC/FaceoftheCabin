#!/usr/bin/env bash
# Build, start and verify cabin-discovery, and return to the image that was healthy before if the new one is not
# (W-230). NOT WIRED: no workflow calls this yet.
#
# Usage: deploy-discovery.sh <compose directory> <image tag, normally the git short SHA>
# Required: BUILD_SOURCE and PIN_CHECK, both from scripts/pin-build-source.sh, and PENDING_FILE, an absolute path
# kept between runs. The marker is written before `up` and removed only after a verified release or a verified
# recovery. While it exists, later runs refuse. Patterns follow scripts/deploy-ui.sh.
# Images are judged by identity captured before replacement; a tag is never re-read to decide what was expected.
set -euo pipefail

INFRA_DIR=${1:?compose directory}
TAG=${2:?image tag}
PENDING=${PENDING_FILE:?path of the pending-release marker, kept between runs}
S=cabin-discovery
TRIES=${HEALTH_TRIES:-60}   # 60 x 3 s; the compose healthcheck has a 30 s interval and 15 s start period
PAUSE=${HEALTH_SLEEP:-3}
UP_LIMIT=${UP_LIMIT:-120}
BUILD_LIMIT=${BUILD_LIMIT:-900}
PLATFORM=                   # set only for the containerd image store

die() { echo "::error::$*" >&2; exit 1; }

# These two tags name the last release and the recovery target. Building under either would overwrite it.
case $TAG in latest | lkg) die "the image tag '$TAG' is reserved. Nothing was built or replaced." ;; esac

# The second form is git on a Windows test machine.
[[ $PENDING = /* || $PENDING = [A-Za-z]:/* ]] || die "PENDING_FILE must be an absolute path: $PENDING"
SRC=${BUILD_SOURCE:?pinned export of the requested commit}/cabin-orchestration-platform/discovery-service
CHECK=${PIN_CHECK:?check written by the pin helper}
[ -d "$SRC" ] || die "build source is missing $SRC"
[ -f "$CHECK" ] || die "pin check is missing: $CHECK"

# Every docker call is bounded: 30 s, except `build` and `up`, which have their own limits.
d() { timeout 30 docker "$@"; }
up() {
  IMAGE_TAG=$1 timeout "$UP_LIMIT" docker compose -f docker-compose.yml -f docker-compose.m920q.yml \
    up -d --no-deps --no-build "$S"
}
state() { d inspect --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$S" 2>/dev/null; }

# Identity of the image a reference names now, and of the image the container runs. Classic store: config id.
# containerd store (the M920q): the platform manifest, because the container's .Image cannot be inspected there.
image_id() { d image inspect ${PLATFORM:+--platform "$PLATFORM"} --format '{{.Id}}' "$1" 2>/dev/null; }
is_image() { [ -n "$2" ] && [ "$(image_id "$1")" = "$2" ]; }
running_id() {
  if [ -n "$PLATFORM" ]; then d inspect --format '{{.ImageManifestDescriptor.digest}}' "$S" 2>/dev/null | cut -d' ' -f1
  else d inspect --format '{{.Image}}' "$S" 2>/dev/null; fi
}

wait_healthy_on() { # <captured identity>: bounded; a state that will not improve ends the wait at once
  local i now
  for ((i = 1; i <= TRIES; i++)); do
    now=$(state) || now=missing
    case $now in
      "running healthy")
        [ "$(running_id)" = "$1" ] && return 0
        echo "::error::$S is healthy but is not running the expected image $1"; return 1 ;;
      "running unhealthy" | exited* | dead*) echo "::error::$S is $now"; return 1 ;;
    esac
    sleep "$PAUSE"
  done
  echo "::error::$S did not become healthy within $TRIES checks (last: $now)"
  return 1
}

[ ! -e "$PENDING" ] ||
  die "an earlier release is unverified ($(cat "$PENDING")). Check the running service, then remove $PENDING. Nothing was built or replaced."
cd "$INFRA_DIR"

# The recovery target, taken from the running container before anything changes.
none="no verified recovery target"
[ "$(state)" = "running healthy" ] || die "$none: $S is not running and healthy. Nothing was built or replaced."
CID=$(d inspect --format '{{.Id}}' "$S")
running=$(d inspect --format '{{.Image}}' "$S")
if [ "$(image_id "$running")" = "$running" ]; then
  LKG_ID=$running source=$running
else
  read -r LKG_ID platform < <(d inspect --format '{{.ImageManifestDescriptor.digest}} {{.ImageManifestDescriptor.platform.os}}/{{.ImageManifestDescriptor.platform.architecture}}' "$S" 2>/dev/null) ||
    die "$none: the running image cannot be named. Nothing was built or replaced."
  [[ $LKG_ID == sha256:* ]] || die "$none: the running image has no identity. Nothing was built or replaced."
  PLATFORM=$platform
  source=$(d inspect --format '{{.Config.Image}}' "$S")
  is_image "$source" "$LKG_ID" || die "$none: $source no longer names the running image. Nothing was built or replaced."
fi
d tag "$source" "$S:lkg" && is_image "$S:lkg" "$LKG_ID" || die "$none: $S:lkg does not name the running image. Nothing was built or replaced."
echo "recovery target: $LKG_ID"

# The build context is the export, never the checkout. cygpath only matters on a Windows test machine.
override=$(mktemp)
trap 'rm -f -- "${override:?}"' EXIT
printf 'services:\n  %s:\n    build:\n      context: "%s"\n' "$S" "$(cygpath -m "$SRC" 2>/dev/null || printf %s "$SRC")" >"$override"
IMAGE_TAG=$TAG timeout "$BUILD_LIMIT" docker compose -f docker-compose.yml -f docker-compose.m920q.yml -f "$override" build "$S"
NEW_ID=$(image_id "$S:$TAG") && [ -n "$NEW_ID" ] || die "the built image cannot be identified. Nothing was replaced."
bash "$CHECK"

# Immediately before up: the same healthy container, and both tags still name what was captured.
[ "$(state)" = "running healthy" ] && [ "$(d inspect --format '{{.Id}}' "$S")" = "$CID" ] && [ "$(running_id)" = "$LKG_ID" ] ||
  die "$S changed during this run. Nothing was replaced."
is_image "$S:$TAG" "$NEW_ID" || die "$S:$TAG no longer names the image built here. Nothing was replaced."
is_image "$S:lkg" "$LKG_ID" || die "$none: $S:lkg moved. Nothing was replaced."

# From here until a verified outcome the marker stays, so a cancelled or killed job is found by the next run.
printf 'tag=%s new=%s prior=%s' "$TAG" "$NEW_ID" "$LKG_ID" >"$PENDING"
trap 'echo "::error::cancelled after up began; the running service is unverified and needs manual attention ($PENDING)."; exit 130' INT TERM HUP

if up "$TAG" && wait_healthy_on "$NEW_ID"; then
  if is_image "$S:$TAG" "$NEW_ID" && d tag "$S:$TAG" "$S:latest" && is_image "$S:latest" "$NEW_ID"; then
    rm -f -- "${PENDING:?}"
    echo "DEPLOY SUCCEEDED: $S at $TAG ($NEW_ID)"
    exit 0
  fi
  die "$S runs the verified new image $NEW_ID and is left running, but $S:latest does not name it: reconcile the tag before any up without IMAGE_TAG, then remove $PENDING."
fi

echo "::error::cabin-discovery release $TAG failed (state: $(state || echo missing)); returning to $LKG_ID."
if ! is_image "$S:lkg" "$LKG_ID"; then
  die "DEPLOY FAILED and the recovery image is lost ($S:lkg moved); nothing else was started. $S needs manual attention."
fi
if up lkg && wait_healthy_on "$LKG_ID"; then
  rm -f -- "${PENDING:?}"
  echo "DEPLOY FAILED, rolled back to $LKG_ID"
else
  echo "::error::DEPLOY FAILED and the recovery was not verified; $S needs manual attention."
fi
exit 1
