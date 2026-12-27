import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';

// The camera stands in as a button that "sees" a QR; jsqr's decoding is
// covered in pass-qr.test.js.
vi.mock('../components/CameraScanner.jsx', () => ({
  default: ({ paused, onToken }) => (
    <div>
      <p>{paused ? 'Camera paused' : 'Camera scanning'}</p>
      <button type="button" onClick={() => onToken('KLP1.p1.1.1800000000.nonce.sig')}>
        Show the pass to the camera
      </button>
    </div>
  ),
}));

const admission = {
  checkIn: { id: 'c1', at: '2030-01-15T12:32:00.000Z', gate: 'OAT Gate', method: 'qr' },
  holder: { name: 'Demo Visitor', role: 'visitor' },
  event: { id: 'e1', title: 'Street Play Night' },
  slot: { id: 's1', startsAt: '2030-01-15T12:30:00.000Z', endsAt: '2030-01-15T14:30:00.000Z' },
};

const gatePass = (overrides) => ({
  id: 'p1',
  code: '3F9A2-7C41B',
  status: 'active',
  version: 1,
  revokedAt: null,
  revokeReason: null,
  holder: { id: 'u-visitor', name: 'Demo Visitor', role: 'visitor' },
  event: { id: 'e1', title: 'Street Play Night' },
  slot: { id: 's1', startsAt: '2030-01-15T12:30:00.000Z', endsAt: '2030-01-15T14:30:00.000Z' },
  ...overrides,
});

const posts = (calls) => calls.filter((call) => call.method === 'POST');

async function openGate(routes, { gate = 'OAT Gate' } = {}) {
  if (gate) localStorage.setItem('kaleido.gate', gate);
  const calls = fakeApi({ ...signedInAs(users.club), ...routes });
  const user = userEvent.setup();
  renderApp('/gate');
  await screen.findByRole('heading', { name: 'Gate' });
  return { calls, user };
}

async function typeCode(user, code) {
  const form = screen.getByRole('form', { name: 'Check in by code' });
  await user.type(within(form).getByLabelText('Or type the code under the QR'), code);
  await user.click(within(form).getByRole('button', { name: 'Check in' }));
}

