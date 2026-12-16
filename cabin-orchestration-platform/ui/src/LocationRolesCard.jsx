import React, { useCallback, useEffect, useRef, useState } from "react";

// W-38 slice 2 (D24): who is primary and who is maintenance at each location. ADMINISTRATOR-only on the server
// (GET/PUT /api/presence/roles); a non-admin sees a plain message, like PlatformInfoCard. Primary counts as presence;
// maintenance is a guest (arrival recorded, not counted). A person who is publishing presence but is not listed yet is
// still counted and shows under "Counted but not assigned" until given a role. The siren gate is Node-RED/HA, not this.
export function LocationRolesCard({ auth, apiBase, locationIds }) {
  const [data, setData] = useState(null);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(null); // the row whose Remove is awaiting confirmation
  const [personId, setPersonId] = useState("");
  const [location, setLocation] = useState(locationIds[0] || "cabin");
  const [newRoles, setNewRoles] = useState({ primary: true, maintenance: false });
  const doFetch = auth?.authedFetch || fetch;
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  // Focus follows the action so a keyboard or screen-reader user is never left on a control that has gone: after Remove it
  // moves to Confirm, after Cancel back to that row's Remove, after a confirmed removal to the next row's Remove (or the card top).
  const [focusId, setFocusId] = useState(null);
  useEffect(() => {
    if (focusId) { document.getElementById(focusId)?.focus(); setFocusId(null); }
  }, [focusId, data, removing]);

  const load = useCallback(() => doFetch(`${apiBase}/api/presence/roles`)
    .then(async r => {
      if (!alive.current) return;
      if (r.status === 403) { setForbidden(true); return; }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const body = await r.json();
      // A response without the expected lists (an older backend mid-deploy) reads as empty, never a crash.
      if (!alive.current) return;
      setData({
        assignments: Array.isArray(body?.assignments) ? body.assignments : [],
        unregisteredCounted: Array.isArray(body?.unregisteredCounted) ? body.unregisteredCounted : [],
      });
      setError(null);
    })
    .catch(err => { if (alive.current) setError(err.message); }), [doFetch, apiBase]);

  useEffect(() => { load(); }, [load]);

  // Resolves true when the server accepted the change, so a caller can keep what the admin typed after a refusal.
  const save = async (person, loc, roles, saidAfter) => {
    setSaving(true);
    setNotice("");
    try {
      const r = await doFetch(`${apiBase}/api/presence/roles`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personId: person, location: loc, roles }),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${r.status}`);
      }
      await load();
      if (alive.current) { setError(null); setNotice(saidAfter); }
      return true;
    } catch (err) {
      if (alive.current) setError(err.message);
      return false;
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  if (forbidden) return <p className="config-desc">Admin access required to assign location roles.</p>;
  if (!data) return <p className="config-desc">{error ? `Couldn't load location roles: ${error}` : "Loading..."}</p>;

  const sentence = (person, loc, roles) => roles.length === 0
    ? `${person} at ${loc} has no role.`
    : `${person} at ${loc} is now ${roles.join(" and ")}.`;
  // The last ticked box is disabled: emptying the list is a removal, which has its own confirmed Remove button.
  const toggle = (a, role) => {
    const has = a.roles.includes(role);
    if (has && a.roles.length === 1) return;
    const roles = has ? a.roles.filter(r => r !== role) : [...a.roles, role];
    save(a.personId, a.location, roles, sentence(a.personId, a.location, roles));
  };
  const chosen = Object.entries(newRoles).filter(([, on]) => on).map(([role]) => role);
  const existing = data.assignments.find(a => a.personId === personId.trim() && a.location === location);
  // The backend counts and flags a person with no role, whichever role they had: removal never stops anyone counting.
  const removeConsequence = (a) =>
    `Removing leaves ${a.personId} with no role at ${a.location}: their signals are still counted as presence, and they are listed as counted but not assigned until a role is set again.`;
  const rowKey = (a) => `${a.location}:${a.personId}`;
  const idOf = (prefix, a) => `${prefix}-${rowKey(a).replace(/[^a-zA-Z0-9_-]/g, "_")}`;

  return (
    <>
      <p className="config-desc" id="location-roles-top" tabIndex={-1}>
        Primary people are the active users of a location: their phone counts as presence. Maintenance people establish and
        look after a location: they are a guest for presence, so an arrival is recorded as a visit and not counted.
      </p>
      <p role="status" aria-live="polite" className={notice ? "action-result" : "config-hint"}>{notice}</p>
      {error && <p className="action-result action-error" role="alert">{error}</p>}
      {data.unregisteredCounted.length > 0 && (
        <section aria-label="Counted but not assigned">
          <h4 className="platform-section-title">Counted but not assigned</h4>
          <p className="config-hint">Still counted as present, so nothing stops being recognized, until you give them a role.</p>
          <div className="guest-access-list">
            {data.unregisteredCounted.map(p => (
              <div className="guest-access-row" key={`${p.location}:${p.personId}`}>
                <span><strong>{p.personId}</strong> at {p.location}</span>
                <span className="managed-users-row-actions">
                  <button className="btn-secondary" disabled={saving} aria-label={`Make ${p.personId} primary at ${p.location}`}
                    onClick={() => save(p.personId, p.location, ["primary"], sentence(p.personId, p.location, ["primary"]))}>Make primary</button>
                  <button className="btn-secondary" disabled={saving} aria-label={`Make ${p.personId} maintenance at ${p.location}`}
                    onClick={() => save(p.personId, p.location, ["maintenance"], sentence(p.personId, p.location, ["maintenance"]))}>Make maintenance</button>
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
      <section aria-label="Assigned roles">
        <h4 className="platform-section-title">Assigned</h4>
        {data.assignments.length === 0 ? (
          <p className="config-hint">No one is assigned yet. People publishing presence are still counted, and listed above as not assigned.</p>
        ) : (
          <table className="platform-info-table">
            <thead><tr><th>Person</th><th>Location</th><th>Primary</th><th>Maintenance</th><th></th></tr></thead>
            <tbody>
              {data.assignments.map(a => (
                <React.Fragment key={`${a.location}:${a.personId}`}>
                <tr>
                  <td>{a.personId}</td>
                  <td>{a.location}</td>
                  {["primary", "maintenance"].map(role => {
                    const last = a.roles.includes(role) && a.roles.length === 1;
                    return (
                      <td key={role}>
                        <input type="checkbox" disabled={saving || last} checked={a.roles.includes(role)}
                          title={last ? "A person needs at least one role. Use Remove to take them out." : undefined}
                          aria-describedby={last ? "location-roles-last-hint" : undefined}
                          aria-label={`${a.personId} ${role} at ${a.location}`} onChange={() => toggle(a, role)} />
                      </td>
                    );
                  })}
                  <td>
                    <button className="btn-ghost" id={idOf("remove", a)} disabled={saving || removing === rowKey(a)}
                      aria-label={`Remove ${a.personId} at ${a.location}`}
                      onClick={() => { setRemoving(rowKey(a)); setFocusId(idOf("confirm", a)); }}>Remove</button>
                  </td>
                </tr>
                {removing === rowKey(a) && (
                  <tr key={`${rowKey(a)}:confirm`}>
                    <td colSpan={5}>
                      <div role="group" aria-label={`Confirm removing ${a.personId} at ${a.location}`}>
                        <p className="config-hint">{removeConsequence(a)}</p>
                        <button className="btn-danger" id={idOf("confirm", a)} disabled={saving}
                          onClick={async () => {
                            const i = data.assignments.findIndex(x => rowKey(x) === rowKey(a));
                            const next = data.assignments[i + 1] || data.assignments[i - 1];
                            if (await save(a.personId, a.location, [], `${a.personId} at ${a.location} was removed.`)) {
                              setRemoving(null);
                              setFocusId(next ? idOf("remove", next) : "location-roles-top");
                            }
                          }}>
                          Confirm remove
                        </button>{" "}
                        <button className="btn-ghost" onClick={() => { setRemoving(null); setFocusId(idOf("remove", a)); }}>Cancel</button>
                      </div>
                    </td>
                  </tr>
                )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        )}
        {data.assignments.length > 0 && (
          <p className="config-hint" id="location-roles-last-hint">
            A person always keeps at least one role here, so the last ticked box is locked. To take someone out, use Remove.
          </p>
        )}
      </section>
      <section aria-label="Assign a role">
        <h4 className="platform-section-title">Assign a person</h4>
        <div className="guest-access-form">
          <input aria-label="Person id" placeholder="person id, e.g. nate" value={personId} onChange={e => setPersonId(e.target.value)} />
          <select aria-label="Location" value={location} onChange={e => setLocation(e.target.value)}>
            {locationIds.map(id => <option key={id} value={id}>{id}</option>)}
          </select>
          {["primary", "maintenance"].map(role => (
            <label key={role}>
              <input type="checkbox" checked={newRoles[role]} onChange={e => setNewRoles({ ...newRoles, [role]: e.target.checked })} /> {role}
            </label>
          ))}
          <button className="btn-secondary" disabled={saving || !personId.trim() || chosen.length === 0}
            onClick={async () => {
              // Adds to what the person already holds there; it never takes a role away.
              const roles = [...new Set([...(existing ? existing.roles : []), ...chosen])];
              if (await save(personId.trim(), location, roles, sentence(personId.trim(), location, roles))) setPersonId("");
            }}>Assign</button>
        </div>
        <p className="config-hint">
          {existing
            ? `${existing.personId} already holds ${existing.roles.join(" and ")} at ${location}; the ticked roles are added to those.`
            : "The ticked roles are added to any the person already holds at that location."}
          {" "}Locations are the fixed cabin and home pair for now.
        </p>
      </section>
    </>
  );
}
