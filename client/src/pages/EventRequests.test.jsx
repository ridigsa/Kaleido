import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';
import { approvedReview, eventCard, eventPage } from '../test/fixtures.js';

// The club's own list: every request, whatever its review.
const request = (overrides) =>
  eventCard({
    startsAt: null,
    endsAt: null,
    slotCount: 0,
    venues: [],
    seats: { registered: 0, capacity: 0 },
    ...overrides,
  });

const waiting = { status: 'pending', note: null, at: null };
const turnedDown = { status: 'rejected', note: 'Clashes with the main stage show', at: '2027-01-02T05:00:00.000Z' };

const existing = () => [
  request({
    id: 'e1',
    title: 'Street Play Night',
    review: approvedReview,
    startsAt: '2030-01-15T12:30:00.000Z',
    endsAt: '2030-01-15T14:30:00.000Z',
    slotCount: 1,
  }),
  request({ id: 'e2', title: 'Midnight Bonfire Jam', review: turnedDown }),
  request({ id: 'e3', title: 'Robotics Showcase', review: waiting, preferredStartsAt: '2030-01-16T09:30:00.000Z' }),
];

const booking = (overrides) => ({
  id: 'b1',
  room: { id: 'r1', name: 'Auditorium', building: null, capacity: 800 },
  title: 'Street Play Night',
  purpose: 'Street Play Night',
  startsAt: '2030-01-15T12:00:00.000Z',
  endsAt: '2030-01-15T15:00:00.000Z',
  expectedHeadcount: 300,
  status: 'approved',
  event: { id: 'e1', title: 'Street Play Night' },
  ...overrides,
});

const sentPage = eventPage({ id: 'e-new', title: 'Hack the Fest', canManage: true, slots: [], review: waiting });

// The list grows as requests are sent, the way the server's would.
function requestRoutes(extra = {}) {
  const events = existing();
  return {
    ...signedInAs(users.club),
    'GET /api/events': () => ({ events, page: 1, pageSize: 50, total: events.length }),
    'POST /api/events': ({ body }) => {
      events.push(
        request({ id: 'e-new', title: body.title, review: waiting, preferredStartsAt: body.preferredStartsAt }),
      );
      return sentPage;
    },
    'GET /api/bookings': () => ({
      bookings: [
        booking({
          id: 'b-old',
          room: { id: 'r2', name: 'Seminar Hall' },
          startsAt: '2020-01-15T12:00:00.000Z',
          endsAt: '2020-01-15T15:00:00.000Z',
        }),
        booking(),
      ],
    }),
    ...extra,
  };
}

const posts = (calls) => calls.filter((call) => call.method === 'POST');
const section = (name) => screen.getByRole('heading', { name }).closest('section');
const stat = (label) => screen.getByText(label, { selector: 'dt' }).closest('.stat-card');

