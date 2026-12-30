const TOKEN_KEY = 'kaleido.token';

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

// The auth context listens for these: a dead session signs the user out, and
// password_change_required sends them to the change-password screen.
const sessionHandlers = { unauthorized: () => {}, passwordChangeRequired: () => {} };
export function setSessionHandlers(handlers) {
  Object.assign(sessionHandlers, handlers);
}

/**
 * An error from the API, carrying what is needed to trace it: the HTTP
 * status, the stable machine-readable code and, when the server sends one,
 * the request id that appears in the server's logs.
 */
export class ApiError extends Error {
  constructor(status, body, requestId = null) {
    super(
      body?.error?.message ??
        (status === 0 ? 'Could not reach the server. Check your connection and try again.' : `Request failed (${status})`),
    );
    this.name = 'ApiError';
    this.status = status;
    this.code = body?.error?.code ?? (status === 0 ? 'network_error' : 'error');
    this.details = body?.error?.details;
    this.requestId = body?.error?.requestId ?? requestId;
  }
}

async function send(path, { method = 'GET', body, file, accept = 'application/json', headers: extra = {} } = {}) {
  // Extra headers (such as Idempotency-Key) can't replace the token or Accept.
  const headers = { ...extra, Accept: accept };
  const token = tokenStore.get();
  if (token) headers.Authorization = `Bearer ${token}`;

  let payload;
  if (file) {
    payload = file;
    headers['Content-Type'] = file.type;
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers['Content-Type'] = 'application/json';
  }

  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: payload });
  } catch {
    throw new ApiError(0, null);
  }

  if (!res.ok) {
    const data = await res.json().catch(() => null);
    const error = new ApiError(res.status, data, res.headers.get('x-request-id'));
    if (res.status === 401 && token) sessionHandlers.unauthorized();
    if (error.code === 'password_change_required') sessionHandlers.passwordChangeRequired();
    throw error;
  }
  return res;
}

/**
 * JSON in, JSON out. `file` sends a File or Blob as the raw body, with its
 * own type; `headers` adds request headers.
 */
export async function api(path, options) {
  const res = await send(path, options);
  return res.status === 204 ? null : res.json();
}

/** A signed-in download, such as a poster image, as a Blob. */
export async function apiBlob(path) {
  const res = await send(path, { accept: '*/*' });
  return res.blob();
}
