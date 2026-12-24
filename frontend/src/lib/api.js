const KEY_NAME = 'pva-sarvam-key';

export const readKey = () => { try { return localStorage.getItem(KEY_NAME) || ''; } catch { return ''; } };
export function writeKey(value) {
  if (value) localStorage.setItem(KEY_NAME, value);
  else localStorage.removeItem(KEY_NAME);
}

export async function api(path, body, method) {
  const headers = { 'content-type': 'application/json' };
  const key = readKey();
  if (key) headers['x-sarvam-key'] = key;
  const r = await fetch(path, { method: method || (body ? 'POST' : 'GET'), headers, body: body ? JSON.stringify(body) : undefined });
  if (!(r.headers.get('content-type') || '').includes('json')) throw new Error('The server is not answering.');
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Request failed');
  return data;
}
