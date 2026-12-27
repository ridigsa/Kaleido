import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';
import { eventPage, slot } from '../test/fixtures.js';

// Two approved bookings of the club's: the slot's current one and a bigger room.
const approvedBookings = [
  {
    id: 'b-lawns',
    room: { id: 'r1', name: 'Library Lawns Stage', building: null, capacity: 100 },
    startsAt: '2030-01-15T11:30:00.000Z',
    endsAt: '2030-01-15T15:00:00.000Z',
    status: 'approved',
    requestedBy: { id: users.club.id, name: users.club.fullName, orgName: users.club.orgName },
  },
  {
    id: 'b-oat',
    room: { id: 'r2', name: 'OAT', building: null, capacity: 1500 },
    startsAt: '2030-01-15T11:30:00.000Z',
    endsAt: '2030-01-15T15:00:00.000Z',
    status: 'approved',
    requestedBy: { id: users.club.id, name: users.club.fullName, orgName: users.club.orgName },
  },
];

const organiserSlot = (overrides) =>
  slot({
    startsAt: '2030-01-15T12:30:00.000Z',
    endsAt: '2030-01-15T14:30:00.000Z',
    venue: { roomId: 'r1', name: 'Library Lawns Stage', building: null },
    bookingId: 'b-lawns',
    registered: 0,
    capacity: 100,
    nearlyFull: false,
    warning: null,
    ...overrides,
  });

const managedEvent = (overrides) =>
  eventPage({ canManage: true, settingsLocked: false, feePaise: 0, slots: [organiserSlot()], ...overrides });

const footfall = {
  event: { id: 'e1', title: 'Street Play Night' },
  total: { checkedIn: 40, registeredWithoutPass: 25, footfall: 65 },
  bySlot: [
    {
      slotId: 's1',
      number: 1,
      startsAt: '2030-01-15T12:30:00.000Z',
      endsAt: '2030-01-15T14:30:00.000Z',
      venue: 'Library Lawns Stage',
      registered: 70,
      capacity: 100,
      checkedIn: 40,
      registeredWithoutPass: 25,
      footfall: 65,
    },
  ],
  byHour: [
    { hour: '2030-01-15T12:30:00.000Z', checkedIn: 30, registeredWithoutPass: 25, footfall: 55 },
    { hour: '2030-01-15T13:30:00.000Z', checkedIn: 10, registeredWithoutPass: 0, footfall: 10 },
  ],
};

function manageRoutes(event, extra = {}) {
  return {
    ...signedInAs(users.club),
    'GET /api/events/:id': () => event,
    'GET /api/events/:id/footfall': () => footfall,
    'GET /api/bookings': () => ({ bookings: approvedBookings }),
    'GET /api/events/:id/poster': () => new Response(new Blob(['png'], { type: 'image/png' })),
    ...extra,
  };
}

const writes = (calls) => calls.filter((call) => call.method !== 'GET');

