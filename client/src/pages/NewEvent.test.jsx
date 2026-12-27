import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';
import { eventPage } from '../test/fixtures.js';

const clubBooking = {
  id: 'b1',
  room: { id: 'r1', name: 'Auditorium', building: null, capacity: 800 },
  startsAt: '2030-01-15T11:30:00.000Z',
  endsAt: '2030-01-15T15:00:00.000Z',
  status: 'approved',
  requestedBy: { id: users.club.id, name: users.club.fullName, orgName: users.club.orgName },
};

describe('creating an event', () => {
  it('fills a slot from the chosen booking and sends fee and times the API way', async () => {
    const calls = fakeApi({
      ...signedInAs(users.club),
      'GET /api/bookings': () => ({ bookings: [clubBooking] }),
      'POST /api/events': () => eventPage({ id: 'e-new', canManage: true }),
      'GET /api/events/:id': () => eventPage({ id: 'e-new', canManage: true }),
      'GET /api/events/:id/footfall': () => ({ event: {}, total: { checkedIn: 0, registeredWithoutPass: 0, footfall: 0 }, bySlot: [], byHour: [] }),
    });
    const user = userEvent.setup();
    renderApp('/manage/new');

    await user.type(await screen.findByLabelText('Event name'), 'Hack the Fest');
    await user.clear(screen.getByLabelText('Entry fee in rupees'));
    await user.type(screen.getByLabelText('Entry fee in rupees'), '200');
    expect(screen.getByText('This is a paid event, so every registration gets a pass anyway.')).toBeInTheDocument();

    const slot = screen.getByRole('group', { name: 'Slots' });
    await user.selectOptions(within(slot).getByLabelText('Room booking'), 'b1');
    // 11:30Z to 15:00Z is 17:00 to 20:30 in IST.
    expect(within(slot).getByLabelText('Day')).toHaveValue('2030-01-15');
    expect(within(slot).getByLabelText('From')).toHaveValue('17:00');
    expect(within(slot).getByLabelText('To')).toHaveValue('20:30');
    await user.clear(within(slot).getByLabelText('From'));
    await user.type(within(slot).getByLabelText('From'), '18:00');
    await user.click(screen.getByRole('button', { name: 'Create event' }));

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeInTheDocument();
    await waitFor(() => expect(calls.some((call) => call.method === 'POST')).toBe(true));
    expect(calls.find((call) => call.method === 'POST').body).toEqual({
      title: 'Hack the Fest',
      details: '',
      feePaise: 20000,
      studentPasses: false,
      slots: [{ bookingId: 'b1', startsAt: '2030-01-15T12:30:00.000Z', endsAt: '2030-01-15T15:00:00.000Z' }],
    });
  });

  it('asks for a room booking first when there is none', async () => {
    fakeApi({ ...signedInAs(users.club), 'GET /api/bookings': () => ({ bookings: [] }) });
    renderApp('/manage/new');

    expect(await screen.findByText(/Slots go inside an approved room booking/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request a room' })).toHaveAttribute('href', '/bookings/new');
  });

  it('needs every slot to have a booking and a time', async () => {
    const calls = fakeApi({ ...signedInAs(users.club), 'GET /api/bookings': () => ({ bookings: [clubBooking] }) });
    const user = userEvent.setup();
    renderApp('/manage/new');

    await user.type(await screen.findByLabelText('Event name'), 'Hack the Fest');
    await user.click(screen.getByRole('button', { name: 'Create event' }));

    expect(await screen.findByText('Pick one of your approved room bookings')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });
});
