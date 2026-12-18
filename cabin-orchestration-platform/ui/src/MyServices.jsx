import React, { useEffect, useState, useSyncExternalStore } from "react";
import { readPreference, savePreference } from "./optionalPreferences";
import "./myServices.css";

// Read only the HA sensor state. A device's incidental battery attribute
// describes its hardware and must not be mistaken for a battery service.
function eligible(d) {
  const a = d.attributes;
  return d.type === "HOME_ASSISTANT_ENTITY" && d.location && d.deviceId &&
    a?.discoveredFrom === "Home Assistant" && a.entityId?.startsWith("sensor.") &&
    a.enabled === true && d.enabled !== false && a.deviceLifecycle === "ASSIGNED" &&
    (a.device_class === "battery" ? a.unit_of_measurement === "%" :
      ["voltage", "current", "atmospheric_pressure", "data_size", "data_rate"].includes(a.device_class)
        && typeof a.unit_of_measurement === "string" && a.unit_of_measurement.trim());
}

export function serviceReading({attributes: a}) {
  const value = String(a.value ?? "").trim();
  const battery = a.device_class === "battery";
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value) || !Number.isFinite(Number(value))
    || (battery && (Number(value) < 0 || Number(value) > 100))) return "Unavailable";
  return value + (battery ? "%" : " " + a.unit_of_measurement);
}

const changed = "monitoring-services-changed";
function subscribe(refresh) {
  window.addEventListener(changed, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    window.removeEventListener(changed, refresh);
    window.removeEventListener("storage", refresh);
  };
}

// Never reuse a prior account's selection while resolving a new scope.
// Store only stable IDs, without readings, account names or auth tokens.
function useSelection(auth, location) {
  const email = auth?.signedIn && !auth.sessionExpired && !auth.signOutPending &&
    !auth.demo && !auth.guest && !auth.guestToken && auth.userEmail;
  const scope = email && location && JSON.stringify([email.trim().toLowerCase(), location]);
  const [resolved, setResolved] = useState(null);
  const key = scope && scope === resolved?.scope ? resolved.key : null;
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!scope || !globalThis.crypto?.subtle) return;
    let cancelled = false;
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(scope)).then(bytes => {
      if (!cancelled) setResolved({scope, key: "monitoring.services." +
        Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("")});
    }).catch(() => { if (!cancelled) setResolved(null); });
    return () => { cancelled = true; };
  }, [scope]);
  const raw = useSyncExternalStore(subscribe, () => key ? readPreference(key) : null);
  let ids = [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) ids = parsed.filter(id => typeof id === "string");
  } catch { /* ignore damaged display preferences */ }
  function toggle(id) {
    const next = JSON.stringify(ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]);
    savePreference(key, next);
    setFailed(readPreference(key) !== next);
    window.dispatchEvent(new Event(changed));
  }
  return key && { key, ids, toggle, error: failed && <p role="alert">Could not save on this browser.</p> };
}

export function ServiceToggle({ auth, device }) {
  const selection = useSelection(auth, eligible(device) && device.location);
  if (!selection) return null;
  return <>
    <button type="button" className="btn-ghost" onClick={() => selection.toggle(device.deviceId)}>
      {selection.ids.includes(device.deviceId) ? "Remove from my Monitoring" : "Add to my Monitoring"}
    </button>
    <p className="config-desc">Your account on this browser only.</p>
    {selection.error}
  </>;
}

export function MyServices({auth, location, devices, statuses}) {
  const selection = useSelection(auth, location);
  if (!selection) return null;
  return <ServicePicker key={selection.key} {...{selection, devices, location, statuses}} />;
}

function ServicePicker({selection, devices, location, statuses}) {
  const [query, setQuery] = useState("");
  const options = devices.filter(d => d.location === location && eligible(d));
  if (!options.length) return null;
  const {ids, toggle, error} = selection;
  const chosen = options.filter(d => ids.includes(d.deviceId));
  const matches = options.filter(d => !ids.includes(d.deviceId) &&
    [d.name, d.attributes.device_class, d.attributes.entityId].some(s => s?.toLowerCase().includes(query.trim().toLowerCase())));
  return <section className="my-services" aria-label="My services">
    {chosen.length > 0 && <>
      <h3>My services</h3>
      <ul>{chosen.map(d => {
        const stale = d.state !== "ONLINE" || ["MISSED", "LATE"].includes(statuses[d.deviceId]);
        return <li key={d.deviceId}>
          <span>{d.name}<small>{stale ? "Last known · " + (d.state === "ONLINE" ? "Late check-in" : d.state) : "Source freshness unknown"}</small></span>
          <strong>{serviceReading(d)}</strong>
          <button type="button" className="btn-ghost" aria-label={"Remove " + d.name} onClick={() => toggle(d.deviceId)}>Remove</button>
        </li>;
      })}</ul>
    </>}
    <details>
      <summary>Add a service to my Monitoring</summary>
      <p className="config-desc">Enabled Home Assistant readings. Saved for your account on this browser only.</p>
      <input type="search" aria-label="Find a service" placeholder="Search name or measurement" value={query} onChange={e => setQuery(e.target.value)}/>
      <ul>{matches.map(d => <li key={d.deviceId}><span>{d.name}<small>{d.attributes.device_class}</small></span>
        <button type="button" className="btn-ghost" aria-label={"Add " + d.name} onClick={() => toggle(d.deviceId)}>Add</button>
      </li>)}</ul>
      {!matches.length && <p>No more matching services.</p>}
    </details>
    {error}
  </section>;
}
