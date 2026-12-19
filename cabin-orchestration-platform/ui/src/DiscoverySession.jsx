import React, { useEffect, useRef, useState } from "react";
import { CheckCircle, ExternalLink } from "lucide-react";
import { HaProductLookup } from "./HaProductLookup";

// Marks an error as carrying a real, server-supplied reason (e.g. the
// rate-limit guard's "try again in Ns") worth showing verbatim. Any other
// failure -- a bad HTTP status with no JSON body, a raw network rejection --
// stays generic; a raw fetch/TypeError message isn't fit to show a person.
class DiscoveryRunError extends Error {}

// Discovery matches carry typed suggestions. Only changed, editable settings can be applied.
function replacementChanges(device, match, lifecycle) {
  const changes = {};
  if (!match || !["AVAILABLE", "ASSIGNED"].includes(lifecycle)) return changes;
  if (match.suggestedName?.trim() && match.suggestedName !== device.name) changes.name = match.suggestedName;
  if (match.suggestedType && match.suggestedType !== device.type) changes.type = match.suggestedType;
  const current = new Set(device.attributes?.capabilities || []);
  const suggested = match.suggestedCapabilities;
  if (suggested?.length && (new Set(suggested).size !== current.size || suggested.some(cap => !current.has(cap)))) {
    changes.capabilities = suggested;
  }
  return changes;
}

