const TOKEN = 'krik.token';
// Storage can be blocked (private windows), so every access is guarded.
export const storage = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* full or blocked */ } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* blocked */ } },
};
let token = storage.get(TOKEN);
export const setToken = (value) => { token = value; if (value) storage.set(TOKEN, value); else storage.remove(TOKEN); };
export const hasToken = () => Boolean(token);

export class ApiError extends Error {}

export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw Object.assign(new ApiError('No connection. Check your network and try again.'), { code: 'offline' });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    throw Object.assign(new ApiError(data?.error?.message ?? 'The server is not responding. Try again shortly.'), { status: res.status, code: data?.error?.code });
  }
  return data;
}
