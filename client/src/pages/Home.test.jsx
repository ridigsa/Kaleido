import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';
import { waitedFor } from './Home.jsx';

const HOUR = 3_600_000;
const at = (offsetHours) => new Date(Date.now() + offsetHours * HOUR).toISOString();

const slot = (overrides) => ({
  slotId: 's1',
  eventId: 'e1',
  eventTitle: 'Street Play Night',
  hostName: 'Dramatics Club',
  startsAt: at(1),
  endsAt: at(3),
  room: { name: 'Auditorium', building: 'Main block' },
  seats: 300,
  registered: 120,
  withPass: 120,
  checkedIn: 0,
  live: false,
  ...overrides,
});

const today = {
  liveNow: 2,
  checkedInToday: 412,
  slots: [
    slot({
      slotId: 's0',
      eventId: 'e0',
      eventTitle: 'Morning Yoga',
      startsAt: at(-5),
      endsAt: at(-4),
      checkedIn: 18,
      withPass: 20,
      registered: 20,
      seats: 40,
    }),
    slot({
      slotId: 's2',
      eventId: 'e2',
      eventTitle: 'Quiz Finals',
      startsAt: at(-0.5),
      endsAt: at(1),
      live: true,
      checkedIn: 31,
      withPass: 40,
      registered: 44,
      seats: 70,
    }),
    slot({
      slotId: 's3',
      eventId: 'e3',
      eventTitle: 'Open Mic',
      room: { name: 'Library Lawns Stage', building: null },
      withPass: 0,
      registered: 12,
      seats: 200,
    }),
  ],
  checkInsByHour: [
    { hour: 9, checkedIn: 18 },
    { hour: 10, checkedIn: 0 },
    { hour: 11, checkedIn: 31 },
  ],
  waiting: {
    eventRequests: { count: 3, oldestAt: at(-49) },
    bookings: { count: 2, oldestAt: at(-5.5) },
  },
  moneyToday: { topUpsPaise: 250_000, eventFeesPaise: 4_900, couponsPaise: 0 },
};

async function openHome(body = today, route = '/home') {
  const calls = fakeApi({ ...signedInAs(users.admin), 'GET /api/admin/home': () => body });
  renderApp(route);
  await screen.findByRole('heading', { name: 'Money today' });
  return calls;
}

const statCard = (label) => screen.getByText(label, { selector: '.stat-card-label' }).closest('.stat-card');
const card = (name) => screen.getByRole('heading', { name }).closest('section');

describe('Home for admins', () => {
  it('is where admins land after signing in', async () => {
    await openHome(today, '/');
    expect(screen.getByText("Today at the fest, and what's waiting for you.")).toBeInTheDocument();
  });

  it('leads with what is live, checked in and waiting', async () => {
    await openHome();
    expect(statCard('Live now')).toHaveTextContent('2');
    expect(statCard('Checked in today')).toHaveTextContent('412');
    expect(statCard('Waiting for you')).toHaveTextContent('5');
  });

  it("lists today's slots with their counts, the live one marked and the finished one faded", async () => {
    await openHome();
    const rows = within(card("Today's events")).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getByRole('rowheader').querySelector('a').textContent)).toEqual([
      'Morning Yoga',
      'Quiz Finals',
      'Open Mic',
    ]);

    expect(rows[0]).toHaveClass('is-past');
    expect(rows[1]).not.toHaveClass('is-past');
    expect(within(rows[1]).getByText('Live')).toBeInTheDocument();
    expect(within(rows[0]).queryByText('Live')).toBeNull();

    expect(rows[1]).toHaveTextContent(/^\d\d:\d\d–\d\d:\d\dLive/);
    expect(rows[1]).toHaveTextContent('44 of 70');
    expect(rows[1]).toHaveTextContent('31');
    expect(within(rows[1]).getByRole('link', { name: 'Quiz Finals' })).toHaveAttribute('href', '/manage/e2');
    expect(rows[1]).toHaveTextContent('Dramatics Club');
    expect(rows[1]).toHaveTextContent('Auditorium');
    expect(rows[2]).toHaveTextContent('No passes');
  });

  it('says what waits for review, how long, and where to review it', async () => {
    await openHome();
    const waiting = card('Waiting for you');
    expect(waiting).toHaveTextContent('3 event requests');
    expect(waiting).toHaveTextContent('Oldest waiting 2 days');
    expect(within(waiting).getByRole('link', { name: 'Review on Manage events' })).toHaveAttribute('href', '/manage');
    expect(waiting).toHaveTextContent('2 room bookings');
    expect(waiting).toHaveTextContent('Oldest waiting 5 hours');
    expect(within(waiting).getByRole('link', { name: 'Review on Bookings' })).toHaveAttribute('href', '/bookings');
  });

  it('shows check-ins by hour and the money that moved today', async () => {
    await openHome();
    const rows = within(card('Check-ins by hour')).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.textContent)).toEqual(['09:00–10:0018', '10:00–11:000', '11:00–12:0031']);

    const money = card('Money today');
    expect(money).toHaveTextContent('Topped up₹2,500');
    expect(money).toHaveTextContent('Event fees₹49');
    expect(money).toHaveTextContent('Coupons sold₹0');
    expect(within(money).getByRole('link', { name: 'See where it sits on Money' })).toHaveAttribute('href', '/money');
  });

  it('says so on a day with no events and nothing waiting', async () => {
    const nothing = { count: 0, oldestAt: null };
    await openHome({
      ...today,
      liveNow: 0,
      slots: [],
      checkInsByHour: [],
      waiting: { eventRequests: nothing, bookings: nothing },
    });
    expect(within(card("Today's events")).getByText('No events today')).toBeInTheDocument();
    expect(card('Check-ins by hour')).toHaveTextContent('Nobody has checked in yet today.');

    const waiting = card('Waiting for you');
    expect(waiting).toHaveTextContent('0 room bookings');
    expect(within(waiting).getAllByText('Nothing waiting.')).toHaveLength(2);
    expect(within(waiting).queryByRole('link')).toBeNull();
  });

  it('is not shown to anyone else, who land on Events', async () => {
    fakeApi({ ...signedInAs(users.club), 'GET /api/events': () => ({ events: [], total: 0 }) });
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Events', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Home' })).toBeNull();
  });
});

describe('how long a request has waited', () => {
  it.each([
    [0.5, 'under an hour'],
    [1, '1 hour'],
    [23.9, '23 hours'],
    [25, '1 day'],
    [72, '3 days'],
  ])('%s hours reads "%s"', (hours, words) => {
    const now = Date.parse('2030-01-14T12:00:00Z');
    expect(waitedFor(new Date(now - hours * HOUR).toISOString(), now)).toBe(words);
  });
});
