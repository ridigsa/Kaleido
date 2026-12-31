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
  checkIn: { id: 'c1', at: '2030-01-15T12:32:00.000Z', gate: 'Main gate', method: 'qr' },
  holder: { name: 'Demo Visitor', role: 'visitor' },
  event: { id: 'e1', title: 'Street Play Night' },
  slot: { id: 's1', startsAt: '2030-01-15T12:30:00.000Z', endsAt: '2030-01-15T14:30:00.000Z' },
};

const today = {
  checkedInToday: 128,
  openSlotCount: 2,
  stillToCome: 41,
  openSlots: [
    {
      id: 's1',
      startsAt: '2030-01-15T12:30:00.000Z',
      endsAt: '2030-01-15T14:30:00.000Z',
      venue: { name: 'Open Air Theatre', building: 'Main campus' },
      event: { id: 'e1', title: 'Street Play Night' },
      registered: 45,
      withPass: 40,
      checkedIn: 3,
    },
    {
      id: 's2',
      startsAt: '2030-01-15T13:00:00.000Z',
      endsAt: '2030-01-15T14:00:00.000Z',
      venue: { name: 'LH-1', building: 'Lecture Hall Complex' },
      event: { id: 'e2', title: 'Quiz Finals' },
      registered: 4,
      withPass: 4,
      checkedIn: 4,
    },
  ],
};

const gatePass = (overrides) => ({
  id: 'p1',
  code: '3F9A2-7C41B',
  status: 'active',
  version: 1,
  holder: { id: 'u-visitor', name: 'Demo Visitor', role: 'visitor' },
  event: { id: 'e1', title: 'Street Play Night' },
  slot: { id: 's1', startsAt: '2030-01-15T12:30:00.000Z', endsAt: '2030-01-15T14:30:00.000Z' },
  ...overrides,
});

const posts = (calls) => calls.filter((call) => call.method === 'POST');
const todayCalls = (calls) => calls.filter((call) => call.path === '/api/check-ins/today');

async function openGate(routes) {
  const calls = fakeApi({ ...signedInAs(users.admin), 'GET /api/check-ins/today': () => today, ...routes });
  const user = userEvent.setup();
  renderApp('/gate');
  await screen.findByRole('heading', { name: 'Gate check-in' });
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
    expect(result).toHaveTextContent('Tue, 15 Jan, 18:00–20:00 · checked in at 18:02Next person');
    expect(result).not.toHaveTextContent('Main gate');
    expect(posts(calls)[0].body).toEqual({ code: '3f9a27c41b' });

    const next = within(result).getByRole('button', { name: 'Next person' });
    expect(next).toHaveFocus();
    await user.click(next);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Or type the code under the QR')).toHaveFocus();
  });

  it.each([
    ['already_checked_in', 409, 'Already checked in', 'Already checked in at 18:02'],
    ['pass_revoked', 409, 'Pass withdrawn', 'This pass was withdrawn'],
    ['pass_superseded', 409, 'Replaced by a newer pass', 'A newer version of this pass was issued'],
    ['pass_expired', 409, 'Slot has ended', 'This pass is for a slot that has ended'],
    ['check_in_not_open', 409, 'Too early', 'Check-in for this slot opens at 15:30'],
    ['pass_invalid', 400, 'Not a Kaleido pass', 'This is not a valid Kaleido pass'],
    ['pass_not_found', 404, 'No such pass', 'No pass with that code'],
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
      body: { token: 'KLP1.p1.1.1800000000.nonce.sig' },
    });

    await user.click(screen.getByRole('button', { name: 'Next person' }));
    // Back to the scanner, not the code box: that would open a phone's keyboard over the camera.
    expect(screen.getByRole('heading', { name: 'Scan a pass' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Show the pass to the camera' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(posts(calls)).toHaveLength(1);
  });

  it('has no gate name to set: anyone can check in straight away', async () => {
    const { calls, user } = await openGate({ 'POST /api/check-ins/by-code': () => admission });

    expect(screen.queryByLabelText('Gate name')).not.toBeInTheDocument();
    await typeCode(user, '3F9A2-7C41B');

    await screen.findByRole('alert', { name: 'Admitted' });
    expect(posts(calls)[0].body).not.toHaveProperty('gate');
  });
});

