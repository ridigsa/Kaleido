import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { festDayKey } from '../format.js';
import { apiError, fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';

const today = festDayKey(new Date());
const nextDay = festDayKey(new Date(Date.now() + 2 * 86_400_000));
const at = (day, time) => new Date(`${day}T${time}:00+05:30`).toISOString();

const room = (overrides) => ({
  id: 'r1',
  name: 'Auditorium',
  building: 'Main block',
  kind: 'auditorium',
  capacity: 300,
  amenities: ['stage', 'sound'],
  isActive: true,
  isHeadline: true,
  ...overrides,
});

const rooms = [
  room(),
  room({
    id: 'r2',
    name: 'Seminar Hall 2',
    building: 'I block',
    kind: 'seminar_hall',
    capacity: 80,
    isHeadline: false,
  }),
  room({ id: 'r3', name: 'Lab 4', building: 'J block', kind: 'lab', capacity: 40, isHeadline: false, isActive: false }),
];

const timetableFor = (day) => ({
  day,
  rooms:
    day === today
      ? [
          {
            ...rooms[0],
            bookings: [
              {
                id: 'b1',
                title: 'Street Play booking',
                eventId: 'e1',
                eventTitle: 'Street Play Night',
                organiser: 'Dramatics Club',
                startsAt: at(day, '18:00'),
                endsAt: at(day, '20:00'),
              },
            ],
          },
          {
            ...rooms[1],
            bookings: [
              {
                id: 'b2',
                title: 'Quiz booking',
                eventId: 'e2',
                eventTitle: 'Quiz Finals',
                organiser: 'Quiz Club',
                startsAt: at(day, '10:00'),
                endsAt: at(day, '12:30'),
              },
            ],
          },
        ]
      : [],
  today: { bookedRooms: 2, freeNow: 61 },
});

async function openRooms(extra = {}) {
  const calls = fakeApi({
    ...signedInAs(users.admin),
    'GET /api/rooms': () => ({ rooms }),
    'GET /api/rooms/timetable': ({ query }) => timetableFor(query.day),
    'GET /api/events/days': () => ({ days: [{ day: nextDay, events: 4 }] }),
    ...extra,
  });
  const user = userEvent.setup();
  renderApp('/rooms');
  await screen.findByRole('cell', { name: 'Seminar hall' });
  return { calls, user };
}

const statCard = (label) => screen.getByText(label, { selector: '.stat-card-label' }).closest('.stat-card');
const card = (name) => screen.getByRole('heading', { name }).closest('section');
const roomRows = () =>
  within(card('All rooms'))
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getByRole('rowheader').firstChild.textContent);

