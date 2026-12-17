// W-177 P3: the humidity band line on a Monitoring tile (Cowork ruling 7289203449). A tile gets one only when
// a profile binds its device id. Nothing here raises, clears or changes an alert.
import { useEffect, useMemo, useState } from "react";
import data from "./attentionProfiles.json";
import { bandFor } from "./bandFor";
import { readingNumber } from "./readingFormat";
import { FIELD, PROFILE_ID } from "./attentionMapping";

// Longer than the longest check-in window (26 h), so a reading that has gone stale is still found and named.
const LOOKBACK = "48h";
const REFRESH_MS = 60000;

export const bandBound = (deviceId) => data.profiles[PROFILE_ID].bindings.includes(deviceId);

const isZigbee = (id) => typeof id === "string" && id.startsWith("z2m-");

function reportUrl(apiBase, id) {
  const url = `${apiBase}/api/events?camera=${encodeURIComponent(id)}`;
  return isZigbee(id)
    ? `${url}&reportedField=${encodeURIComponent(FIELD)}&window=${LOOKBACK}&limit=1`
    : `${url}&eventTypePrefix=TELEMETRY&window=${LOOKBACK}&limit=5`;
}

// Zigbee snapshots include cached attributes. Only the adapter's top-level metadata
// can attest that this report carried the field, including on an unchanged repeat.
function reportedField(row) {
  const p = row.provenance;
  return row.eventType === "TELEMETRY" && Number.isFinite(row.payload?.[FIELD]) &&
    p?.version === 1 && p.retained === false && Array.isArray(p.receivedKeys) &&
    p.receivedKeys.every((key) => typeof key === "string") && p.receivedKeys.includes(FIELD);
}

// The time of the report that carried the value on screen, or null when no report is known to carry it.
export function reportTime(rows, deviceId, shown) {
  const zigbee = isZigbee(deviceId);
  const value = zigbee ? shown : readingNumber(shown);
  if (!Number.isFinite(value)) return null;
  const row = Array.isArray(rows) && rows.find((r) =>
    r?.sourceDeviceId === deviceId && (zigbee ? reportedField(r) : readingNumber(r.payload?.[FIELD]) !== null));
  // Never search older reports for a match when the newest value disagrees with the tile.
  if (zigbee && (typeof row?.timestamp !== "string" || !Number.isFinite(Date.parse(row.timestamp)))) return null;
  return row && readingNumber(row.payload[FIELD]) === value ? row.timestamp : null;
}

function age(observedAt, now) {
  const minutes = Math.floor((now - Date.parse(observedAt)) / 60000);
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  return minutes < 60 ? `reported ${minutes} min ago` : `reported ${Math.floor(minutes / 60)} h ago`;
}

const stateWords = ({ state, direction }) => (direction ? `${state}, ${direction}` : state);

// { text, attn, age, title } for one bound device. attn is the W-109 chip state.
export function bandCue({ device, observedAt = null, interval, now, signedIn = false }) {
  const profile = data.profiles[PROFILE_ID];
  const preferred = profile.bands.find((b) => b.state === "normal");
  // W-181: only an interval someone stated (a person or the device's adapter) says how long a reading stays current.
  // A built-in default is the hub's lateness assumption, so it never makes a reading Normal.
  const stated = interval?.source === "declared" || interval?.source === "adapter";
  const maxAgeMs = stated && Number.isFinite(interval.freshnessMinutes) ? interval.freshnessMinutes * 60000 : undefined;
  const result = bandFor(PROFILE_ID, device.attributes?.[FIELD], observedAt, now, { maxAgeMs });
  const title = `Profile ${PROFILE_ID} version ${result.version}. ${profile.note}`;
  const cue = (text, attn) => ({ text, attn, age: observedAt ? age(observedAt, now) : null, title });

  if (result.state === "stale") {
    const last = result.lastKnown;
    return cue(`Humidity reading is stale${last ? `. Last known ${stateWords(last)}: ${last.label}` : ""}`,
      last?.state === "alert" ? "last-known-alert" : "unavailable");
  }
  if (result.state === "unclassified") {
    const why = result.reason === "no_value" || result.reason === "out_of_domain" ? "no valid reading"
      : !signedIn ? "sign in to check how recent it is" : "freshness unknown";
    return cue(`Humidity not classified: ${why}`, "unavailable");
  }
  const range = result.state === "normal" ? "" : ` (preferred ${preferred.min} to ${preferred.max}%)`;
  const unproven = result.reason ? ", freshness unknown" : "";
  return cue(`Humidity ${stateWords(result)}: ${result.label}${range}${unproven}`, result.state);
}

// Band cues by device id for the bound devices in this list. Reads nothing when none is bound. The check-in
// window is open to read; report times need a signed-in session, so a signed-out tile can never say Normal.
export function useBandCues(devices, apiBase, authedFetch, signedIn) {
  const ids = devices.map((d) => d.deviceId).filter(bandBound).join(",");
  // App supplies a stable auth callback per credential. A new source (even A → B → A)
  // must not show the previous evidence on the render before effect cleanup.
  const source = useMemo(() => ({ ids, apiBase, authedFetch, signedIn }), [ids, apiBase, authedFetch, signedIn]);
  const [snapshot, setSnapshot] = useState(null);

  useEffect(() => {
    const { ids, apiBase, authedFetch, signedIn } = source;
    // Release the old reports and auth callback even if the replacement source never replies.
    setSnapshot(null);
    if (!ids) return undefined;
    let cancelled = false;
    let started = 0, published = 0;
    const doFetch = authedFetch || fetch;
    const json = (url) => doFetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const load = async () => {
      const poll = ++started;
      const details = await json(`${apiBase}/api/devices/checkin-details`);
      if (cancelled || poll < published) return;
      const rows = signedIn
        ? await Promise.all(ids.split(",").map(async (id) => [id, await json(reportUrl(apiBase, id))]))
        : [];
      // Compare with completed polls. A slow response can still publish while the next one is pending.
      if (cancelled || poll < published) return;
      published = poll;
      setSnapshot({ source, windows: details || {}, reports: Object.fromEntries(rows) });
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [source]);

  const current = snapshot?.source === source ? snapshot : null;
  const now = Date.now();
  return Object.fromEntries(devices.filter((d) => bandBound(d.deviceId)).map((device) => [device.deviceId, bandCue({
    device,
    observedAt: signedIn ? reportTime(current?.reports[device.deviceId], device.deviceId, device.attributes?.[FIELD]) : null,
    interval: current?.windows[device.deviceId],
    now,
    signedIn,
  })]));
}
