import React, { useCallback, useEffect, useState } from "react";

// Tier 2 managed users (WSJF #3, D12) -- admin CRUD for a household
// member/collaborator without a Google account, who signs in via a
// one-time emailed magic link (see MagicLinkLanding) instead. Structurally
// mirrors GuestAccessCard just above (list + create form + per-row action),
// but the lifecycle here is standing enrollment rather than a share link:
// deactivate/reactivate instead of revoke (matching this project's
// non-destructive-by-default convention -- ManagedUser's own doc), and an
// explicit "Invite" action that (re-)sends the magic link on demand rather
// than showing a one-time secret at creation time -- creating a managed
// user and inviting them are deliberately separate steps here, since an
// admin may want to fix a typo'd email before the first email ever sends.
const MANAGED_USER_ROLE_OPTIONS = [
  ["VIEWER", "Viewer (read-only)"],
  ["HOUSEHOLD_MEMBER", "Household member (read/write)"],
];

export function ManagedUsersCard({ auth, apiBase }) {
  const [users, setUsers] = useState([]);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("VIEWER");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState(null);
  const [actionResult, setActionResult] = useState(null);
  const [forbidden, setForbidden] = useState(false);
  const doFetch = auth?.authedFetch || fetch;

  const refresh = useCallback(() => {
    doFetch(`${apiBase}/api/managed-users`)
      .then(r => { if (r.status === 403) setForbidden(true); return r.ok ? r.json() : []; })
      .then(body => setUsers(Array.isArray(body) ? body : []))
      .catch(() => {});
  }, [doFetch, apiBase]);

  useEffect(() => { refresh(); }, [refresh]);

  const create = async () => {
    if (!email.trim() || !name.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const response = await doFetch(`${apiBase}/api/managed-users`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), name: name.trim(), role }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || body.error || `HTTP ${response.status}`);
      setEmail("");
      setName("");
      setRole("VIEWER");
      refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  };

  const setActive = async (id, active) => {
    await doFetch(`${apiBase}/api/managed-users/${id}/${active ? "reactivate" : "deactivate"}`, { method: "POST" });
    refresh();
  };

  // A sign-in link to copy and hand over, like a guest link: no email, so it works without the email service.
  const [signInLink, setSignInLink] = useState(null);
  const [copied, setCopied] = useState(null); // "ok" | "blocked" after pressing Copy on the link above
  // A plain http address has no clipboard (navigator.clipboard is undefined there), so a failure says how to copy by hand.
  const copyToClipboard = async (text) => {
    try { await navigator.clipboard.writeText(text); setCopied("ok"); } catch { setCopied("blocked"); }
  };
  const copyLink = async (id) => {
    setActionResult(null);
    setSignInLink(null);
    setCopied(null);
    try {
      const response = await doFetch(`${apiBase}/api/managed-users/${id}/sign-in-link`, { method: "POST" });
      const body = await response.json().catch(() => ({}));
      if (body.url) setSignInLink({ id, url: body.url, minutes: body.expiresInMinutes || 30 });
      else setActionResult({ id, ok: false, message: body.error || "Could not create a link." });
    } catch {
      setActionResult({ id, ok: false, message: "Could not create a link." });
    }
  };

  const invite = async (id) => {
    setActionResult(null);
    // The endpoint answers 200 with {error} for refusals and mail failures, so only an explicit {sent: true} is a success.
    let response = null;
    let body = null;
    try {
      response = await doFetch(`${apiBase}/api/managed-users/${id}/invite`, { method: "POST" });
      body = await response.json();
    } catch { /* no response or no JSON: reported below as unconfirmed */ }
    // An error key of any value rules out success; only one with readable text is shown as is.
    const error = body?.error;
    if (typeof error === "string" && error.trim()) setActionResult({ id, ok: false, message: error });
    else if (error === undefined && response?.ok && body?.sent === true) setActionResult({ id, ok: true, message: "Invite sent." });
    else setActionResult({ id, ok: false, message: "Could not confirm that the invite was sent." });
  };

  if (forbidden) return <p className="config-hint">Only an administrator can manage these accounts.</p>;

  return (
    <>
      <p className="config-desc">Standing access for a household member or collaborator without a Google account — passwordless, via a sign-in link you can copy and hand over, or have emailed.</p>
      <div className="guest-access-form">
        <input value={email} placeholder="Email address"
          onChange={e => setEmail(e.target.value)} />
        <input value={name} placeholder="Name"
          onChange={e => setName(e.target.value)} />
        <select value={role} onChange={e => setRole(e.target.value)}>
          {MANAGED_USER_ROLE_OPTIONS.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select>
        <button className="btn-primary" onClick={create} disabled={creating || !email.trim() || !name.trim()}>
          {creating ? "Adding…" : "Add managed user"}
        </button>
        {error && <p className="action-result action-error">Not added: {error}</p>}
      </div>

      <div className="guest-access-list">
        {users.length === 0 && <p className="config-hint">No managed users yet.</p>}
        {users.map(u => (
          <div key={u.id} className={`guest-access-row ${!u.active ? "guest-access-revoked" : ""}`}>
            <div>
              <strong>{u.name}</strong>
              <span className="config-hint">
                {u.email} · {MANAGED_USER_ROLE_OPTIONS.find(([k]) => k === u.role)?.[1] || u.role}
                {!u.active && " · deactivated"}
              </span>
              {actionResult?.id === u.id && (
                <p className={`action-result ${actionResult.ok ? "" : "action-error"}`}>{actionResult.message}</p>
              )}
              {signInLink?.id === u.id && (
                <div className="guest-access-new-link">
                  <strong>Sign-in link for {u.name}: copy it now. Anyone who holds it can sign in as {u.name} until it is used once or expires in {signInLink.minutes} minutes. It will not be shown again:</strong>
                  <code style={{ userSelect: "all" }}>{signInLink.url}</code>
                  <button className="btn-ghost" onClick={() => copyToClipboard(signInLink.url)}>Copy</button>
                  {copied === "ok" && <span role="status" className="action-result">Copied.</span>}
                  {copied === "blocked" && <span role="status" className="action-result action-error">Copy was blocked by the browser (a plain http address does this). Select the link above and copy it by hand.</span>}
                </div>
              )}
            </div>
            <div className="managed-users-row-actions">
              {u.active && <button className="btn-secondary" onClick={() => copyLink(u.id)}>Copy sign-in link</button>}
              {u.active && <button className="btn-ghost" onClick={() => invite(u.id)}>Invite</button>}
              {u.active
                ? <button className="btn-danger" onClick={() => setActive(u.id, false)}>Deactivate</button>
                : <button className="btn-secondary" onClick={() => setActive(u.id, true)}>Reactivate</button>}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
