import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';
import { approvedReview, eventCard } from '../test/fixtures.js';

const room = (overrides) => ({
  id: 'r1',
  name: 'Auditorium',
  building: null,
  kind: 'auditorium',
  capacity: 800,
  amenities: ['projector'],
  isActive: true,
  available: true,
  pendingRequests: 0,
  ...overrides,
});

const booking = (overrides) => ({
  id: 'b1',
  room: { id: 'r1', name: 'Auditorium', building: null, capacity: 800 },
  title: 'Street Play Night',
  purpose: 'Street Play Night',
  startsAt: '2030-01-15T12:00:00.000Z',
  endsAt: '2030-01-15T15:00:00.000Z',
  expectedHeadcount: 300,
  requirements: [],
  notes: null,
  status: 'pending',
  requestedBy: { id: users.club.id, name: users.club.fullName, orgName: users.club.orgName },
  review: null,
  cancellation: null,
  createdAt: '2029-12-01T00:00:00.000Z',
  ...overrides,
});

const posts = (calls) => calls.filter((call) => call.method === 'POST');

// The club's approved events, the ones a room can be booked for.
const bookable = [
  eventCard({ review: approvedReview, preferredStartsAt: null }),
  eventCard({ id: 'e2', title: 'Open Mic Evening', review: approvedReview, preferredStartsAt: '2030-01-16T13:30:00.000Z' }),
];

const clubRoutes = (extra) => ({
  ...signedInAs(users.club),
  'GET /api/events': () => ({ events: bookable, page: 1, pageSize: 50, total: bookable.length }),
  ...extra,
});

async function fillWhen(user, { day = '2030-01-15', start = '17:30', end = '20:30', people = '300' } = {}) {
  const form = await screen.findByRole('form', { name: 'When and how many' });
  await user.selectOptions(within(form).getByLabelText('Event'), 'e1');
  await user.type(within(form).getByLabelText('Day'), day);
  await user.type(within(form).getByLabelText('From'), start);
  await user.type(within(form).getByLabelText('To'), end);
  await user.type(within(form).getByLabelText('Expected people'), people);
  await user.click(within(form).getByRole('button', { name: 'Find free rooms' }));
}