describe('Rooms for admins', () => {
  it('counts the open rooms, those booked today and those free now', async () => {
    await openRooms();
    expect(await screen.findByText('Booked today')).toBeInTheDocument();
    expect(statCard('Rooms')).toHaveTextContent('2');
    expect(statCard('Rooms')).toHaveTextContent('1 switched off');
    expect(statCard('Booked today')).toHaveTextContent('2');
    expect(statCard('Free now')).toHaveTextContent('61');
  });

  it('lists every room, the headline venue marked and the switched-off one shown as off', async () => {
    await openRooms();
    // By name, though the server sends the smallest room first.
    expect(roomRows()).toEqual(['Auditorium', 'Lab 4', 'Seminar Hall 2']);
    const rows = within(card('All rooms')).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Headline venue');
    expect(rows[3]).not.toHaveTextContent('Headline venue');
    expect(rows[2]).toHaveTextContent('Off');
    expect(rows[2]).toHaveClass('is-past');
    expect(rows[3]).not.toHaveClass('is-past');
    expect(within(rows[2]).getByRole('button', { name: 'Switch on Lab 4' })).toBeInTheDocument();
  });

  it('narrows the rooms and the timetable by kind and by search', async () => {
    const { user } = await openRooms();
    await screen.findByRole('link', { name: /Quiz Finals/ });

    await user.click(
      within(screen.getByRole('group', { name: 'Kind of room' })).getByRole('button', { name: 'Seminar hall' }),
    );
    expect(roomRows()).toEqual(['Seminar Hall 2']);
    expect(within(card('Timetable')).queryByRole('link', { name: /Street Play Night/ })).toBeNull();
    expect(within(card('Timetable')).getByRole('link', { name: /Quiz Finals/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'All' }));
    await user.type(screen.getByLabelText('Search'), 'j block');
    expect(roomRows()).toEqual(['Lab 4']);
    // Lab 4 has nothing booked: the timetable says the search hid the rest.
    expect(within(card('Timetable')).getByText('None of the rooms booked that day match.')).toBeInTheDocument();
  });

  it('changes a room in place', async () => {
    const { calls, user } = await openRooms({ 'PATCH /api/rooms/:id': ({ body }) => ({ ...rooms[1], ...body }) });
    await user.click(screen.getByRole('button', { name: 'Edit Seminar Hall 2' }));

    const form = screen.getByRole('group', { name: 'Change Seminar Hall 2' });
    await user.clear(within(form).getByLabelText('Seats'));
    await user.type(within(form).getByLabelText('Seats'), '90');
    await user.clear(within(form).getByLabelText('Amenities'));
    await user.type(within(form).getByLabelText('Amenities'), 'Projector,  AC ,');
    await user.click(within(form).getByRole('button', { name: 'Save' }));

    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch.path).toBe('/api/rooms/r2');
    expect(patch.body).toEqual({
      name: 'Seminar Hall 2',
      building: 'I block',
      kind: 'seminar_hall',
      capacity: 90,
      amenities: ['projector', 'ac'],
    });
  });

  it('switches a room off, and says which bookings stop it when it has some ahead', async () => {
    const { calls, user } = await openRooms({
      'PATCH /api/rooms/:id': ({ params }) =>
        params.id === 'r1'
          ? apiError(
              409,
              'room_has_bookings',
              "Auditorium can't be switched off: it has 1 booking still to come: Street Play booking (12 Jan, 18:00)",
            )
          : { ...rooms[1], isActive: false },
    });

    await user.click(screen.getByRole('button', { name: 'Switch off Seminar Hall 2' }));
    expect(calls.find((call) => call.method === 'PATCH' && call.path === '/api/rooms/r2').body).toEqual({
      isActive: false,
    });

    await user.click(screen.getByRole('button', { name: 'Switch off Auditorium' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Street Play booking (12 Jan, 18:00)');
    expect(alert).toHaveTextContent('room_has_bookings');
  });

  it('adds a room, and checks the name and seats first', async () => {
    const { calls, user } = await openRooms({
      'POST /api/rooms': ({ body }) => ({ id: 'r9', isActive: true, isHeadline: false, building: null, ...body }),
    });
    const form = screen.getByRole('form', { name: 'Add a room' });

    await user.type(within(form).getByLabelText('Name'), 'G');
    await user.type(within(form).getByLabelText('Seats'), 'lots');
    await user.click(within(form).getByRole('button', { name: 'Add room' }));
    expect(within(form).getByText('Give the room a name of at least 2 letters')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST')).toBe(false);

    await user.type(within(form).getByLabelText('Name'), '-12');
    await user.clear(within(form).getByLabelText('Seats'));
    await user.type(within(form).getByLabelText('Seats'), '60');
    await user.selectOptions(within(form).getByLabelText('Kind'), 'Lab');
    await user.type(within(form).getByLabelText('Building'), 'G block');
    await user.click(within(form).getByRole('button', { name: 'Add room' }));

    expect(await within(form).findByText('Added G-12.')).toBeInTheDocument();
    expect(calls.find((call) => call.method === 'POST').body).toEqual({
      name: 'G-12',
      building: 'G block',
      kind: 'lab',
      capacity: 60,
      amenities: [],
    });
  });

  it("shows the day's timetable, each booking a bar named for its event, and another day on request", async () => {
    const { calls, user } = await openRooms();
    const timetable = card('Timetable');

    const bar = await within(timetable).findByRole('link', { name: 'Street Play Night, 18:00–20:00, Dramatics Club' });
    expect(bar).toHaveAttribute('href', '/bookings?status=approved');
    // 08:00 to 23:00 is 15 hours, so 18:00 sits two thirds along.
    expect(parseFloat(bar.style.left)).toBeCloseTo((10 / 15) * 100, 3);
    expect(within(timetable).getByRole('link', { name: 'Quiz Finals, 10:00–12:30, Quiz Club' })).toBeInTheDocument();

    await user.selectOptions(within(timetable).getByLabelText('Day'), nextDay);
    expect(await within(timetable).findByText('No rooms booked that day.')).toBeInTheDocument();
    expect(calls.filter((call) => call.path === '/api/rooms/timetable').map((call) => call.query.day)).toEqual([
      today,
      nextDay,
    ]);
  });
});