describe('gate', () => {
  it('admits by typed code with a large green result, then readies the code box for the next person', async () => {
    const { calls, user } = await openGate({ 'POST /api/check-ins/by-code': () => admission });

    await typeCode(user, '3f9a27c41b');

    const result = await screen.findByRole('alert', { name: 'Admitted' });
    expect(result).toHaveTextContent('Demo Visitor');
    expect(result).toHaveTextContent('Visitor · Street Play Night');
    expect(result).toHaveTextContent('checked in at 18:02 by OAT Gate');
    expect(posts(calls)[0].body).toEqual({ code: '3f9a27c41b', gate: 'OAT Gate' });

    const next = within(result).getByRole('button', { name: 'Next person' });
    expect(next).toHaveFocus();
    await user.click(next);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Or type the code under the QR')).toHaveFocus();
  });

  it.each([
    ['already_checked_in', 409, 'Already checked in', 'Already checked in at 18:02 by OAT Gate'],
    ['pass_revoked', 409, 'Pass cancelled', 'This pass has been revoked'],
    ['pass_superseded', 409, 'Replaced by a newer pass', 'A newer version of this pass was issued'],
    ['pass_expired', 409, 'Slot has ended', 'This pass is for a slot that has ended'],
    ['check_in_not_open', 409, 'Too early', 'Check-in for this slot opens at 15:30'],
    ['pass_invalid', 400, 'Not a Kaleido pass', 'This is not a valid Kaleido pass'],
    ['not_your_event', 403, 'Not your event', 'This pass is for an event run by another organiser'],
    ['pass_not_found', 404, 'No such pass', 'No pass with that code for your events'],
  ])('shows %s as a red result with the reason', async (code, status, title, message) => {
    const { user } = await openGate({
      'POST /api/check-ins/by-code': () => apiError(status, code, message, { requestId: `req-${code}` }),
    });

    await typeCode(user, '3F9A2-7C41B');

    const result = await screen.findByRole('alert', { name: title });
    expect(result).toHaveTextContent(message);
    expect(result).toHaveTextContent(`req-${code}`);
  });

  it('says nothing was decided when the server cannot be reached', async () => {
    const { user } = await openGate({});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    await typeCode(user, '3F9A2-7C41B');

    const result = await screen.findByRole('alert', { name: 'Could not check this pass' });
    expect(result).toHaveTextContent('a second try can never admit anyone twice');
  });

  it('checks a scanned QR once, ignoring the same pass still held up after "Next person"', async () => {
    const { calls, user } = await openGate({ 'POST /api/check-ins': () => admission });

    await user.click(screen.getByRole('button', { name: 'Start camera' }));
    await user.click(screen.getByRole('button', { name: 'Show the pass to the camera' }));

    expect(await screen.findByRole('alert', { name: 'Admitted' })).toBeInTheDocument();
    expect(screen.getByText('Camera paused')).toBeInTheDocument();
    expect(posts(calls)[0]).toMatchObject({
      path: '/api/check-ins',
      body: { token: 'KLP1.p1.1.1800000000.nonce.sig', gate: 'OAT Gate' },
    });

    await user.click(screen.getByRole('button', { name: 'Next person' }));
    // Back to the scanner, not the code box: that would open a phone's keyboard over the camera.
    expect(screen.getByRole('heading', { name: 'Scan a pass' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Show the pass to the camera' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(posts(calls)).toHaveLength(1);
  });

  it('needs a gate name before checking anyone in, and remembers it', async () => {
    const { calls, user } = await openGate({ 'POST /api/check-ins/by-code': () => admission }, { gate: null });

    await typeCode(user, '3F9A2-7C41B');
    expect(await screen.findByText('Name this gate first, like “OAT Gate”')).toBeInTheDocument();
    expect(posts(calls)).toHaveLength(0);

    await user.type(screen.getByLabelText('Gate name'), 'Main Gate');
    await user.click(screen.getByRole('button', { name: 'Check in' }));

    await screen.findByRole('alert', { name: 'Admitted' });
    expect(posts(calls)[0].body.gate).toBe('Main Gate');
    expect(localStorage.getItem('kaleido.gate')).toBe('Main Gate');
  });
});

describe('looking up a pass', () => {
  async function lookUp(routes) {
    const setup = await openGate({
      'GET /api/passes/lookup': () => ({ pass: gatePass(), checkedInToday: null }),
      ...routes,
    });
    const form = screen.getByRole('form', { name: 'Look up a pass' });
    await setup.user.type(within(form).getByLabelText('Pass code'), '3F9A2-7C41B');
    await setup.user.click(within(form).getByRole('button', { name: 'Look up' }));
    await screen.findByText('Not checked in today');
    return setup;
  }

  it('cancels a pass only with a reason', async () => {
    const { calls, user } = await lookUp({
      'POST /api/passes/:id/revoke': ({ body }) => ({ pass: gatePass({ status: 'revoked', revokeReason: body.reason }) }),
    });

    await user.click(screen.getByRole('button', { name: 'Cancel this pass' }));
    await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    expect(await screen.findByText('Give a reason')).toBeInTheDocument();
    expect(posts(calls)).toHaveLength(0);

    await user.type(screen.getByLabelText('Reason'), 'Reported lost');
    await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }));

    expect(await screen.findByText(/cancelled: Reported lost/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Pass cancelled. It will be refused at every gate.');
    expect(screen.queryByRole('button', { name: 'Issue a new QR' })).not.toBeInTheDocument();
    expect(posts(calls)[0]).toMatchObject({ path: '/api/passes/p1/revoke', body: { reason: 'Reported lost' } });
  });

  it('issues a new QR after a confirmation', async () => {
    const { calls, user } = await lookUp({
      'POST /api/passes/:id/reissue': () => ({ pass: { id: 'p1', version: 2, status: 'active', reissuedAt: '2030-01-15T12:00:00.000Z' } }),
    });

    await user.click(screen.getByRole('button', { name: 'Issue a new QR' }));
    await user.click(screen.getByRole('button', { name: 'Yes, issue a new one' }));

    expect(await screen.findByRole('status')).toHaveTextContent('New pass issued (version 2).');
    await waitFor(() => expect(posts(calls).map((call) => call.path)).toEqual(['/api/passes/p1/reissue']));
  });
});
