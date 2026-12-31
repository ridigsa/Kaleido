import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';
import { describeAction } from '../audit.js';

const at = (time) => new Date(`2026-12-31T${time}:00+05:30`).toISOString();
const admin = { id: 'u-admin', name: 'Asha Admin', email: 'asha@kaleido.test', role: 'admin', orgType: null };
const dept = {
  id: 'u-dept',
  name: 'Physics Department',
  email: 'phy@kaleido.test',
  role: 'club',
  orgType: 'department',
};
const student = { id: 'u-stu', name: 'Riya Sharma', email: 'riya@kaleido.test', role: 'student', orgType: null };

const entry = (id, fields) => ({ id, subject: null, room: null, details: {}, actor: admin, ...fields });

const firstPage = [
  entry(130, {
    at: at('14:05'),
    action: 'wallet.topup',
    group: 'money',
    actor: student,
    details: { amountPaise: 50000, gatewayRef: 'MOCK-1', method: 'upi' },
  }),
  entry(129, {
    at: at('13:50'),
    action: 'auth.login_failed',
    group: 'signin',
    actor: null,
    details: { email: 'who@kaleido.test', reason: 'bad_password' },
  }),
  entry(128, {
    at: at('13:30'),
    action: 'booking.approve',
    group: 'rooms',
    subject: 'Quiz Finals',
    room: 'Seminar Hall 2',
    details: { note: null },
  }),
  entry(127, {
    at: at('12:00'),
    action: 'room.update',
    group: 'rooms',
    subject: 'Lab 4',
    details: { isActive: false },
  }),
  entry(126, { at: at('11:15'), action: 'event.create', group: 'events', actor: dept, subject: 'Physics Quiz' }),
];
const secondPage = [entry(101, { at: at('09:00'), action: 'auth.login', group: 'signin' })];

const today = {
  actions: 1234,
  people: 56,
  failedSignIns: 3,
  byGroup: [
    { group: 'signin', count: 40 },
    { group: 'accounts', count: 0 },
    { group: 'money', count: 300 },
    { group: 'events', count: 120 },
    { group: 'rooms', count: 80 },
    { group: 'coupons', count: 12 },
    { group: 'stalls', count: 2 },
  ],
  latestFailedSignIns: [
    { id: 129, at: at('13:50'), email: 'who@kaleido.test' },
    { id: 90, at: at('08:10'), email: 'typo@kaleido.test' },
  ],
};

async function openAudit(extra = {}) {
  const calls = fakeApi({
    ...signedInAs(users.admin),
    'GET /api/admin/audit/today': () => today,
    'GET /api/admin/audit': ({ query }) =>
      query.before === '126' ? { entries: secondPage, nextCursor: null } : { entries: firstPage, nextCursor: 126 },
    ...extra,
  });
  const user = userEvent.setup();
  renderApp('/audit');
  await screen.findByText('Topped up ₹500');
  return { calls, user };
}

const statCard = (label) => screen.getByText(label, { selector: '.stat-card-label' }).closest('.stat-card');
const card = (name) => screen.getByRole('heading', { name }).closest('section');
const logRows = () =>
  within(card('Actions'))
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[2].firstChild.textContent);
const logCalls = (calls) => calls.filter((call) => call.path === '/api/admin/audit');