describe('event requests', () => {
  it("shows where each request stands, with the admin's note and a way to book a room once approved", async () => {
    fakeApi(requestRoutes());
    renderApp('/requests');

    const table = await screen.findByRole('table');
    expect(stat('Pending')).toHaveTextContent('1');
    expect(stat('Approved')).toHaveTextContent('1');
    expect(stat('Rejected')).toHaveTextContent('1');

    const approved = within(table).getByRole('row', { name: /Street Play Night/ });
    expect(approved).toHaveTextContent('Approved');
    expect(within(approved).getByRole('link', { name: 'Book a room for Street Play Night' })).toHaveAttribute(
      'href',
      '/bookings/new?event=e1',
    );
    const rejected = within(table).getByRole('row', { name: /Midnight Bonfire Jam/ });
    expect(rejected).toHaveTextContent('Not approved');
    expect(rejected).toHaveTextContent('Admin’s note: Clashes with the main stage show');
    expect(within(rejected).queryByRole('link', { name: /Book a room/ })).not.toBeInTheDocument();
    const pending = within(table).getByRole('row', { name: /Robotics Showcase/ });
    expect(pending).toHaveTextContent('Waiting for approval');
    expect(pending).toHaveTextContent(/Preferred .*16 Jan/);
    expect(within(pending).queryByRole('link', { name: /Book a room/ })).not.toBeInTheDocument();

    // Room bookings still to come; the bookings page has the rest.
    const rooms = section('Room bookings');
    expect(await within(rooms).findByText('Auditorium')).toBeInTheDocument();
    expect(within(rooms).queryByText('Seminar Hall')).not.toBeInTheDocument();
    expect(within(rooms).getByRole('link', { name: 'All room bookings' })).toHaveAttribute('href', '/bookings');
  });

  it('sends the type, fee and preferred time the API way, then lists the request as waiting', async () => {
    const calls = fakeApi(requestRoutes());
    const user = userEvent.setup();
    renderApp('/requests');

    const form = await screen.findByRole('form', { name: 'New request' });
    await user.type(within(form).getByLabelText('Event name'), 'Hack the Fest');
    await user.selectOptions(within(form).getByLabelText('Type of event'), 'competition');
    await user.clear(within(form).getByLabelText('Entry fee in rupees'));
    await user.type(within(form).getByLabelText('Entry fee in rupees'), '200');
    expect(
      within(form).getByText('This is a paid event, so every registration gets a pass anyway.'),
    ).toBeInTheDocument();
    const when = within(form).getByRole('group', { name: 'When you would like it' });
    await user.type(within(when).getByLabelText('Preferred day'), '2030-01-15');
    await user.type(within(when).getByLabelText('Preferred time'), '18:00');
    await user.click(within(form).getByRole('button', { name: 'Send request' }));

    expect(await screen.findByRole('status')).toHaveTextContent(/Sent .Hack the Fest./);
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    // 18:00 in IST is 12:30 UTC.
    expect(posts(calls)[0].body).toEqual({
      title: 'Hack the Fest',
      eventType: 'competition',
      preferredStartsAt: '2030-01-15T12:30:00.000Z',
      details: '',
      feePaise: 20000,
      studentPasses: false,
    });
    // The form is ready for the next one, and the list shows this one waiting.
    expect(within(form).getByLabelText('Event name')).toHaveValue('');
    const row = await screen.findByRole('row', { name: /Hack the Fest/ });
    expect(row).toHaveTextContent('Waiting for approval');
    await waitFor(() => expect(stat('Pending')).toHaveTextContent('2'));
  });

  it('checks a chosen poster, then uploads it once the request is in', async () => {
    const calls = fakeApi(
      requestRoutes({
        'PUT /api/events/:id/poster': () => ({ ...sentPage, posterUrl: '/api/events/e-new/poster?v=1' }),
      }),
    );
    const user = userEvent.setup({ applyAccept: false });
    renderApp('/requests');

    const form = await screen.findByRole('form', { name: 'New request' });
    await user.type(within(form).getByLabelText('Event name'), 'Hack the Fest');
    const input = within(form).getByLabelText('Poster (optional)');
    await user.upload(input, new File(['%PDF'], 'poster.pdf', { type: 'application/pdf' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('Choose a JPEG, PNG or WebP image.');
    const poster = new File(['png'], 'poster.png', { type: 'image/png' });
    await user.upload(input, poster);
    expect(within(form).queryByRole('alert')).not.toBeInTheDocument();
    await user.click(within(form).getByRole('button', { name: 'Send request' }));

    expect(await screen.findByRole('status')).toHaveTextContent(/Sent .Hack the Fest./);
    const writes = calls.filter((call) => call.method !== 'GET');
    expect(writes.map((call) => `${call.method} ${call.path}`)).toEqual([
      'POST /api/events',
      'PUT /api/events/e-new/poster',
    ]);
    expect(writes[1].body).toBe(poster);
  });

  it('keeps the request when only the poster fails, and says so', async () => {
    fakeApi(
      requestRoutes({
        'PUT /api/events/:id/poster': () => apiError(422, 'validation_failed', 'That file is not an image.'),
      }),
    );
    const user = userEvent.setup();
    renderApp('/requests');

    const form = await screen.findByRole('form', { name: 'New request' });
    await user.type(within(form).getByLabelText('Event name'), 'Hack the Fest');
    await user.upload(
      within(form).getByLabelText('Poster (optional)'),
      new File(['png'], 'poster.png', { type: 'image/png' }),
    );
    await user.click(within(form).getByRole('button', { name: 'Send request' }));

    expect(await screen.findByRole('status')).toHaveTextContent(/Sent .Hack the Fest./);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The poster didn’t upload: That file is not an image. Add it from My events.',
    );
  });

  it('leaves the preferred time out when none is given', async () => {
    const calls = fakeApi(requestRoutes());
    const user = userEvent.setup();
    renderApp('/requests');

    await user.type(await screen.findByLabelText('Event name'), 'Open Mic Evening');
    await user.click(screen.getByRole('button', { name: 'Send request' }));

    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    expect(posts(calls)[0].body).toMatchObject({ eventType: 'other', preferredStartsAt: null, feePaise: 0 });
  });

  it('needs a name, and a day for a preferred time', async () => {
    const calls = fakeApi(requestRoutes());
    const user = userEvent.setup();
    renderApp('/requests');

    await user.type(await screen.findByLabelText('Preferred time'), '18:00');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('Give the event a name')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Event name'), 'Hack the Fest');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('Pick the day too, or clear the time')).toBeInTheDocument();
    expect(posts(calls)).toHaveLength(0);
  });

  it('opens from the old new-event address', async () => {
    fakeApi(requestRoutes());
    renderApp('/manage/new');

    expect(await screen.findByRole('heading', { name: 'Event requests', level: 1 })).toBeInTheDocument();
  });
});
