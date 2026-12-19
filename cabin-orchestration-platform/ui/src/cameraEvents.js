// The panel sends the same event prefixes to the server through buildCameraEventsUrl.
export const isCameraEvent = (e) => /^(DETECTION_|MOTION_)/.test(e?.eventType || "");

// Page size for both the initial load and each "Load older" click.
export const CAMERA_EVENTS_PAGE_SIZE = 30;

// Found 2026-08-12 (user report): window=24h was hardcoded here, so "Load
// older" could only page further into the SAME 24-hour window (increasing
// offset) -- it could never actually reach anything older than 24h, no
// matter how many times clicked, even though Postgres (cabin_event) keeps
// every event indefinitely and EventController's own `window` query param
// already accepted anything. 240h (10 days) is the practical ceiling, not
// an arbitrary round number: Frigate's own config retains motion/alert
// clips for exactly 10 days (infra/frigate.yml's record.detections/
// alerts.retain.days) -- events older than that still exist as bare
// Postgres rows, but the clip a card would try to play is already gone.
export const CAMERA_EVENTS_WINDOWS = [
  { value: "24h", label: "Last 24 hours" },
  { value: "72h", label: "Last 3 days" },
  { value: "168h", label: "Last 7 days" },
  { value: "240h", label: "Last 10 days" },
];

export function cameraEventsWindowLabel(window) {
  return CAMERA_EVENTS_WINDOWS.find(w => w.value === window)?.label || "the selected range";
}

// MOTION_ON/OFF is real operational telemetry (it's how touchCamera()
// keeps a camera's liveness state fresh -- see MqttBridgeService) but it
// fires far more often than actual replayable detections and has no
// clip/snapshot of its own to show. Rendering it inline at the same
// weight as DETECTION_* rows buried real activity under a wall of "motion
// on/off" -- this splits the two so detections stay the primary,
// always-visible list and motion becomes a separate, collapsed-by-default
// summary instead of disappearing outright. Exported so
// src/App.test.jsx can test the split without rendering the panel.
// 2026-09-22 (user request): a filesystem-safe "location_camera_dtm" name
// so a downloaded clip is identifiable without opening it. Uses the
// viewer's own local time/timezone, matching every on-screen timestamp in
// this panel (all rendered via toLocaleString()) rather than UTC -- the
// point is "what I'd search my downloads folder for," not a machine-
// comparable format. home_ is this codebase's own existing location-tag
// convention (MqttBridgeService.deriveCameraLocation(), DeviceRegistry's
// touchCameraDevice()) -- stripped from the camera-name portion so a Home
// camera doesn't end up "home_home_aldrich_front".
// C-BC-1 (SO-2026-09-23-r1 §2.3): the offset is required, not cosmetic --
// a clip downloaded on the viewer's own device (a browser far from either
// cabin) is meaningless to reconcile against Frigate's own timeline
// without knowing which UTC offset its local-time components are in.
// Local Date components are kept (not toISOString(), always UTC) so the
// filename still matches what this panel shows on screen everywhere else,
// with the offset appended to make that local time unambiguous.
export function cameraClipFilename(sourceDeviceId, timestampIso) {
  const isHome = (sourceDeviceId || "").startsWith("home_");
  const location = isHome ? "home" : "cabin";
  const cameraName = isHome ? sourceDeviceId.slice(5) : (sourceDeviceId || "camera");
  const d = new Date(timestampIso);
  const pad = (n) => String(n).padStart(2, "0");
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  // getTimezoneOffset() is UTC-minus-local in minutes (positive when local
  // is behind UTC) -- the opposite sign convention from a displayed
  // local-relative-to-UTC offset like "-0500", hence the negation.
  const offsetMinutes = -d.getTimezoneOffset();
  const offsetSign = offsetMinutes < 0 ? "-" : "+";
  const offsetAbs = Math.abs(offsetMinutes);
  const offset = `${offsetSign}${pad(Math.floor(offsetAbs / 60))}${pad(offsetAbs % 60)}`;
  const raw = `${location}_${cameraName}_${date}T${time}${offset}.mp4`;
  return raw.replace(/[^A-Za-z0-9_.+-]/g, "_");
}

// Which endpoint (if any) actually has a clip for this event, and what to
// name it once downloaded. A detection with no frigateEventId/hasClip has
// nothing to fetch -- same "canExpand" gate the inline preview already
// uses, so "selectable for bulk download" and "clickable to preview" never
// disagree about the same row. A motion-only event always gets a target:
// clip-by-time (CameraMediaController.clipByTime) exports straight from
// Frigate's continuous recording keyed to the event's own timestamp, and
// whether footage still exists there isn't knowable without fetching --
// the same risk the existing "tap to try the recording" flow already
// accepts, so bulk download just reports it per-file rather than
// pre-filtering optimistically.
export function cameraClipDownloadTarget(apiBase, event) {
  const isDetection = (event?.eventType || "").startsWith("DETECTION_");
  const frigateEventId = event?.payload?.frigateEventId;
  const url = isDetection
    ? (frigateEventId && event.payload?.hasClip ? `${apiBase}/api/camera/events/${frigateEventId}/clip` : null)
    : `${apiBase}/api/camera/events/${event.eventId}/clip-by-time`;
  if (!url) return null;
  return { url, filename: cameraClipFilename(event.sourceDeviceId, event.timestamp) };
}

export function groupCameraEvents(events) {
  const detections = [];
  const motionEvents = [];
  for (const e of events) {
    if ((e?.eventType || "").startsWith("MOTION_")) motionEvents.push(e);
    else detections.push(e);
  }
  return { detections, motionEvents };
}

// Pure URL-builder, no fetch inside -- extracted specifically so the
// offset/eventTypePrefix query-param wiring is directly unit-testable
// without mocking fetch. See src/App.test.jsx.
export function buildCameraEventsUrl(apiBase, offset, window = "24h", location = null) {
  const base = `${apiBase}/api/events?limit=${CAMERA_EVENTS_PAGE_SIZE}&offset=${offset}&window=${window}&eventTypePrefix=DETECTION_,MOTION_`;
  return location ? `${base}&location=${location}` : base;
}
