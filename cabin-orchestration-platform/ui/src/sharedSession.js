// Rollback bridge. Never create the first cabinSharedSession. Once present,
// even an empty string is a format boundary. Never inspect retired keys then.
const key = "cabinSharedSession";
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

function readLegacy(keys) {
  const [token, expiry, email, role] = keys.map(k => localStorage.getItem(k));
  if (!token) return null;
  if (!(Number(expiry) > Date.now())) {
    for (const k of keys) {
      if (localStorage.getItem(key) !== null) return null;
      localStorage.removeItem(k);
    }
    return null;
  }
  return { token, expiresAt: Number(expiry), email, role };
}

function writeLegacy(value, owns) {
  const target = value?.role ? managedKeys : cabinKeys;
  // A token makes its metadata usable on reload. Invalidate both before
  // staging fields so a quota failure cannot pair two different viewers.
  for (const [tokenKey] of [cabinKeys, managedKeys]) {
    if (!owns()) return false;
    localStorage.removeItem(tokenKey);
  }
  const fields = [value?.expiresAt, value?.email, value?.role];
  for (const group of [cabinKeys, managedKeys]) {
    for (const [i, k] of group.slice(1).entries()) {
      if (!owns()) return false;
      if (group === target && fields[i] != null) localStorage.setItem(k, String(fields[i]));
      else localStorage.removeItem(k);
    }
  }
  if (value) {
    if (!owns()) return false;
    localStorage.setItem(target[0], value.token);
  }
  return owns();
}

export function openSharedSession() {
  let raw, record, problem = null, cabin = null, managed = null;
  function owns() {
    if (problem) return false;
    try {
      if (localStorage.getItem(key) === raw) return true;
      problem = "changed";
    } catch { problem = "unavailable"; }
    return false;
  }

  try {
    raw = localStorage.getItem(key);
    if (raw === null) {
      cabin = readLegacy(cabinKeys);
      if (owns()) managed = readLegacy(managedKeys);
      if (!owns()) cabin = managed = null;
    } else {
      try { record = JSON.parse(raw); } catch { /* malformed: stay signed out */ }
      if (valid(record)) {
        if (record.cabin?.expiresAt > Date.now()) cabin = record.cabin;
        if (record.managed?.expiresAt > Date.now()) managed = record.managed;
      }
    }
  } catch {
    problem = "unavailable";
    cabin = managed = null;
  }

  async function replace(value, { current = () => true, accepted } = {}) {
    function write() {
      if (!current() || !owns()) return false;
      if (raw === null) {
        if (!writeLegacy(value, owns)) return false;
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
    }
    if (problem) return false;
    try {
      return navigator.locks?.request ? await navigator.locks.request(key, write) : write();
    } catch { problem = "unavailable"; return false; }
  }

  return {
    cabin, managed, owns, replace,
    get problem() { return problem; },
    get legacy() { return raw === null && owns(); },
    get needsRecovery() { return !problem && raw !== null && !valid(record); },
  };
}