describe("the gate's day", () => {
  it('shows today’s check-ins, the slots open now and how many are still to come', async () => {
    await openGate({});

    const stats = await screen.findByText('128');
    expect(stats.closest('.stat-card')).toHaveTextContent('Checked in today');
    expect(screen.getByText('Slots open').closest('.stat-card')).toHaveTextContent('2');
    expect(screen.getByText('Still to come').closest('.stat-card')).toHaveTextContent('41');

    const slots = within(screen.getByRole('list', { name: 'Slots open now' })).getAllByRole('listitem');
    expect(slots.map((slot) => slot.querySelector('strong').textContent)).toEqual(['Street Play Night', 'Quiz Finals']);
    expect(slots[0]).toHaveTextContent('3 of 40 checked in');
    expect(slots[0]).toHaveTextContent('18:00–20:00 · Open Air Theatre');
    expect(slots[0]).toHaveTextContent('5 registered with no pass needed');
    expect(slots[1]).toHaveTextContent('4 of 4 checked in');
    expect(slots[1]).not.toHaveTextContent('no pass needed');
  });

  it('counts again after someone is let in', async () => {
    const { calls, user } = await openGate({ 'POST /api/check-ins/by-code': () => admission });
    await screen.findByText('128');
    const before = todayCalls(calls).length;

    await typeCode(user, '3F9A2-7C41B');
    await screen.findByRole('alert', { name: 'Admitted' });

    await waitFor(() => expect(todayCalls(calls).length).toBe(before + 1));
  });

  it('says when no slot is open', async () => {
    await openGate({
      'GET /api/check-ins/today': () => ({ ...today, openSlotCount: 0, stillToCome: 0, openSlots: [] }),
    });
    expect(await screen.findByText('No slots open right now')).toBeInTheDocument();
  });
});

describe('who runs the gate', () => {
  it.each([['club'], ['student'], ['vendor']])('a %s account cannot open it', async (role) => {
    const calls = fakeApi({ ...signedInAs(users[role]) });
    renderApp('/gate');

    expect(await screen.findByText('This page is not available for your account')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Gate check-in' })).not.toBeInTheDocument();
    expect(todayCalls(calls)).toHaveLength(0);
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

  it('shows whose pass it is, with no way to cancel it', async () => {
    await lookUp({});

    const details = screen.getByText('Demo Visitor').closest('.pass-details');
    expect(details).toHaveTextContent('Demo Visitor · Visitor');
    expect(details).toHaveTextContent('Pass 3F9A2-7C41B · version 1');
    expect(
      within(details)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Issue a new QR']);
    expect(screen.queryByRole('button', { name: /cancel/i })).not.toBeInTheDocument();
  });

  it('says when the pass was already used today', async () => {
    await openGate({
      'GET /api/passes/lookup': () => ({
        pass: gatePass(),
        checkedInToday: { id: 'c1', at: '2030-01-15T12:32:00.000Z', gate: 'Main gate', method: 'qr' },
      }),
    });
    const user = userEvent.setup();
    const form = screen.getByRole('form', { name: 'Look up a pass' });
    await user.type(within(form).getByLabelText('Pass code'), '3F9A2-7C41B');
    await user.click(within(form).getByRole('button', { name: 'Look up' }));

    expect(await screen.findByText('Checked in today at 18:02')).toBeInTheDocument();
  });

  it('issues a new QR after a confirmation', async () => {
    const { calls, user } = await lookUp({
      'POST /api/passes/:id/reissue': () => ({
        pass: { id: 'p1', version: 2, status: 'active', reissuedAt: '2030-01-15T12:00:00.000Z' },
      }),
    });

    await user.click(screen.getByRole('button', { name: 'Issue a new QR' }));
    expect(screen.getByText(/Give Demo Visitor a new QR and code\?/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yes, issue a new one' }));

    expect(await screen.findByRole('status')).toHaveTextContent('New pass issued (version 2).');
    await waitFor(() => expect(posts(calls).map((call) => call.path)).toEqual(['/api/passes/p1/reissue']));
  });
});
