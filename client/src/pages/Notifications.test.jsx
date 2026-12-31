import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { notificationText, notificationWhen } from '../notifications.js';
import { eventPage } from '../test/fixtures.js';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';

const at = (time, day = '2027-01-15') => new Date(`${day}T${time}:00+05:30`).toISOString();
const title = 'Street Play Night';

const note = (id, kind, details, fields = {}) => ({
  id,
  kind,
  details,
  link: `/events/e${id}`,
  createdAt: at('18:30', '2027-01-14'),
  readAt: null,
  ...fields,
});
const moved = note(9, 'slot_moved', {
  eventId: 'e1',
  eventTitle: title,
  room: 'Auditorium',
  startsAt: at('19:00'),
  endsAt: at('21:00'),
  before: { room: 'Dance Room', startsAt: at('19:00'), endsAt: at('21:00') },
});
const approved = note(8, 'event_approved', { eventId: 'e1', eventTitle: title, note: null });
const read = note(7, 'event_approved', { eventId: 'e2', eventTitle: 'Open Mic', note: null }, { readAt: at('20:00') });

async function openApp(route, { as = users.student, counts = { unread: 2, thisWeek: 3 }, list, routes = {} } = {}) {
  const calls = fakeApi({
    ...signedInAs(as),
    'GET /api/notifications/count': () => counts,
    'GET /api/notifications': ({ query }) =>
      list?.(query) ?? { notifications: [moved, approved, read], nextBefore: null },
    'POST /api/notifications/read': ({ body }) => ({
      unread: body.all ? 0 : counts.unread - body.ids.length,
      thisWeek: 3,
    }),
    'GET /api/events': () => ({ events: [], total: 0, page: 1, pageSize: 20 }),
    'GET /api/events/:id': ({ params }) => eventPage({ id: params.id, title }),
    ...routes,
  });
  const user = userEvent.setup();
  renderApp(route);
  return { calls, user };
}

const bell = () => screen.findByRole('button', { name: /^Notifications/ });
// The page's list is also a section named Notifications, so the panel is found through the bell.
const bellButton = () => screen.getByRole('button', { name: /^Notifications/ });
const panel = () => document.getElementById(bellButton().getAttribute('aria-controls'));
const posts = (calls) => calls.filter((call) => call.method === 'POST' && call.path === '/api/notifications/read');
const statValue = (label) =>
  screen.getByText(label, { selector: '.stat-card-label' }).closest('.stat-card').querySelector('.stat-card-value');

describe('the words of each notification', () => {
  it('says what happened, in fest time, in one sentence', () => {
    const slot = { eventTitle: title, startsAt: at('18:00'), endsAt: at('20:00') };
    expect(notificationText(moved)).toBe('Street Play Night now starts at 19:00 on Fri, 15 Jan in the Auditorium.');
    expect(notificationText(approved)).toBe('Approved: Street Play Night.');
    expect(
      notificationText({ kind: 'event_rejected', details: { eventTitle: title, note: 'Clashes with the DJ night' } }),
    ).toBe('Not approved: Street Play Night. Note: Clashes with the DJ night');
    expect(notificationText({ kind: 'booking_approved', details: { ...slot, room: 'Auditorium', note: null } })).toBe(
      'Auditorium booked for Fri, 15 Jan, 18:00–20:00.',
    );
    expect(
      notificationText({ kind: 'booking_rejected', details: { ...slot, room: 'OAT', note: 'Being repaired' } }),
    ).toBe('Not booked: OAT for Fri, 15 Jan, 18:00–20:00. Note: Being repaired');
    expect(notificationText({ kind: 'slot_nearly_full', details: { ...slot, registered: 285, capacity: 300 } })).toBe(
      'Street Play Night, Fri 18:00, is 95% full (285 of 300).',
    );
    // 299 of 300 is 99.67%: rounded down, so it never says 100% before the last seat goes.
    expect(
      notificationText({ kind: 'slot_nearly_full', details: { ...slot, registered: 299, capacity: 300 } }),
    ).toMatch(/is 99% full \(299 of 300\)/);
  });

  it('gives the time alone for today and the day before it otherwise', () => {
    const now = new Date(at('09:00', '2027-01-15'));
    expect(notificationWhen(at('08:05', '2027-01-15'), now)).toBe('Today, 08:05');
    expect(notificationWhen(at('23:50', '2027-01-14'), now)).toBe('Thu, 14 Jan, 23:50');
  });
});

