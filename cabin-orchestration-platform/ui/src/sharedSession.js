// Rollback bridge. Never create the first cabinSharedSession. Once present,
// even an empty string is a format boundary. Never inspect retired keys then.
const key = "cabinSharedSession";
// Tab-private only. Never serialize any part of the viewer into this marker.
const intentKey = "cabinSignedOut";
function isBinding(value) {
  try {
    const pair = JSON.parse(value);
    return Array.isArray(pair) && pair.length === 2 && Number.isSafeInteger(pair[0]) &&
      pair[0] > 0 && text(pair[1]) && JSON.stringify(pair) === value;
  } catch { return false; }
}
const text = v => typeof v === "string" && v.trim().length > 0;

// Wire format and lock name must match W-247 S1.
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

const cabinKeys = ["cabinSessionToken", "cabinSessionExpiresAt", "cabinSessionEmail"];
const managedKeys = ["managedSessionToken", "managedSessionExpiresAt", "managedSessionEmail", "managedSessionRole"];

const legacyKeys = [...cabinKeys, ...managedKeys];

function readLegacy(keys, snapshot) {
  const [token, expiry, email, role] = keys.map(k => snapshot.get(k));
  return token && Number(expiry) > Date.now() ? { token, expiresAt: Number(expiry), email, role } : null;
}

function writeLegacy(value, mutate) {
  const target = value?.role ? managedKeys : cabinKeys;
  // A token makes its metadata usable on reload. Invalidate both before
  // staging fields so a quota failure cannot pair two different viewers.
  for (const [tokenKey] of [cabinKeys, managedKeys]) {
    if (!mutate(tokenKey, null)) return false;
  }
  const fields = [value?.expiresAt, value?.email, value?.role];
  for (const group of [cabinKeys, managedKeys]) {
    for (const [i, k] of group.slice(1).entries()) {
      if (!mutate(k, group === target ? fields[i] : null)) return false;
    }
  }
  return !value || mutate(target[0], value.token);
}

export function openSharedSession() {
  let raw, record, legacy, intent = null, problem = null, cabin = null, managed = null;
  const expired = [];
  function owns() {
    if (problem) return false;
    try {
      if (localStorage.getItem(key) === raw && (!legacy ||
          (legacyKeys.every(k => localStorage.getItem(k) === legacy.get(k)) && localStorage.getItem(key) === null))) return true;
      problem = "changed";
    } catch { problem = "unavailable"; }
    return false;
  }

  try {
    intent = sessionStorage.getItem(intentKey);
    raw = localStorage.getItem(key);
    if (raw === null) {
      legacy = new Map(legacyKeys.map(k => [k, localStorage.getItem(k)]));
      if (intent === null && owns()) {
        cabin = readLegacy(cabinKeys, legacy);
        managed = readLegacy(managedKeys, legacy);
        if (!cabin && legacy.get(cabinKeys[0])) expired.push(...cabinKeys);
        if (!managed && legacy.get(managedKeys[0])) expired.push(...managedKeys);
      }
    } else {
      try { record = JSON.parse(raw); } catch { /* malformed: stay signed out */ }
      if (intent === null && valid(record)) {
        if (record.cabin?.expiresAt > Date.now()) cabin = record.cabin;
        if (record.managed?.expiresAt > Date.now()) managed = record.managed;
      }
    }
  } catch {
    problem = "unavailable";
    cabin = managed = null;
  }

  // Use the tab's expected record, never a fresh lookup of another viewer.
  const binding = () => valid(record) ? JSON.stringify([record.rev, record.nonce]) : null;
  const interrupted = intent !== null;
  const retryLogout = interrupted && intent === binding() && !record.empty;
  const obsoleteIntent = interrupted && isBinding(intent) && valid(record) && !retryLogout;

  function beginLogout() {
    if (intent !== null || !owns()) return false;
    try {
      if (sessionStorage.getItem(intentKey) !== null) return false;
      const expected = binding() ?? "legacy";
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
            (!resume || binding() === expected)) return true;
        problem = "changed";
        return false;
      },
      accepted,
    });
  }

  // Advance only the field we just wrote. Re-reading a whole new snapshot here
  // could silently adopt another tab's replacement during an unlocked write.
  function mutate(k, value) {
    if (!owns()) return false;
    if (value == null) localStorage.removeItem(k);
    else localStorage.setItem(k, String(value));
    legacy.set(k, value == null ? null : String(value));
    return owns();
  }

  async function guarded(write) {
    if (problem) return false;
    try {
      return navigator.locks?.request ? await navigator.locks.request(key, write) : write();
    } catch { problem = "unavailable"; return false; }
  }

  // Expiry is observed during hydration, but cleanup is a guarded mutation.
  // A same-tab write before this runs also invalidates the cleanup request.
  const initialLegacy = new Map(legacy);
  function cleanupExpired() {
    if (!expired.length) return null;
    return guarded(() => {
      if (!legacyKeys.every(k => initialLegacy.get(k) === legacy.get(k))) return false;
      return expired.every(k => mutate(k, null));
    });
  }

  function replace(value, { current = () => true, accepted } = {}) {
    return guarded(() => {
      if (!current() || !owns()) return false;
      if (raw === null) {
        if (!writeLegacy(value, mutate)) return false;
      } else {
        // Corrupt input is only replaced by a guarded tombstone.
        if (value && !valid(record)) return false;
        const nonce = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
        const rev = Number.isSafeInteger(record?.rev) && record.rev > 0 && record.rev < Number.MAX_SAFE_INTEGER
          ? record.rev + 1 : 1;
        const next = { rev, nonce };
        if (!value) next.empty = true;
        else if ("role" in value) next.managed = value;
        else next.cabin = value;
        if (!valid(next)) return false;
        const bytes = JSON.stringify(next);
        // Without Web Locks, another writer can still win after readback.
        if (!owns()) return false;
        localStorage.setItem(key, bytes);
        raw = bytes;
        if (!owns()) return false;
        record = next;
      }
      accepted?.();
      return true;
    });
  }

  return {
    cabin, managed, owns, replace, cleanupExpired,
    interrupted, retryLogout, obsoleteIntent, beginLogout, finishIntent, commitLogout,
    // Only a tab that started without storage can use the memory-only path.
    // A later failure may have left a prior viewer on disk.
    startedUnavailable: problem === "unavailable",
    get problem() { return problem; },
    get legacy() { return raw === null && owns(); },
    get needsRecovery() { return !problem && raw !== null && !valid(record); },
  };
}
