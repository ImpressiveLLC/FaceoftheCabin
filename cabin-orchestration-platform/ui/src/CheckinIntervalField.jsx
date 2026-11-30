// W-181: how often this device is expected to report, and where that number comes from. A signed-in editor may
// declare it. A declaration decides how long a reading may be called current; it never changes when the device
// is called late.
import React, { useCallback, useEffect, useState } from "react";

const SOURCE_WORDS = {
  declared: "set by a person",
  adapter: "stated by the device's adapter",
  catalog_default: "built-in default, which does not prove a reading is current",
  unknown: "not known",
};

export function intervalSentence(detail) {
  if (!detail?.source) return "Report interval not available.";
  const minutes = detail.freshnessMinutes;
  return Number.isFinite(minutes)
    ? `Readings count as current for ${minutes} min (${SOURCE_WORDS[detail.source] || detail.source}).`
    : `No stated report interval: ${SOURCE_WORDS[detail.source] || detail.source}.`;
}

// Closed until asked for: opening a device must not add a request.
export default function CheckinIntervalField({ device, apiBase, authedFetch, signedIn }) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const doFetch = authedFetch || fetch;
  const url = `${apiBase}/api/devices/${encodeURIComponent(device.deviceId)}/checkin-interval`;

  const load = useCallback(() => (authedFetch || fetch)(`${apiBase}/api/devices/checkin-details`)
    .then((r) => (r.ok ? r.json() : null))
    .then((all) => setDetail(all?.[device.deviceId] || null))
    .catch(() => setDetail(null)), [apiBase, authedFetch, device.deviceId]);

  useEffect(() => { if (open) load(); }, [open, load]);

  const send = async (options, done) => {
    setBusy(true);
    setMessage(null);
    try {
      const response = await doFetch(url, options);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || body.message || `HTTP ${response.status}`);
      setDetail((previous) => ({ ...previous, freshnessMinutes: undefined, ...body }));
      setDraft("");
      setMessage({ ok: true, text: done });
    } catch (error) {
      setMessage({ ok: false, text: `Not saved: ${error.message}` });
    } finally {
      setBusy(false);
    }
  };

  const minutes = Number(draft);
  const valid = /^\d+$/.test(draft.trim()) && minutes >= 1 && minutes <= 10080;

  if (!open) {
    return (
      <div className="dm-checkin-interval">
        <button type="button" className="btn-ghost" onClick={() => setOpen(true)}>Expected report interval</button>
      </div>
    );
  }

  return (
    <div className="dm-checkin-interval">
      <label>Expected report interval (minutes)
        {signedIn && (
          <input value={draft} inputMode="numeric" placeholder="1 to 10080"
            onChange={(e) => { setDraft(e.target.value); setMessage(null); }}/>
        )}
      </label>
      <p className="config-hint">{intervalSentence(detail)}</p>
      {signedIn && (
        <div className="modal-actions">
          {message && <span className={message.ok ? "save-ok" : "action-result action-error"}>{message.text}</span>}
          {detail?.source === "declared" && (
            <button type="button" className="btn-ghost" disabled={busy}
              onClick={() => send({ method: "DELETE" }, "Cleared")}>Clear interval</button>
          )}
          <button type="button" className="btn-secondary" disabled={busy || !valid}
            onClick={() => send({
              method: "PUT", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ minutes }),
            }, "Saved")}>Set interval</button>
        </div>
      )}
    </div>
  );
}
