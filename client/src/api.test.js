import { describe, expect, it, vi } from 'vitest';
import { api, setSessionHandlers, tokenStore } from './api.js';
import { apiError, fakeApi, reply } from './test/fake-api.jsx';

describe('api client', () => {
  it('keeps the code, message and request id of an API error', async () => {
    fakeApi({
      'POST /api/events/:id/slots/:slotId/register': () =>
        apiError(409, 'slot_full', 'This slot is full.', { requestId: 'req-123' }),
    });

    const error = await api('/events/e1/slots/s1/register', { method: 'POST' }).catch((err) => err);

    expect(error).toMatchObject({ status: 409, code: 'slot_full', message: 'This slot is full.', requestId: 'req-123' });
  });

  it('takes the request id from the response header when the body has none', async () => {
    fakeApi({ 'GET /api/events': () => reply(502, undefined, { 'x-request-id': 'req-from-header' }) });

    const error = await api('/events').catch((err) => err);

    expect(error).toMatchObject({ status: 502, code: 'error', requestId: 'req-from-header' });
  });

  it('turns a dropped connection into a network_error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    const error = await api('/events').catch((err) => err);

    expect(error).toMatchObject({ status: 0, code: 'network_error' });
    expect(error.message).toMatch(/could not reach the server/i);
  });

  it('sends the token and reports a dead session once', async () => {
    tokenStore.set('old-token');
    const unauthorized = vi.fn();
    setSessionHandlers({ unauthorized });
    const calls = fakeApi({ 'GET /api/events': () => apiError(401, 'unauthenticated', 'Sign in again.') });

    await expect(api('/events')).rejects.toMatchObject({ code: 'unauthenticated' });

    expect(calls[0].headers.Authorization).toBe('Bearer old-token');
    expect(unauthorized).toHaveBeenCalledTimes(1);
  });

  it('returns null for 204 No Content', async () => {
    fakeApi({ 'DELETE /api/events/:id/slots/:slotId': () => new Response(null, { status: 204 }) });

    await expect(api('/events/e1/slots/s1', { method: 'DELETE' })).resolves.toBeNull();
  });
});