describe('requesting a room', () => {
  it('lists free rooms for the time in IST and sends the request', async () => {
    const calls = fakeApi(
      clubRoutes({
      'GET /api/rooms': () => ({
        rooms: [room(), room({ id: 'r2', name: 'OAT', capacity: 1500, available: false }), room({ id: 'r3', name: 'OAT Stage', capacity: 500, pendingRequests: 2 })],
      }),
      'POST /api/bookings': ({ body }) => booking({ room: { id: body.roomId, name: 'OAT Stage', capacity: 500 }, startsAt: body.startsAt, endsAt: body.endsAt }),
      }),
    );
    const user = userEvent.setup();
    renderApp('/bookings/new');

    await fillWhen(user);

    await screen.findByRole('radio', { name: 'Auditorium' });
    // OAT is booked then, so it is not offered.
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.queryByRole('radio', { name: 'OAT' })).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'OAT Stage' })).toHaveAccessibleDescription(/Seats 500 · projector · 2 other requests waiting/);
    expect(calls.find((call) => call.path === '/api/rooms').query).toEqual({
      startsAt: '2030-01-15T12:00:00.000Z',
      endsAt: '2030-01-15T15:00:00.000Z',
      minCapacity: '300',
    });

    await user.click(screen.getByRole('radio', { name: 'OAT Stage' }));
    await user.type(screen.getByLabelText('What is it for?'), 'Street Play Night rehearsal and show');
    await user.type(screen.getByLabelText('What you need'), 'projector\n\n2 wireless mics');
    await user.click(screen.getByRole('button', { name: 'Send request' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Requested OAT Stage for Tue, 15 Jan, 17:30–20:30');
    expect(calls.find((call) => call.path === '/api/events').query).toMatchObject({ mine: 'true', review: 'approved' });
    expect(posts(calls)[0].body).toEqual({
      eventId: 'e1',
      roomId: 'r3',
      purpose: 'Street Play Night rehearsal and show',
      startsAt: '2030-01-15T12:00:00.000Z',
      endsAt: '2030-01-15T15:00:00.000Z',
      expectedHeadcount: 300,
      requirements: ['projector', '2 wireless mics'],
    });
  });

  it('checks the times before looking for rooms', async () => {
    const calls = fakeApi(clubRoutes());
    const user = userEvent.setup();
    renderApp('/bookings/new');

    await fillWhen(user, { start: '20:00', end: '18:00' });

    expect(await screen.findByText('End after the start, on the same day')).toBeInTheDocument();
    expect(calls.some((call) => call.path === '/api/rooms')).toBe(false);
  });

  it('opens filled in from a link, such as "Book a bigger room"', async () => {
    fakeApi(clubRoutes({ 'GET /api/rooms': () => ({ rooms: [room()] }) }));
    renderApp('/bookings/new?event=e1&day=2030-01-15&start=18:00&end=20:00&people=101');

    const form = await screen.findByRole('form', { name: 'When and how many' });
    expect(within(form).getByLabelText('Event')).toHaveValue('e1');
    expect(within(form).getByLabelText('Day')).toHaveValue('2030-01-15');
    expect(within(form).getByLabelText('From')).toHaveValue('18:00');
    expect(within(form).getByLabelText('Expected people')).toHaveValue(101);
  });

  it('starts from the preferred day and time of the event it was opened for', async () => {
    fakeApi(clubRoutes());
    renderApp('/bookings/new?event=e2');

    const form = await screen.findByRole('form', { name: 'When and how many' });
    expect(within(form).getByLabelText('Event')).toHaveValue('e2');
    // 13:30 UTC is 19:00 in IST.
    expect(within(form).getByLabelText('Day')).toHaveValue('2030-01-16');
    expect(within(form).getByLabelText('From')).toHaveValue('19:00');
  });

  it('needs an approved event to book a room for', async () => {
    const calls = fakeApi(clubRoutes({ 'GET /api/events': () => ({ events: [], page: 1, pageSize: 50, total: 0 }) }));
    renderApp('/bookings/new');

    expect(await screen.findByText('No approved event to book a room for')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request an event' })).toHaveAttribute('href', '/requests');
    expect(screen.queryByRole('form', { name: 'When and how many' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.path === '/api/rooms')).toBe(false);
  });

  it('asks which event the room is for', async () => {
    const calls = fakeApi(clubRoutes());
    const user = userEvent.setup();
    renderApp('/bookings/new');

    const form = await screen.findByRole('form', { name: 'When and how many' });
    await user.type(within(form).getByLabelText('Day'), '2030-01-15');
    await user.type(within(form).getByLabelText('From'), '17:30');
    await user.type(within(form).getByLabelText('To'), '20:30');
    await user.type(within(form).getByLabelText('Expected people'), '300');
    await user.click(within(form).getByRole('button', { name: 'Find free rooms' }));

    expect(await within(form).findByText('Pick the event the room is for')).toBeInTheDocument();
    expect(calls.some((call) => call.path === '/api/rooms')).toBe(false);
  });

  it('is not offered to students', async () => {
    const calls = fakeApi(signedInAs(users.student));
    renderApp('/bookings/new');

    expect(await screen.findByText('This page is not available for your account')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Room bookings' })).not.toBeInTheDocument();
    // Signing in, and the bell's unread count: nothing of the page itself.
    expect(calls.map((call) => call.path)).toEqual(['/api/auth/me', '/api/notifications/count']);
  });
});

describe('reviewing and cancelling bookings', () => {
  const adminRoutes = (extra) => ({
    ...signedInAs(users.admin),
    'GET /api/bookings': ({ query }) => ({ bookings: query.status === 'pending' || !query.status ? [booking()] : [] }),
    ...extra,
  });

  it('lets an admin approve with an optional note', async () => {
    const calls = fakeApi(adminRoutes({ 'POST /api/bookings/:id/approve': () => booking({ status: 'approved' }) }));
    const user = userEvent.setup();
    renderApp('/bookings');

    const pending = (await screen.findByRole('heading', { name: 'Waiting for review' })).closest('section');
    await user.click(await within(pending).findByRole('button', { name: 'Approve' }));

    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    expect(posts(calls)[0]).toMatchObject({ path: '/api/bookings/b1/approve', body: {} });
  });

  it('needs a reason to reject', async () => {
    const calls = fakeApi(adminRoutes({ 'POST /api/bookings/:id/reject': () => booking({ status: 'rejected' }) }));
    const user = userEvent.setup();
    renderApp('/bookings');

    const pending = (await screen.findByRole('heading', { name: 'Waiting for review' })).closest('section');
    await user.click(await within(pending).findByRole('button', { name: 'Reject' }));
    expect(within(pending).getByText('Give the club a reason')).toBeInTheDocument();
    expect(posts(calls)).toHaveLength(0);

    await user.type(within(pending).getByLabelText('Note to the organiser'), 'The OAT is closed for repairs');
    await user.click(within(pending).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    expect(posts(calls)[0]).toMatchObject({ path: '/api/bookings/b1/reject', body: { note: 'The OAT is closed for repairs' } });
  });

  it('explains an approval that lost to an overlapping booking', async () => {
    fakeApi(
      adminRoutes({
        'POST /api/bookings/:id/approve': () =>
          apiError(409, 'booking_conflict', 'The room is already booked for an overlapping time slot', { requestId: 'req-7' }),
      }),
    );
    const user = userEvent.setup();
    renderApp('/bookings');

    const pending = (await screen.findByRole('heading', { name: 'Waiting for review' })).closest('section');
    await user.click(await within(pending).findByRole('button', { name: 'Approve' }));

    const alert = await within(pending).findByRole('alert');
    expect(alert).toHaveTextContent('Another booking for this room at an overlapping time was approved first');
    expect(alert).toHaveTextContent('req-7');
  });

  it('shows why a club cannot cancel a booking that holds event slots', async () => {
    fakeApi({
      ...signedInAs(users.club),
      'GET /api/bookings': () => ({ bookings: [booking({ status: 'approved' })] }),
      'POST /api/bookings/:id/cancel': () =>
        apiError(409, 'booking_has_slots', 'This booking holds 2 event slots; move or remove them first'),
    });
    const user = userEvent.setup();
    renderApp('/bookings');

    await user.click(await screen.findByRole('button', { name: 'Cancel booking' }));
    await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This booking holds 2 event slots; move or remove them first');
    expect(screen.queryByRole('heading', { name: 'Waiting for review' })).not.toBeInTheDocument();
  });
});