describe('the bell', () => {
  it('shows how many are unread, and nothing when none are', async () => {
    await openApp('/profile');
    const button = await bell();
    await waitFor(() => expect(button).toHaveAccessibleName('Notifications, 2 unread'));
    expect(button.querySelector('.bell-badge')).toHaveTextContent('2');
  });

  it('caps the badge at 99+', async () => {
    await openApp('/profile', { counts: { unread: 140, thisWeek: 140 } });
    await waitFor(async () => expect((await bell()).querySelector('.bell-badge')).toHaveTextContent('99+'));
  });

  it('has no badge with nothing unread', async () => {
    await openApp('/profile', { counts: { unread: 0, thisWeek: 4 }, as: users.club });
    const button = await bell();
    await waitFor(() => expect(button).toHaveAccessibleName('Notifications'));
    expect(button.querySelector('.bell-badge')).toBeNull();
  });

  it.each(['admin', 'vendor', 'dosm'])('is not there for a %s, who gets no notifications', async (role) => {
    const { calls } = await openApp('/profile', { as: users[role] });
    await screen.findByRole('button', { name: 'Dark mode' });
    expect(screen.queryByRole('button', { name: /^Notifications/ })).not.toBeInTheDocument();
    expect(calls.some((call) => call.path.startsWith('/api/notifications'))).toBe(false);
  });

  it('opens the latest 8; following one marks it read and goes where it points', async () => {
    const { calls, user } = await openApp('/profile');
    const button = await bell();
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');

    const rows = await within(panel()).findAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(calls.find((call) => call.path === '/api/notifications').query).toEqual({ limit: '8' });
    const link = within(rows[0]).getByRole('link');
    expect(link).toHaveTextContent('Unread: Street Play Night now starts at 19:00 on Fri, 15 Jan in the Auditorium.');
    expect(link).toHaveClass('unread');
    expect(within(rows[2]).getByRole('link')).not.toHaveClass('unread');
    expect(rows[0]).toHaveTextContent('Thu, 14 Jan, 18:30');

    await user.click(link);
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    expect(posts(calls)[0].body).toEqual({ ids: [9] });
    expect(panel()).toBeNull();
    expect(await screen.findByRole('heading', { name: title, level: 1 })).toBeInTheDocument();
    await waitFor(() => expect(button).toHaveAccessibleName('Notifications, 1 unread'));
  });

  it('following one already read sends nothing', async () => {
    const { calls, user } = await openApp('/profile');
    await user.click(await bell());
    const rows = await within(panel()).findAllByRole('listitem');
    await user.click(within(rows[2]).getByRole('link'));
    expect(panel()).toBeNull();
    expect(posts(calls)).toHaveLength(0);
  });

  it('marks all as read, which clears the count', async () => {
    const { calls, user } = await openApp('/profile');
    const button = await bell();
    await user.click(button);
    await user.click(within(panel()).getByRole('button', { name: 'Mark all as read' }));

    await waitFor(() => expect(button).toHaveAccessibleName('Notifications'));
    expect(posts(calls)[0].body).toEqual({ all: true });
    expect(within(panel()).getByRole('button', { name: 'Mark all as read' })).toBeDisabled();
  });

  it('closes with Escape, back on the bell, and with a click elsewhere', async () => {
    const { user } = await openApp('/profile');
    const button = await bell();
    await user.click(button);
    await user.keyboard('{Escape}');
    expect(panel()).toBeNull();
    expect(button).toHaveFocus();

    await user.click(button);
    await user.click(screen.getByRole('heading', { level: 1 }));
    expect(panel()).toBeNull();
  });

  it('says so when there is nothing, and See all opens the page', async () => {
    const { user } = await openApp('/profile', {
      counts: { unread: 0, thisWeek: 0 },
      list: () => ({ notifications: [], nextBefore: null }),
    });
    await user.click(await bell());
    expect(
      await within(panel()).findByText('Nothing new. When something of yours changes, it shows here.'),
    ).toBeInTheDocument();

    await user.click(within(panel()).getByRole('link', { name: 'See all' }));
    expect(await screen.findByRole('heading', { name: 'Notifications', level: 1 })).toBeInTheDocument();
    expect(panel()).toBeNull();
  });
});

