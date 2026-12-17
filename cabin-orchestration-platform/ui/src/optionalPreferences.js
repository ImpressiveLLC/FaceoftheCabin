// Display preferences only. Credential persistence must surface failures.
export function readPreference(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function savePreference(key, value) {
  try { localStorage.setItem(key, value); } catch { /* retain this view's state */ }
}
