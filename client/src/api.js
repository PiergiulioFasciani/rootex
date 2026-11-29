// Thin wrapper over fetch for the RooTeX JSON API.

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function request(method, url, body, { raw = false } = {}) {
  const headers = { 'X-Rootex': '1' };
  if (body !== undefined && !raw) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, {
    method, headers, credentials: 'same-origin',
    body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
  });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/')) {
      const next = encodeURIComponent(location.pathname + location.search);
      history.pushState({}, '', `/login?next=${next}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
    // RooTeX always answers errors with JSON. Anything else came from something in
    // between (a tunnel, proxy or firewall), so say so instead of a bare status code.
    const message = data && data.error
      ? data.error
      : `Blocked before reaching RooTeX (HTTP ${res.status}). Check the tunnel or proxy in front of it.`;
    throw new ApiError(res.status, message);
  }
  return data;
}

export const api = {
  get: (url) => request('GET', url),
  post: (url, body = {}) => request('POST', url, body),
  patch: (url, body) => request('PATCH', url, body),
  put: (url, body) => request('PUT', url, body),
  del: (url) => request('DELETE', url),
  upload: (url, blob, method = 'PUT') => request(method, url, blob, { raw: true }),
};

export const session = { user: null };

export function wsUrl(path) {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`;
}