describe('managing an event', () => {
  // jsdom has no blob URLs; the poster needs them once one is uploaded.
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:poster');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    delete URL.createObjectURL;
    delete URL.revokeObjectURL;
  });

  it('sends only what changed, and keeps a locked fee out of reach', async () => {
    const event = managedEvent({ settingsLocked: true, feePaise: 15000 });
    const calls = fakeApi(manageRoutes(event, { 'PATCH /api/events/:id': ({ body }) => ({ ...event, ...body }) }));
    const user = userEvent.setup();
    renderApp('/manage/e1');

    const details = (await screen.findByRole('heading', { name: 'Details' })).closest('section');
    expect(within(details).queryByLabelText('Entry fee in rupees')).not.toBeInTheDocument();
    expect(details).toHaveTextContent('Entry fee ₹150 · student passes off. These are fixed now that people have registered');

    const title = within(details).getByLabelText('Event name');
    await user.clear(title);
    await user.type(title, 'Street Play Night: Encore');
    await user.click(within(details).getByRole('button', { name: 'Save details' }));

    expect(await within(details).findByRole('status')).toHaveTextContent('Saved.');
    expect(writes(calls)).toEqual([
      expect.objectContaining({ method: 'PATCH', path: '/api/events/e1', body: { title: 'Street Play Night: Encore' } }),
    ]);
  });

  it('turns a typed fee into paise', async () => {
    const event = managedEvent();
    const calls = fakeApi(manageRoutes(event, { 'PATCH /api/events/:id': ({ body }) => ({ ...event, ...body }) }));
    const user = userEvent.setup();
    renderApp('/manage/e1');

    const fee = await screen.findByLabelText('Entry fee in rupees');
    await user.clear(fee);
    await user.type(fee, '99.5');
    await user.click(screen.getByRole('button', { name: 'Save details' }));

    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(writes(calls)[0].body).toEqual({ feePaise: 9950 });
  });

  it('checks a poster before uploading it as the raw image', async () => {
    const event = managedEvent();
    const calls = fakeApi(
      manageRoutes(event, { 'PUT /api/events/:id/poster': () => ({ ...event, posterUrl: '/api/events/e1/poster?v=1' }) }),
    );
    const user = userEvent.setup({ applyAccept: false });
    renderApp('/manage/e1');

    const input = await screen.findByLabelText('Upload a poster');
    await user.upload(input, new File(['%PDF'], 'poster.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText('Choose a JPEG, PNG or WebP image.')).toBeInTheDocument();
    await user.upload(input, new File([new Uint8Array(1024 * 1024 + 1)], 'huge.png', { type: 'image/png' }));
    expect(await screen.findByText('Choose an image of 1 MB or less.')).toBeInTheDocument();
    expect(writes(calls)).toHaveLength(0);

    const poster = new File(['png'], 'poster.png', { type: 'image/png' });
    await user.upload(input, poster);

    expect(await screen.findByRole('img', { name: 'Poster for Street Play Night' })).toBeInTheDocument();
    expect(writes(calls)[0]).toMatchObject({ method: 'PUT', path: '/api/events/e1/poster', body: poster });
    expect(writes(calls)[0].headers['Content-Type']).toBe('image/png');
  });

  it('moves a slot to a bigger room by sending only the new booking', async () => {
    const event = managedEvent({ slots: [organiserSlot({ registered: 96, nearlyFull: true, warning: 'Slot 1 is 96/100 full. Consider booking a bigger room.' })] });
    const calls = fakeApi(
      manageRoutes(event, {
        'PATCH /api/events/:id/slots/:slotId': () =>
          managedEvent({ slots: [organiserSlot({ registered: 96, capacity: 1500, bookingId: 'b-oat', venue: { roomId: 'r2', name: 'OAT', building: null } })] }),
      }),
    );
    const user = userEvent.setup();
    renderApp('/manage/e1');

    const slots = (await screen.findByRole('heading', { name: 'Slots' })).closest('section');
    expect(within(slots).getByRole('note')).toHaveTextContent('Slot 1 is 96/100 full.');
    expect(within(slots).getByRole('button', { name: 'Remove' })).toBeDisabled();

    await user.click(within(slots).getByRole('button', { name: 'Change' }));
    const editor = await within(slots).findByRole('form', { name: 'Change slot 1' });
    await user.selectOptions(within(editor).getByLabelText('Room booking'), 'b-oat');
    await user.click(within(editor).getByRole('button', { name: 'Save slot' }));

    expect(await within(slots).findByText('96 of 1500 seats taken')).toBeInTheDocument();
    expect(writes(calls)).toEqual([
      expect.objectContaining({ method: 'PATCH', path: '/api/events/e1/slots/s1', body: { bookingId: 'b-oat' } }),
    ]);
  });

  it('shows the server reason when a slot cannot move', async () => {
    fakeApi(
      manageRoutes(managedEvent(), {
        'PATCH /api/events/:id/slots/:slotId': () =>
          apiError(409, 'booking_not_usable', 'The slot must fit inside its room booking, which runs from 15 Jan 17:00 to 15 Jan 20:30'),
      }),
    );
    const user = userEvent.setup();
    renderApp('/manage/e1');

    await user.click(await screen.findByRole('button', { name: 'Change' }));
    const editor = screen.getByRole('form', { name: 'Change slot 1' });
    await user.clear(within(editor).getByLabelText('To'));
    await user.type(within(editor).getByLabelText('To'), '21:00');
    await user.click(within(editor).getByRole('button', { name: 'Save slot' }));

    const alert = await within(editor).findByRole('alert');
    expect(alert).toHaveTextContent('The slot must fit inside its room booking');
    expect(alert).toHaveTextContent('booking_not_usable');
  });

  it('shows footfall in both parts, by slot and by hour', async () => {
    fakeApi(manageRoutes(managedEvent()));
    renderApp('/manage/e1');

    const section = (await screen.findByRole('heading', { name: 'Footfall' })).closest('section');
    const totals = await within(section).findByText('Checked in with a pass');
    expect(totals.closest('dl')).toHaveTextContent('Footfall65Checked in with a pass40Registered, no pass needed25');

    const byHour = within(section).getByRole('table', { name: 'By hour' });
    const rows = within(byHour).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('18:00–19:00');
    expect(rows[1]).toHaveTextContent('302555');
    expect(byHour).toHaveTextContent('Checked in');
    expect(byHour).toHaveTextContent('No pass needed');
  });

  it('is closed to a club that does not host the event', async () => {
    fakeApi({ ...signedInAs(users.club), 'GET /api/events/:id': () => eventPage({ canManage: false }) });
    renderApp('/manage/e1');

    expect(await screen.findByText(/Only the club or department hosting this event/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Details' })).not.toBeInTheDocument();
  });
});
