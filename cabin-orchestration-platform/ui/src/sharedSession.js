// The JSON value is the only authoritative shared state, even when empty.
// Google credentials and the binding to a particular revision stay tab-private.
export const sessionKey = "cabinSharedSession";
const legacyKeys = ["cabinSessionToken", "cabinSessionExpiresAt", "cabinSessionEmail",
  "managedSessionToken", "managedSessionExpiresAt", "managedSessionEmail", "managedSessionRole"];
const readLegacy = () => legacyKeys.map(key => localStorage.getItem(key));
const binding = record => record?.nonce ? JSON.stringify([record.rev, record.nonce]) : null;
const text = value => typeof value === "string" && value.trim().length > 0;

function valid(record) {
  if (!Number.isSafeInteger(record?.rev) || record.rev < 1 || !text(record.nonce) ||
      Object.keys(record).length !== 3) return false;
  if (record.empty === true) return true;
  const s = record.cabin ?? record.managed;
  return text(s?.token) && Number.isSafeInteger(s.expiresAt) && s.expiresAt > 0 &&
    (s.email === null || text(s.email)) &&
    (record.cabin ? Object.keys(s).length === 3 :
      Object.keys(s).length === 4 && ["VIEWER", "HOUSEHOLD_MEMBER"].includes(s.role));
}

function initial() {
  const raw = localStorage.getItem(sessionKey);
  if (raw !== null) {
    let record;
    try { record = JSON.parse(raw); } catch { /* recover from truncated JSON below */ }
    if (valid(record)) return { raw, record };
    // The authoritative key exists. Legacy fields are cleanup candidates only.
    // Compare the original bytes again under the write guard before repairing.
    const rev = Number.isSafeInteger(record?.rev) && record.rev > 0 &&
      record.rev < Number.MAX_SAFE_INTEGER ? record.rev : 0;
    return { raw, record: { rev }, legacy: readLegacy(), recover: true };
  }
  const legacy = readLegacy();
  const [cabin, ce, , managed, me] = legacy;
  // Neither legacy identity is authoritative when both credentials are present.
  const recover = Boolean(cabin && managed);
  // Old keys had no binding. Never attach an independently written display
  // identity or write role to a token. A fresh managed sign-in restores its role.
  const record = { rev: 0 };
  if (!recover && (cabin || managed)) {
    const session = { token: cabin || managed, email: null, expiresAt: Number(cabin ? ce : me) };
    if (managed) record.managed = { ...session, role: "VIEWER" };
    else record.cabin = session;
  }
  const seen = { raw, record, legacy, recover };
  if (!unchanged(seen)) throw new Error("Legacy session changed");
  return seen;
}

function unchanged(seen) {
  if (seen.legacy && !readLegacy().every((v, i) => v === seen.legacy[i])) return false;
  return localStorage.getItem(sessionKey) === seen.raw;
}

function cleanupLegacy(legacy) {
  // Only after a successful readback. A previous client cannot read the new
  // format. Rollback requires closing old tabs and signing in again.
  if (!legacy?.some(v => v !== null)) return;
  for (const [i, key] of legacyKeys.entries()) {
    if (legacy[i] !== null && localStorage.getItem(key) === legacy[i]) localStorage.removeItem(key);
  }
}

export function openSharedSession() {
  let seen, problem = null;
  try { seen = initial(); } catch { problem = "unavailable"; }
  const stored = seen?.record;
  const payload = stored?.cabin ?? stored?.managed;
  const expired = payload && !(Number.isSafeInteger(payload.expiresAt) && payload.expiresAt > Date.now());
  const session = expired ? null : (payload ?? null);
  const needsInit = seen?.recover || expired || seen?.legacy?.some(v => v !== null);
  const fail = reason => { problem = reason; return false; };

  // Never adopt a different record into this running tab, even for the same email.
  function owns() {
    if (problem) return false;
    try { return unchanged(seen) || fail("changed"); }
    catch { return fail("unavailable"); }
  }

  async function replace(value, { current = () => true, accepted } = {}) {
    if (problem) return false;
    function write() {
      if (problem || (seen.recover && value) || !current()) return false;
      const nonce = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
      const next = { rev: seen.record.rev + 1, nonce };
      if (!value) next.empty = true;
      else if ("role" in value) next.managed = value;
      else next.cabin = value;
      if (!valid(next)) return fail("unavailable");
      const raw = JSON.stringify(next);
      if (!owns()) return false;
      localStorage.setItem(sessionKey, raw);
      // Exact readback includes rev and nonce. Without Web Locks a concurrent
      // writer can still replace the whole value after this check.
      if (localStorage.getItem(sessionKey) !== raw) return fail("changed");
      const previous = seen;
      seen = { raw, record: next };
      cleanupLegacy(previous.legacy);
      accepted?.(binding(next));
      return true;
    }
    try {
      return navigator.locks?.request ? await navigator.locks.request(sessionKey, write) : write();
    } catch { return fail("unavailable"); }
  }

  return {
    session, managed: Boolean(session && stored.managed),
    get problem() { return problem; },
    get needsRecovery() { return Boolean(seen?.recover); },
    get id() { return binding(seen?.record); },
    owns, replace,
    initialize: () => needsInit && seen.record === stored ? replace(session, { current: () => seen.record === stored }) : null,
  };
}
