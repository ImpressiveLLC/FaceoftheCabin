// W-171 bounded presentation binding, verified on #244 (2026-11-27).
// This is not a general Kidde package definition or an alarm/check-in policy.
const PARENT = "ha-cabin-binary-sensor-living-room-kidde-co-temp-and-humidity-cabin-upstairs-co-alarm";
const SOURCE = "ha-cabin-sensor-living-room-kidde-co-temp-and-humidity-cabin-upstairs-last-seen";
const ENTITY = "sensor.living_room_kidde_co_temp_and_humidity_cabin_upstairs_last_seen";
// Nate ruling (2026-11-27 22:31 CST, #244 7234105101): always show the source age, no cutoff.
// Relative age is primary, the exact UTC time (to the minute) stays in the text. The age says when the
// source last reported, never that the reading is current.
const SKEW_TOLERANCE_MS = 5 * 60 * 1000; // browser clock a little behind Home Assistant: still a fresh report

export function relativeAge(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "under a minute ago";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return `${d} ${d === 1 ? "day" : "days"} ago`;
}

export function utcStamp(ms) {
  return new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

export function kiddeSourceCues(devices, now = Date.now()) {
  const siblings = devices.filter(d => d.location === "cabin" &&
    (d.deviceId === PARENT || d.attributes?.parentDeviceId === PARENT));
  const sources = siblings.filter(d => d.deviceId === SOURCE &&
    d.attributes?.entityId === ENTITY && d.attributes?.device_class === "timestamp");
  const value = sources.length === 1 ? sources[0].attributes.value : null;
  // Require a zoned source timestamp. Never fall back to registry lastSeen,
  // a repeated measurement, a browser-local date, or a future clock reading.
  const parsed = typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    ? Date.parse(value) : NaN;
  // Date.parse normalizes impossible days such as February 30; reject those too.
  const valid = Number.isFinite(parsed) && parsed <= now + SKEW_TOLERANCE_MS &&
    new Date(`${value.slice(0, 10)}T00:00:00Z`).toISOString().slice(0, 10) === value.slice(0, 10);
  const cue = !valid ? "Source freshness unknown"
    : `Source reported ${relativeAge(Math.max(0, now - parsed))} (${utcStamp(parsed)})`;
  return Object.fromEntries(siblings.map(d => [d.deviceId, cue]));
}