export function DiscoverySession({ apiBase, lifecycle, device, mode, onClose, onApplied, onRefresh, auth }) {
  const doFetch = auth?.authedFetch || fetch;
  const [status, setStatus] = useState("loading"); // loading | ok | error
  const [errorMessage, setErrorMessage] = useState(null);
  const [result, setResult] = useState(null);
  const [matchIdx, setMatchIdx] = useState(0);
  const [selectedFields, setSelectedFields] = useState({});
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState(null);
  const [applyOk, setApplyOk] = useState(false);
  // Saved, but the hub could not record that this lookup was used: the dialog stays, and does not send it again.
  const [unrecorded, setUnrecorded] = useState(null);
  const receipt = useRef(null);

  useEffect(() => {
    let finished = false;
    let interval, timeout;
    // Clearing timers alone cannot stop an already outstanding poll.
    const finish = () => {
      finished = true;
      clearInterval(interval);
      clearTimeout(timeout);
    };
    const fail = message => {
      finish();
      setErrorMessage(message);
      setStatus("error");
    };
    const retry = "Could not verify this result. Close and start a new lookup.";

    const poll = () => {
      doFetch(`${apiBase}/api/devices/${device.deviceId}/discovery/latest`)
        .then(r => r.ok ? r.json() : Promise.reject())
        .then(body => {
          if (finished) return;
          if (body?.runId !== receipt.current || body.deviceId !== device.deviceId) return fail(retry);
          if (body.pending) return;
          finish();
          setResult(body);
          setStatus("ok");
          const top = body.matches?.[0];
          setSelectedFields({
            name: !!top?.suggestedName,
            type: false,
            capabilities: false,
            enabled: false,
          });
        })
        .catch(() => { /* transient error while polling -- keep retrying until the bounded timeout below */ });
    };

    doFetch(`${apiBase}/api/devices/${device.deviceId}/discovery/run`, { method: "POST" })
      .then(async response => {
        const body = await response.json().catch(() => ({}));
        if (body.error) throw new DiscoveryRunError(body.error);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (finished) return;
        if (typeof body.runId !== "string" || !body.runId.trim() || body.deviceId !== device.deviceId) {
          return fail(retry);
        }
        receipt.current = body.runId;
        poll();
        interval = setInterval(poll, 2000);
        timeout = setTimeout(() => fail(null), 25000);
      })
      // A rejected run (e.g. the rate-limit guard) must surface its own
      // message, not the generic timeout copy -- otherwise re-opening the
      // overlay within the cooldown window would silently show whatever
      // stale result /discovery/latest still has on file, with the person
      // never told why nothing new ran. Any other failure (bad HTTP status,
      // a raw network rejection) stays generic -- see DiscoveryRunError.
      .catch(error => {
        if (!finished) fail(error instanceof DiscoveryRunError ? error.message : null);
      });

    return finish;
  }, [device.deviceId, apiBase, mode]);

  const match = result?.matches?.[matchIdx];
  const toggleField = (field) => setSelectedFields(f => ({ ...f, [field]: !f[field] }));
  const replacing = mode === "replace";
  const changes = replacing ? replacementChanges(device, match, lifecycle) : {};
  const selectedChanges = Object.fromEntries(Object.entries(changes).filter(([key]) => selectedFields[key]));
  // Import accepts the candidate even when its name and disabled state stay unchanged.
  const nothingSelected = replacing && !Object.keys(selectedChanges).length;

  const apply = async () => {
    if (!match || nothingSelected || result.runId !== receipt.current || result.deviceId !== device.deviceId) return;
    setApplying(true);
    setApplyError(null);
    try {
      const fields = { ...selectedChanges };
      if (mode === "new") {
        if (selectedFields.name && match.suggestedName) fields.name = match.suggestedName;
        fields.enabled = !!selectedFields.enabled;
      }

      const response = await doFetch(`${apiBase}/api/devices/${device.deviceId}/discovery/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId: result.runId, mode, fields }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body.error) throw new Error(body.error || `HTTP ${response.status}`);
      if (body.receiptUnconfirmed) {
        const lead = body.changed ? "Changes saved." : "Nothing needed to change.";
        setUnrecorded(`${lead} We couldn\u2019t confirm the lookup history. Run a new lookup before applying again.`);
        onRefresh?.();
        return;
      }
      setApplyOk(true);
      onApplied();
    } catch (error) {
      setApplyError(error.message);
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal discovery-modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{mode === "replace" ? "Re-check device info" : "Recognize this device"}</h3>
          <button className="btn-ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>

        {status === "loading" && (
          <div className="discovery-status-pane">
            <p>Looking up {device.name}…</p>
            <p className="config-hint">
              Checking local discovery data{mode === "replace" ? " and comparing against the current configuration" : ""},
              plus an external lookup if one is configured on this deployment.
            </p>
          </div>
        )}

        {status === "error" && (
          <div className="discovery-status-pane">
            <p>{errorMessage || "The discovery service didn't respond in time."}</p>
            <button className="btn-secondary" onClick={onClose}>Close</button>
          </div>
        )}

        <HaProductLookup auth={auth} apiBase={apiBase} location={device.location} deviceId={device.deviceId} />

        {status === "ok" && match && (
          <div className="discovery-result">
            {result.matches.length > 1 && (
              <div className="discovery-match-tabs">
                {result.matches.map((m, i) => (
                  <button key={i} className={`btn-ghost ${i === matchIdx ? "btn-ghost-active" : ""}`} onClick={() => {
                    if (replacing && i !== matchIdx) {
                      setSelectedFields({});
                      setApplyError(null);
                    }
                    setMatchIdx(i);
                  }}>
                    Match {i + 1} ({m.confidence})
                  </button>
                ))}
              </div>
            )}

            <span className={`candidate-badge lifecycle-${match.confidence}`}>{match.confidence} confidence</span>
            <p className="discovery-summary">{match.summary}</p>

            {mode === "replace" && <p className="config-hint">
              {Object.keys(changes).length
                ? "Check a field to replace its current value with what was found below. Nothing changes until you click Replace."
                : "This match has no settings you can replace."}
            </p>}

            <div className="discovery-fields">
              {match.suggestedName && (
                <label className="discovery-field-row">
                  <input type="checkbox" disabled={replacing && !changes.name} checked={replacing ? !!selectedChanges.name : !!selectedFields.name} onChange={() => toggleField("name")} />
                  <span className="discovery-field-label">Name</span>
                  {mode === "replace" && <span className="discovery-field-current">{device.name} →</span>}
                  <span className="discovery-field-value">{match.suggestedName}</span>
                </label>
              )}
              {mode === "replace" && match.suggestedType && (
                <label className="discovery-field-row">
                  <input type="checkbox" disabled={replacing && !changes.type} checked={!!selectedChanges.type} onChange={() => toggleField("type")} />
                  <span className="discovery-field-label">Type</span>
                  <span className="discovery-field-current">{device.type} →</span>
                  <span className="discovery-field-value">{match.suggestedType}</span>
                </label>
              )}
              {mode === "replace" && (match.suggestedCapabilities || []).length > 0 && (
                <label className="discovery-field-row">
                  <input type="checkbox" disabled={replacing && !changes.capabilities} checked={!!selectedChanges.capabilities} onChange={() => toggleField("capabilities")} />
                  <span className="discovery-field-label">Capabilities</span>
                  <span className="discovery-field-value">{match.suggestedCapabilities.join(", ")}</span>
                </label>
              )}
              {mode === "new" && (
                <label className="discovery-field-row">
                  <input type="checkbox" checked={!!selectedFields.enabled} onChange={() => toggleField("enabled")} />
                  <span className="discovery-field-label">Enable immediately</span>
                </label>
              )}
            </div>

            {mode === "new" && (match.suggestedType || (match.suggestedCapabilities || []).length > 0) && (
              <p className="config-hint">
                Import keeps this device's current type and capabilities. Suggested:{" "}
                {[match.suggestedType, (match.suggestedCapabilities || []).join(", ")].filter(Boolean).join("; ")}.
                {" "}To change them, import first, then use Re-check device info under Change.
              </p>
            )}

            <div className="dm-why-card">
              <strong>Setup / install info{match.installGuide.mode !== "linkonly" ? ` (${match.installGuide.mode})` : ""}</strong>
              <span>{match.installGuide.content}</span>
            </div>

            {match.sources.length > 0 ? (
              <div className="discovery-sources">
                <strong>Sources</strong>
                {match.sources.map((s, i) => (
                  <a key={i} href={s.url} target="_blank" rel="noreferrer" className="discovery-source-link">
                    {s.title || s.url} <ExternalLink size={11}/>
                  </a>
                ))}
              </div>
            ) : (
              <p className="config-hint">No external sources were found for this match — treat the summary above as unverified.</p>
            )}

            {applyError && <p className="action-result action-error">Not applied: {applyError}</p>}
            {applyOk && <p className="action-result action-ok"><CheckCircle size={13}/> Applied.</p>}
            {unrecorded && <p className="action-result action-error" role="alert">{unrecorded}</p>}

            <div className="modal-actions">
              <button className="btn-ghost" onClick={onClose}>Close</button>
              <button className="btn-primary" onClick={apply} disabled={applying || applyOk || !!unrecorded || nothingSelected}>
                {applying ? "Applying…" : mode === "replace" ? "Replace device settings with new definitions" : "Import this device"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