describe('Audit log for admins', () => {
  it("counts today's actions, people and failed sign-ins", async () => {
    await openAudit();
    expect(await screen.findByText('Actions today')).toBeInTheDocument();
    expect(statCard('Actions today')).toHaveTextContent('1,234');
    expect(statCard('People today')).toHaveTextContent('56');
    expect(statCard('Failed sign-ins today')).toHaveTextContent('3');
  });

  it('says who did what in plain words, newest first', async () => {
    await openAudit();
    expect(logRows()).toEqual([
      'Topped up ₹500',
      'Failed to sign in: wrong password',
      'Approved the booking of Seminar Hall 2 for Quiz Finals',
      'Switched off Lab 4',
      'Asked to hold Physics Quiz',
    ]);
    const rows = within(card('Actions')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Riya Sharma');
    expect(rows[1]).toHaveTextContent('Student');
    expect(rows[1]).toHaveTextContent('Money');
    expect(rows[1]).toHaveTextContent('14:05');
    // Nobody is signed in for a failed sign-in: the email tried stands in.
    expect(rows[2]).toHaveTextContent('who@kaleido.test');
    expect(rows[2]).toHaveTextContent('Not signed in');
    expect(rows[5]).toHaveTextContent('Department');
    // Where a request came from is never shown.
    expect(
      within(card('Actions'))
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual(['Time', 'Who', 'Action', 'Details']);
  });

  it('opens and closes the details of a row', async () => {
    const { user } = await openAudit();
    const row = within(card('Actions')).getAllByRole('row')[1];
    const toggle = within(row).getByRole('button', { name: 'Details' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const details = document.getElementById(toggle.getAttribute('aria-controls'));
    expect(within(details).getByText('Amount').nextSibling).toHaveTextContent('₹500');
    expect(within(details).getByText('Gateway ref').nextSibling).toHaveTextContent('MOCK-1');
    expect(within(details).getByText('Method').nextSibling).toHaveTextContent('upi');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(card('Actions')).queryByText('Gateway ref')).toBeNull();
  });

  it('shows 50 more on request, after the last row shown', async () => {
    const { calls, user } = await openAudit();
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Signed in')).toBeInTheDocument();
    expect(logCalls(calls).at(-1).query.before).toBe('126');
    expect(logRows()).toHaveLength(6);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('narrows the log by kind, person and day, and shows everything again', async () => {
    const { calls, user } = await openAudit({
      'GET /api/admin/audit': ({ query }) =>
        query.q === 'nobody' ? { entries: [], nextCursor: null } : { entries: firstPage, nextCursor: null },
    });

    await user.click(
      within(screen.getByRole('group', { name: 'Kind of action' })).getByRole('button', { name: 'Money' }),
    );
    expect(logCalls(calls).at(-1).query).toEqual({ group: 'money' });

    await user.type(screen.getByLabelText('Person'), 'riya{Enter}');
    expect(logCalls(calls).at(-1).query).toEqual({ group: 'money', q: 'riya' });

    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-30' } });
    await screen.findByText('Topped up ₹500');
    expect(logCalls(calls).at(-1).query).toEqual({ group: 'money', q: 'riya', day: '2026-12-30' });

    await user.clear(screen.getByLabelText('Person'));
    await user.type(screen.getByLabelText('Person'), 'nobody{Enter}');
    expect(await screen.findByText('Nothing matches')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show everything' }));
    expect(await screen.findByText('Topped up ₹500')).toBeInTheDocument();
    expect(screen.getByLabelText('Person')).toHaveValue('');
    expect(screen.getByLabelText('Day')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  });

  it("shows today's actions by kind and the latest failed sign-ins", async () => {
    await openAudit();
    const byKind = card('Today by kind');
    const money = within(byKind).getByRole('rowheader', { name: 'Money' }).closest('tr');
    expect(money).toHaveTextContent('300');
    // The busiest kind fills its bar; the others are in proportion.
    expect(money.querySelector('.segment').style.width).toBe('100%');
    const rooms = within(byKind).getByRole('rowheader', { name: 'Rooms' }).closest('tr');
    expect(parseFloat(rooms.querySelector('.segment').style.width)).toBeCloseTo((80 / 300) * 100, 3);
    const accounts = within(byKind).getByRole('rowheader', { name: 'Accounts' }).closest('tr');
    expect(accounts.querySelector('.segment')).toBeNull();

    const failed = card('Failed sign-ins');
    const items = within(failed).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual(['who@kaleido.test13:50', 'typo@kaleido.test08:10']);
    expect(failed).toHaveTextContent('And 1 more today');
  });

  it('picks a chip when its kind is clicked in Today by kind', async () => {
    const { calls, user } = await openAudit();
    const byKind = card('Today by kind');
    await user.click(within(byKind).getByRole('button', { name: 'Rooms' }));
    expect(logCalls(calls).at(-1).query).toEqual({ group: 'rooms' });
    const chips = screen.getByRole('group', { name: 'Kind of action' });
    expect(within(chips).getByRole('button', { name: 'Rooms' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(byKind).getByRole('button', { name: 'Rooms' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('says when nothing was recorded on a picked day', async () => {
    await openAudit({
      'GET /api/admin/audit': ({ query }) =>
        query.day ? { entries: [], nextCursor: null } : { entries: firstPage, nextCursor: null },
    });
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-01' } });
    expect(await screen.findByText('Nothing recorded on this day.')).toBeInTheDocument();
  });

  it('says so when nobody failed to sign in today', async () => {
    await openAudit({
      'GET /api/admin/audit/today': () => ({ ...today, failedSignIns: 0, latestFailedSignIns: [] }),
    });
    expect(within(card('Failed sign-ins')).getByText('No failed sign-ins today.')).toBeInTheDocument();
  });

  it('is for admins only', async () => {
    const calls = fakeApi({ ...signedInAs(users.club) });
    renderApp('/audit');
    expect(await screen.findByText('This page is not available for your account')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Audit log' })).toBeNull();
    expect(calls.some((call) => call.path.startsWith('/api/admin/audit'))).toBe(false);
  });
});

describe('describeAction', () => {
  it('names the room switched on, off or changed, and falls back to the code', () => {
    const room = { action: 'room.update', subject: 'OAT' };
    expect(describeAction({ ...room, details: { isActive: true } })).toBe('Switched on OAT');
    expect(describeAction({ ...room, details: { capacity: 900 } })).toBe('Changed the room OAT');
    expect(describeAction({ action: 'coupon.order', subject: 'Chai coupon', details: { valuePaise: 12000 } })).toBe(
      'Ordered Chai coupon for ₹120',
    );
    expect(describeAction({ action: 'event.approve', details: {} })).toBe('Approved an event');
    expect(describeAction({ action: 'room.update', subject: null, details: {} })).toBe('Changed a room');
    expect(describeAction({ action: 'stall.item_remove', subject: 'Masala dosa', details: {} })).toBe(
      'Took Masala dosa off their menu',
    );
    expect(describeAction({ action: 'qr.create', details: {} })).toBe('qr.create');
    expect(describeAction({ action: 'user.switch_off', subject: 'Asha Guest', details: {} })).toBe(
      'Switched off the account of Asha Guest',
    );
  });
});
