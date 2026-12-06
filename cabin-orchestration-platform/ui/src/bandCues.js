// W-177 P3 and W-222 P3b-1: the band lines on a Monitoring tile (Cowork ruling 7289203449). A tile gets a line
// for each profile that binds its device id, and nothing when none does: a device with no known limit shows no
// text at all. One-sided profiles (CO2, battery) work the same way. Nothing here raises, clears or changes an alert.
import { useEffect, useState } from "react";
import data from "./attentionProfiles.json";
import { bandFor } from "./bandFor";
import { readingNumber } from "./readingFormat";

// Which attribute and report field a profile's element reads, and the word the tile uses. A mapping, not a limit.
const ELEMENTS = {
  humidity_percent: { field: "humidity", noun: "Humidity" },
  temperature_celsius: { field: "temperature", noun: "Temperature" },
  carbon_dioxide_concentration: { field: "co2", noun: "CO2" },
  battery_percent: { field: "battery", noun: "Battery" },
};
const DEFAULT_PROFILE = "indoor-rh";
// Worst first on a tile: an alert, then a stale alert, then Watch, then unclassified or stale, then Normal.
const ATTN_RANK = { alert: 0, "last-known-alert": 1, watch: 2, unavailable: 3, normal: 4 };
// Longer than the longest check-in window (26 h), so a reading that has gone stale is still found and named.
const LOOKBACK = "48h";
const REFRESH_MS = 60000;

// The profile ids that bind this exact device id and read an element this tile can show.
export const profilesFor = (deviceId) => Object.entries(data.profiles)
  .filter(([, p]) => p.bindings.includes(deviceId) && ELEMENTS[p.element]).map(([id]) => id);
// W-222 (Cowork ruling 7455133697): a non-native id carries no real report time, so it never reads Normal.
const unprovenFor = (profileId, deviceId) => !!data.profiles[profileId]?.unprovenBindings?.includes(deviceId);
export const bandBound = (deviceId) => profilesFor(deviceId).length > 0;

// The time of the report that carried the value on screen, or null when no report is known to carry it.
export function reportTime(rows, deviceId, shown, field = ELEMENTS.humidity_percent.field) {
  const value = readingNumber(shown);
  const row = Array.isArray(rows) && rows.find((r) =>
    r?.sourceDeviceId === deviceId && readingNumber(r.payload?.[field]) !== null);
  return row && value !== null && readingNumber(row.payload[field]) === value ? row.timestamp : null;
}

function age(observedAt, now) {
  const minutes = Math.floor((now - Date.parse(observedAt)) / 60000);
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  return minutes < 60 ? `reported ${minutes} min ago` : `reported ${Math.floor(minutes / 60)} h ago`;
}

// Temperature stays in the tooltip: the profile is in Celsius and the tile may show Fahrenheit.
function preferredRange(band, unit) {
  const u = unit === "%" ? "%" : ` ${unit}`;
  if (band.min === null) return `preferred below ${band.max}${u}`;
  if (band.max === null) return `preferred ${band.min}${u} or more`;
  return `preferred ${band.min} to ${band.max}${u}`;
}

const stateWords = ({ state, direction }) => (direction ? `${state}, ${direction}` : state);

// { text, attn, age, title } for one bound device. attn is the W-109 chip state.
export function bandCue({ device, observedAt = null, interval, now, signedIn = false, profileId = DEFAULT_PROFILE }) {
  const profile = data.profiles[profileId];
  const { field, noun } = ELEMENTS[profile.element];
  const unprovenId = unprovenFor(profileId, device.deviceId);
  if (unprovenId) { observedAt = null; interval = undefined; }
  const preferred = profile.bands.find((b) => b.state === "normal");
  // W-181: only an interval someone stated (a person or the device's adapter) says how long a reading stays current.
  // A built-in default is the hub's lateness assumption, so it never makes a reading Normal.
  const stated = interval?.source === "declared" || interval?.source === "adapter";
  const maxAgeMs = stated && Number.isFinite(interval.freshnessMinutes) ? interval.freshnessMinutes * 60000 : undefined;
  const result = bandFor(profileId, device.attributes?.[field], observedAt, now, { maxAgeMs });
  const title = `Profile ${profileId} version ${result.version}. ${profile.note}`;
  const cue = (text, attn) => ({ text, attn, age: observedAt ? age(observedAt, now) : null, title });

  if (result.state === "stale") {
    const last = result.lastKnown;
    return cue(`${noun} reading is stale${last ? `. Last known ${stateWords(last)}: ${last.label}` : ""}`,
      last?.state === "alert" ? "last-known-alert" : "unavailable");
  }
  if (result.state === "unclassified") {
    const why = result.reason === "no_value" || result.reason === "out_of_domain" ? "no valid reading"
      : !signedIn && !unprovenId ? "sign in to check how recent it is" : "freshness unknown";
    return cue(`${noun} not classified: ${why}`, "unavailable");
  }
  const range = result.state === "normal" || profile.unit === "Cel" ? "" : ` (${preferredRange(preferred, profile.unit)})`;
  const unproven = result.reason ? ", freshness unknown" : "";
  return cue(`${noun} ${stateWords(result)}: ${result.label}${range}${unproven}`, result.state);
}

// Band cues by device id for the bound devices in this list. Reads nothing when none is bound. The check-in
// window is open to read; report times need a signed-in session, so a signed-out tile can never say Normal.
export function useBandCues(devices, apiBase, authedFetch, signedIn) {
  const bound = devices.map((d) => d.deviceId).filter(bandBound);
  const ids = bound.join(",");
  // Report times are read only for a device with at least one profile whose reports count (a native Zigbee id).
  const reportIds = bound.filter((id) => profilesFor(id).some((pid) => !unprovenFor(pid, id))).join(",");
  const [windows, setWindows] = useState({});
  const [reports, setReports] = useState({});

  useEffect(() => {
    if (!ids) return undefined;
    let cancelled = false;
    const doFetch = authedFetch || fetch;
    const json = (url) => doFetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const load = async () => {
      const details = await json(`${apiBase}/api/devices/checkin-details`);
      if (!cancelled) setWindows(details || {});
      if (!signedIn) { if (!cancelled) setReports({}); return; }
      const rows = await Promise.all((reportIds ? reportIds.split(",") : []).map(async (id) => [id, await json(
        `${apiBase}/api/events?camera=${encodeURIComponent(id)}&eventTypePrefix=TELEMETRY&window=${LOOKBACK}&limit=20`)]));
      if (!cancelled) setReports(Object.fromEntries(rows));
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [ids, reportIds, apiBase, authedFetch, signedIn]);

  const now = Date.now();
  // One list of cues per bound device, one cue per profile that binds it, worst first.
  return Object.fromEntries(devices.filter((d) => bandBound(d.deviceId)).map((device) => [device.deviceId,
    profilesFor(device.deviceId).map((profileId) => {
      const field = ELEMENTS[data.profiles[profileId].element].field;
      return bandCue({
        device, profileId,
        observedAt: reportTime(reports[device.deviceId], device.deviceId, device.attributes?.[field], field),
        interval: windows[device.deviceId],
        now,
        signedIn,
      });
    }).sort((a, b) => ATTN_RANK[a.attn] - ATTN_RANK[b.attn])]));
}
