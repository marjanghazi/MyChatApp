const STORAGE_KEY = 'pqc_auth_user';

// Bearer credentials use tab-scoped sessionStorage. This limits their lifetime
// across browser restarts, although same-origin JavaScript can still read them
// while the tab remains open.
export function readAuthSession() {
  try {
    const current = sessionStorage.getItem(STORAGE_KEY);
    if (current) return JSON.parse(current);
    const legacy = localStorage.getItem(STORAGE_KEY);
    if (!legacy) return null;
    const parsed = JSON.parse(legacy);
    sessionStorage.setItem(STORAGE_KEY, legacy);
    localStorage.removeItem(STORAGE_KEY);
    return parsed;
  } catch {
    return null;
  }
}

export function writeAuthSession(user) {
  try {
    if (user) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(user));
    else sessionStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    if (user) throw new Error('Unable to store this tab session. Check browser storage settings.');
  }
}

export function clearAuthSession() {
  try { sessionStorage.removeItem(STORAGE_KEY); } catch {}
  try { localStorage.removeItem(STORAGE_KEY); } catch {}
}
