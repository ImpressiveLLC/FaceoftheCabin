# Camera Events: published design alignment

Requested by Nate, 2026-12-01. Reference: the published Impressive LLC Camera Events illustration, `public/cabin-hub/camera-events.svg` and `driveway-photo.jpg`, marketing source commit `c7c6c71b74c28d88c4a87a8894b29ccda3f28c31`. Target: `cabin.unicornpingpong.com`, canonical React `CAMERA_EVENTS` panel in `cabin-orchestration-platform/ui/src/App.jsx`. This extends the camera work in [the execution plan](../../EXECUTION_PLAN_2026-08-07_template-theme-camera.md), not a second camera product or data path.

## Delivered implementation, pending merge and deployment

Recorded clips remain visible beside a selected event on wide screens, stacking on mobile. Titles use Vehicle detected, Person detected or the actual object label. Camera IDs remain unchanged; display labels replace underscores with spaces. Event lifecycle stage, confidence and local timestamp remain visible. Review clip is keyboard accessible. Playback uses the existing authenticated CameraEventClip, including its native controls and Frigate fallback. Live viewing, notifications, time windows, motion-only recording attempts, pagination and bulk downloads remain on their existing APIs.

Preview design opens the same layout with three synthetic events and the previously generated white-Audi driveway photo. It labels every duration as sample and the scene as an illustrative still, not video. It is behind the existing camera sign-in gate; demo viewers retain their existing hidden-camera presentation. Generated imagery is never used as a fallback for a missing real recording. The image is a public synthetic asset, not camera footage.

Refresh failures explicitly preserve only same-scope history as potentially stale. Scope changes clear old selection and results and late responses cannot repopulate the new scope. Last checked is the fetch completion time, not the camera's observation freshness.

## Enhancement nodes

These are proposed WSJF items, not ratified scores or implemented features. Formula is the [platform backlog](../backlog.md) formula. S/U/E/T are proposed 1–10 values; size uses Fibonacci. Backlog ids are allocated: CAM-DURATION is W-187, CAM-TIMELINE is W-188, CAM-CONTEXT is W-189 (next free ids on main at 3c924c14 and in open PRs). The CAM names stay as the stable design anchors this page and the preview link to. Scores remain proposed, not ratified.

### CAM-DURATION

**Clip duration metadata.** Mockup durations 00:18, 00:12 and 00:24 are illustrative. Add measured start/end or duration to the existing authorized event/media contract and render a duration only when known. Unknown duration must remain unknown. Preserve event IDs and timezone. AC: missing/zero/positive duration fixtures; unavailable media handling; source reference to actual recording metadata. Proposed S=1, U=7, E=4, T=3; CoD=16, size=3, WSJF=5.333. Dependency: verified media metadata contract, no retention changes.

### CAM-TIMELINE

**Browsable recording timeline.** Extend the existing Phase 6 DTM timeline work, not a new poller or recorder. Show time navigation, recording availability and retention gaps; unavailable video must not look like no activity. AC: timezone/DST tests, retained/expired/missing footage, authorized playback and accessible navigation. Proposed S=2, U=8, E=5, T=3; CoD=20, size=8, WSJF=2.500. Depends on recording index/retention contract and the current storage architecture. No Frigate config or disk changes authorized here.

### CAM-CONTEXT

**Expected delivery / arrival context.** Compare camera detections with authorized indoor motion and deployed lock evidence, as shown in the marketing use case. No delivery inference from a generic car detection and no fabricated lock or sensor status. AC: source/time/age for every contributing observation; expected-delivery input explicitly supplied; unknown, contradictory or absent evidence shown; no automatic unlock, siren or workflow creation. Proposed S=3, U=8, E=6, T=3; CoD=23, size=8, WSJF=2.875. Depends on authorized evidence correlation and product review; reuse existing event lineage and W-51/W-52 notification work instead of duplicating it.

## Verification and release

Run UI Vitest and production build. Manually verify desktop/mobile layout, switching selected examples, recorded playback, sign-in/demo denial, failed refresh, location/time-range changes, selection/download and motion-only fallback. UI deploy follows the existing `deploy-family-hub.yml` on merge. Roll back by reverting the UI commit through the same pipeline. Merge, deployment success and authenticated live verification are separate evidence; none is implied by a local build.