describe('the Notifications page', () => {
  const openPage = async (options) => {
    const opened = await openApp('/notifications', options);
    await screen.findByRole('heading', { name: 'Notifications', level: 1 });
    return opened;
  };
  const list = () => screen.getByRole('heading', { name: 'Notifications', level: 2 }).closest('section');

  it('counts the unread and this week, and lists them newest first', async () => {
    await openPage({ counts: { unread: 2, thisWeek: 5 } });
    await waitFor(() => expect(statValue('Unread')).toHaveTextContent('2'));
    expect(statValue('This week')).toHaveTextContent('5');

    const rows = await within(list()).findAllByRole('listitem');
    expect(rows.map((row) => within(row).getByRole('link').textContent)).toEqual([
      'Unread: Street Play Night now starts at 19:00 on Fri, 15 Jan in the Auditorium.',
      'Unread: Approved: Street Play Night.',
      'Approved: Open Mic.',
    ]);
    expect(within(rows[0]).getByRole('link')).toHaveAttribute('href', '/events/e9');
  });

  it('shows only the unread with the Unread chip', async () => {
    const { calls, user } = await openPage({
      list: (query) => ({
        notifications: query.unread === 'true' ? [approved] : [moved, approved, read],
        nextBefore: null,
      }),
    });
    await within(list()).findAllByRole('listitem');
    await user.click(within(list()).getByRole('button', { name: 'Unread' }));

    await waitFor(() => expect(within(list()).getAllByRole('listitem')).toHaveLength(1));
    expect(within(list()).getByRole('button', { name: 'Unread' })).toHaveAttribute('aria-pressed', 'true');
    expect(calls.filter((call) => call.path === '/api/notifications').at(-1).query).toEqual({ unread: 'true' });
  });

  it('shows 30 at a time, and Show more picks up after the last', async () => {
    const page = (from, n) =>
      Array.from({ length: n }, (_, i) => note(from - i, 'event_approved', { eventTitle: `Event ${from - i}` }));
    const { calls, user } = await openPage({
      list: (query) =>
        query.before === '41'
          ? { notifications: page(40, 5), nextBefore: null }
          : { notifications: page(70, 30), nextBefore: 41 },
    });
    expect(await within(list()).findAllByRole('listitem')).toHaveLength(30);

    await user.click(within(list()).getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(within(list()).getAllByRole('listitem')).toHaveLength(35));
    expect(calls.filter((call) => call.path === '/api/notifications').at(-1).query).toEqual({ before: '41' });
    expect(within(list()).queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('marks all as read from the page', async () => {
    const { calls, user } = await openPage();
    await waitFor(() => expect(statValue('Unread')).toHaveTextContent('2'));
    await user.click(within(list()).getByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(statValue('Unread')).toHaveTextContent('0'));
    expect(posts(calls)[0].body).toEqual({ all: true });
  });

  it('says so when there is nothing, or nothing unread', async () => {
    const { user } = await openPage({ list: () => ({ notifications: [], nextBefore: null }) });
    expect(
      await within(list()).findByText('Nothing new. When something of yours changes, it shows here.'),
    ).toBeInTheDocument();
    await user.click(within(list()).getByRole('button', { name: 'Unread' }));
    expect(await within(list()).findByText('Nothing unread.')).toBeInTheDocument();
  });

  it.each([
    ['student', ['A slot you registered for moves to another room or time.']],
    ['visitor', ['A slot you registered for moves to another room or time.']],
    [
      'club',
      [
        'An event you asked to host is approved or not.',
        'A room you asked for is booked or not.',
        'A slot of one of your events reaches 95% full.',
      ],
    ],
  ])('tells a %s what they get', async (role, lines) => {
    await openPage({ as: users[role] });
    const card = screen.getByRole('heading', { name: 'What you get' }).closest('section');
    expect(
      within(card)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(lines);
  });

  it('is not there for admins', async () => {
    await openApp('/notifications', { as: users.admin });
    expect(await screen.findByText('This page is not available for your account')).toBeInTheDocument();
  });
});
