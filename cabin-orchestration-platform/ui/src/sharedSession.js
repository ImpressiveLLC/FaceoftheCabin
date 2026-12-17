// The JSON value is the only authoritative shared state, even when empty.
// Google credentials and the binding to a particular revision stay tab-private.
export const sessionKey = "cabinSharedSession";
const legacyKeys = ["cabinSessionToken", "cabinSessionExpiresAt", "cabinSessionEmail",
  "managedSessionToken", "managedSessionExpiresAt", "managedSessionEmail", "managedSessionRole"];
const readLegacy = () => legacyKeys.map(key => localStorage.getItem(key));
const binding = record => record?.nonce ? JSON.stringify([record.rev, record.nonce]) : null;
const text = value => typeof value === "string" && value.trim().length > 0;

// Tab-private only. Never serialize any part of the viewer into this marker.
const intentKey = "cabinSignedOut";
function isBinding(value) {
  try {
    const pair = JSON.parse(value);
    return Array.isArray(pair) && pair.length === 2 && Number.isSafeInteger(pair[0]) &&
      pair[0] > 0 && text(pair[1]) && JSON.stringify(pair) === value;
  } catch { return false; }
}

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

function initial(suppressed) {
  const raw = localStorage.getItem(sessionKey);
  if (raw !== null) {
    let record;
    try { record = JSON.parse(raw); } catch { /* recover from truncated JSON below */ }
    // Fresh link responses require email. The earlier S1 candidate projected
    // unbound managed tokens as email-less VIEWERs without limiting the bearer.
    if (valid(record)) return { raw, record, managedLoginRequired: record.managed?.email === null };
    // The authoritative key exists. Legacy fields are cleanup candidates only.
    // Compare the original bytes again under the write guard before repairing.
    const rev = Number.isSafeInteger(record?.rev) && record.rev > 0 &&
      record.rev < Number.MAX_SAFE_INTEGER ? record.rev : 0;
    return { raw, record: { rev }, legacy: readLegacy(), recover: true };
  }
  const legacy = readLegacy();
  const [cabin, ce, , managed] = legacy;
  // Neither legacy identity is authoritative when both credentials are present.
  const recover = Boolean(cabin && managed);
  // The server authorizes a managed token by its stored account role. No
  // legacy field proves that binding. Never offer the token, even while a
  // lock is pending or when the guarded tombstone cannot be persisted.
  const record = { rev: 0 };
  // With pending intent keep the comparison snapshot only, never a candidate session.
  if (!suppressed && !recover && text(cabin)) {
    record.cabin = { token: cabin, email: null, expiresAt: Number(ce) };
  }
  const seen = { raw, record, legacy, recover, managedLoginRequired: !!managed && !recover };
  return unchanged(seen) ? seen : null;
}

function unchanged(seen) {
  if (seen.legacy && !readLegacy().every((v, i) => v === seen.legacy[i])) return false;
  return localStorage.getItem(sessionKey) === seen.raw;
}

export function openSharedSession() {
  let seen, intent = null, problem = null, cancelInit = false;
  try {
    // Read the tab's intent before interpreting any old credentials. A legacy
    // sentinel grants no permission to migrate, expire, revoke or clear.
    intent = sessionStorage.getItem(intentKey);
    seen = initial(intent !== null);
    if (!seen) problem = "changed";
  } catch { problem = "unavailable"; }

  const interrupted = intent !== null;
  const stored = seen?.record;
  const retryLogout = interrupted && intent === binding(stored) && !stored?.empty;
  const obsoleteIntent = interrupted && isBinding(intent) && valid(stored) && !retryLogout;
  const payload = stored?.cabin ?? stored?.managed;
  const expired = payload && !(Number.isSafeInteger(payload.expiresAt) && payload.expiresAt > Date.now());
  const managedLoginRequired = !!seen?.managedLoginRequired;
  const session = interrupted || expired || managedLoginRequired ? null : (payload ?? null);
  const needsInit = !interrupted && (managedLoginRequired || seen?.recover || expired ||
    seen?.legacy?.some(v => v !== null));
  const fail = reason => { problem = reason; return false; };

  function beginLogout() {
    cancelInit = true;
    if (intent !== null || !owns()) return false;
    try {
      if (sessionStorage.getItem(intentKey) !== null) return false;
      const expected = binding(seen.record) ?? "legacy";
      sessionStorage.setItem(intentKey, expected);
      if (sessionStorage.getItem(intentKey) !== expected) return false;
      intent = expected;
      return true;
    } catch { return false; }
  }

  // A late completion must not remove a newer intent in this tab.
  function finishIntent() {
    if (intent === null) return true;
    try {
      if (sessionStorage.getItem(intentKey) !== intent) return false;
      sessionStorage.removeItem(intentKey);
      if (sessionStorage.getItem(intentKey) !== null) return false;
      intent = null;
      return true;
    } catch { return false; }
  }

  function commitLogout({ resume, protectedReload, accepted }) {
    const expected = intent;
    // A legacy sentinel can suppress a reload but can never authorize a clear.
    // Only the original writer has the seven-field snapshot for that operation.
    if (resume && (!retryLogout || expected === null)) return false;
    if (!resume && !protectedReload && expected !== null) return false;
    return replace(null, {
      current() {
        // Storage denied on the original click: still try the guarded clear.
        if (expected === null) return true;
        if (intent === expected && sessionStorage.getItem(intentKey) === expected &&
            (!resume || binding(seen.record) === expected)) return true;
        problem = "changed";
        return false;
      },
      accepted,
    });
  }

  // Never adopt a different record into this running tab, even for the same email.
  function owns() {
    if (problem) return false;
    try { return unchanged(seen) || fail("changed"); }
    catch { return fail("unavailable"); }
  }

  // Retire only the exact seven-field snapshot after verified publication.
  // Tokens go first. A new legacy writer stops cleanup, never gets adopted.
  function cleanupLegacy(legacy) {
    for (const i of [0, 3, 1, 2, 4, 5, 6]) {
      if (legacy[i] === null) continue;
      if (!owns() || !readLegacy().every((v, j) => v === legacy[j])) return;
      localStorage.removeItem(legacyKeys[i]);
      if (localStorage.getItem(legacyKeys[i]) !== null) {
        fail("unavailable");
        return;
      }
      legacy[i] = null;
    }
  }

  async function replace(value, { current = () => true, accepted } = {}) {
    if (problem) return false;
    function write() {
      if (problem || (seen.recover && value) || !current()) return false;
      const nonce = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
      const next = { rev: seen.record.rev < Number.MAX_SAFE_INTEGER ? seen.record.rev + 1 : 1, nonce };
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
      if (previous.legacy?.some(v => v !== null)) {
        cleanupLegacy(previous.legacy);
        if (!owns()) return false;
      }
      accepted?.(binding(next));
      return true;
    }
    try {
      return navigator.locks?.request ? await navigator.locks.request(sessionKey, write) : write();
    } catch { return fail("unavailable"); }
  }

  function initialize() {
    if (!needsInit || cancelInit || seen.record !== stored) return null;
    return replace(session, {
      current() {
        if (cancelInit || seen.record !== stored) return false;
        return sessionStorage.getItem(intentKey) === null || fail("changed");
      },
    });
  }

  return {
    interrupted, retryLogout, obsoleteIntent, beginLogout, finishIntent, commitLogout,
    startedUnavailable: problem === "unavailable",
    session, managedLoginRequired, managed: Boolean(session && stored.managed),
    get problem() { return problem; },
    get needsRecovery() { return Boolean(seen?.recover); },
    get id() { return binding(seen?.record); },
    owns, replace,
    initialize,
  };
}
