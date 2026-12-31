import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';

const slot = (id, number, startsAt, endsAt, extra = {}) => ({
  id,
  number,
  startsAt,
  endsAt,
  venue: { roomId: `r-${id}`, name: 'Open Air Theatre', building: 'Main campus' },
  registered: 12,
  capacity: 100,
  nearlyFull: false,
  ...extra,
});

const playNight = {
  id: 'e1',
  title: 'Street Play Night',
  slots: [
    slot('s1', 1, '2030-01-15T12:30:00.000Z', '2030-01-15T14:30:00.000Z', {
      registered: 46,
      capacity: 48,
      nearlyFull: true,
    }),
    slot('s2', 2, '2030-01-16T12:30:00.000Z', '2030-01-16T14:30:00.000Z'),
  ],
};
const quiz = {
  id: 'e2',
  title: 'Quiz Finals',
  slots: [slot('s9', 1, '2030-01-17T08:30:00.000Z', '2030-01-17T10:00:00.000Z')],
};

const card = (event, extra) => ({
  id: event.id,
  title: event.title,
  slotCount: event.slots.length,
  liveNow: false,
  endsAt: '2030-01-16T14:30:00.000Z',
  ...extra,
});
const eventList = {
  events: [
    card({ id: 'e0', title: 'Draft Event', slots: [] }),
    card(quiz, { endsAt: '2030-01-17T10:00:00.000Z' }),
    card(playNight, { liveNow: true }),
  ],
};

const attendee = (id, firstName, studentId, pass, extra = {}) => ({
  id,
  firstName,
  studentId,
  role: studentId ? 'student' : 'visitor',
  slot: { id: 's1', startsAt: '2030-01-15T12:30:00.000Z', endsAt: '2030-01-15T14:30:00.000Z' },
  registeredAt: '2030-01-10T05:00:00.000Z',
  pass,
  checkedInAt: null,
  ...extra,
});

const people = [
  attendee('a1', 'Arjun', null, 'used', { checkedInAt: '2030-01-15T12:40:00.000Z' }),
  attendee('a2', 'Meera', 'CS26BTECH0042', 'none'),
  attendee('a3', 'Zoya', null, 'ready', {
    slot: { id: 's2', startsAt: '2030-01-16T12:30:00.000Z', endsAt: '2030-01-16T14:30:00.000Z' },
  }),
];

const activity = {
  totals: { registrations: 186, passes: 120, checkedIn: 74 },
  latest: [
    {
      kind: 'checkedIn',
      at: '2030-01-15T12:40:00.000Z',
      registrationId: 'a1',
      firstName: 'Arjun',
      studentId: null,
      slot: people[0].slot,
    },
    {
      kind: 'registered',
      at: '2030-01-10T05:00:00.000Z',
      registrationId: 'a2',
      firstName: 'Meera',
      studentId: 'CS26BTECH0042',
      slot: people[1].slot,
    },
  ],
};

const regCalls = (calls) => calls.filter((call) => call.path.endsWith('/registrations'));

async function openPage(routes = {}, route = '/registrations') {
  const calls = fakeApi({
    ...signedInAs(users.club),
    'GET /api/events': () => eventList,
    'GET /api/events/:id': ({ params }) => (params.id === 'e2' ? quiz : playNight),
    'GET /api/events/:id/activity': () => activity,
    'GET /api/events/:id/registrations': ({ params }) =>
      params.id === 'e2'
        ? {
            registrations: [attendee('q1', 'Kabir', 'EE26BTECH0007', 'ready')],
            total: 1,
            page: 1,
            pageSize: 50,
            nextPage: null,
          }
        : { registrations: people, total: 3, page: 1, pageSize: 50, nextPage: null },
    ...routes,
  });
  const user = userEvent.setup();
  renderApp(route);
  await screen.findByRole('heading', { name: 'Registrations and passes' });
  return { calls, user };
}

const table = () => screen.findByRole('table');
const rows = async () =>
  within(await table())
    .getAllByRole('row')
    .slice(1);

describe('registrations and passes', () => {
  it('opens on the live event, listing first names, student IDs and passes', async () => {
    const { calls } = await openPage();

    const picker = await screen.findByLabelText('Event');
    expect(picker).toHaveValue('e1');
    expect(
      within(picker)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Quiz Finals', 'Street Play Night']);

    const [arjun, meera, zoya] = await rows();
    expect(arjun).toHaveTextContent('Arjun');
    expect(arjun).toHaveTextContent('Guest');
    expect(arjun).toHaveTextContent('Used');
    expect(arjun).toHaveTextContent('Tue, 15 Jan, 18:10');
    expect(meera).toHaveTextContent('CS26BTECH0042');
    expect(meera).toHaveTextContent('No pass needed');
    expect(meera).toHaveTextContent('Slot 1');
    expect(zoya).toHaveTextContent('Ready');
    expect(zoya).toHaveTextContent('Slot 2');
    expect(screen.getByText('3 registrations')).toBeInTheDocument();

    expect(screen.getByText('Registrations', { selector: '.stat-card-label' }).closest('.stat-card')).toHaveTextContent(
      '186',
    );
    expect(screen.getByText('Passes issued').closest('.stat-card')).toHaveTextContent('120');
    expect(screen.getByText('Checked in', { selector: '.stat-card-label' }).closest('.stat-card')).toHaveTextContent(
      '74',
    );
    expect(regCalls(calls)[0]).toMatchObject({
      path: '/api/events/e1/registrations',
      query: { pass: 'all', page: '1', pageSize: '50' },
    });
  });

  it('narrows by pass, slot and search, and shows everyone again', async () => {
    const { calls, user } = await openPage();
    await table();

    await user.click(screen.getByRole('button', { name: 'Used' }));
    await waitFor(() => expect(regCalls(calls).at(-1).query).toMatchObject({ pass: 'used' }));

    await user.selectOptions(screen.getByLabelText('Slot'), 's2');
    await waitFor(() => expect(regCalls(calls).at(-1).query).toMatchObject({ pass: 'used', slotId: 's2' }));

    await user.type(screen.getByRole('searchbox', { name: 'Search registrations' }), '  mee {Enter}');
    await waitFor(() => expect(regCalls(calls).at(-1).query).toMatchObject({ pass: 'used', slotId: 's2', q: 'mee' }));
  });

  it('says when nobody matches, with a way back to everyone', async () => {
    const { calls, user } = await openPage({
      'GET /api/events/:id/registrations': ({ query }) =>
        query.pass === 'unused'
          ? { registrations: [], total: 0, page: 1, pageSize: 50, nextPage: null }
          : { registrations: people, total: 3, page: 1, pageSize: 50, nextPage: null },
    });
    await table();

    await user.click(screen.getByRole('button', { name: 'Not used' }));
    await user.click(await screen.findByRole('button', { name: 'Show all' }));

    // Everyone again, from the first fetch.
    expect(await rows()).toHaveLength(3);
    expect(regCalls(calls).map((call) => call.query.pass)).toEqual(['all', 'unused']);
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows more on demand', async () => {
    const { calls, user } = await openPage({
      'GET /api/events/:id/registrations': ({ query }) =>
        query.page === '1'
          ? { registrations: people.slice(0, 2), total: 3, page: 1, pageSize: 50, nextPage: 2 }
          : { registrations: people.slice(2), total: 3, page: 2, pageSize: 50, nextPage: null },
    });
    expect(await rows()).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Show more' }));

    await waitFor(async () => expect(await rows()).toHaveLength(3));
    expect(regCalls(calls).at(-1).query.page).toBe('2');
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('switches events from the picker', async () => {
    const { user } = await openPage();
    await table();

    await user.selectOptions(screen.getByLabelText('Event'), 'e2');

    await waitFor(async () => expect((await rows()).map((row) => row.cells[0].textContent)).toEqual(['Kabir']));
    expect(screen.getByLabelText('Event')).toHaveValue('e2');
  });

  it('says so when no event has slots yet', async () => {
    await openPage({ 'GET /api/events': () => ({ events: [card({ id: 'e0', title: 'Draft Event', slots: [] })] }) });
    expect(await screen.findByText('No registrations yet')).toBeInTheDocument();
    expect(screen.getByText('People show up here as they register for your slots.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Event')).not.toBeInTheDocument();
  });
});

describe('download list', () => {
  let clicked;
  beforeEach(() => {
    clicked = [];
    URL.createObjectURL = vi.fn(() => 'blob:registrations');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() {
      clicked.push({ href: this.href, download: this.download });
    });
  });
  afterEach(() => {
    delete URL.createObjectURL;
    delete URL.revokeObjectURL;
  });

  it('downloads the rows on screen, filters and all, as a CSV named after the event', async () => {
    const { calls, user } = await openPage({
      'GET /api/events/:id/registrations.csv': () =>
        new Response('First name\r\nArjun\r\n', { status: 200, headers: { 'content-type': 'text/csv' } }),
    });
    await table();
    await user.click(screen.getByRole('button', { name: 'Used' }));

    await user.click(screen.getByRole('button', { name: /Download list/ }));

    await waitFor(() =>
      expect(clicked).toEqual([{ href: 'blob:registrations', download: 'street-play-night-registrations.csv' }]),
    );
    expect(calls.find((call) => call.path.endsWith('.csv'))).toMatchObject({
      path: '/api/events/e1/registrations.csv',
      query: { pass: 'used' },
    });
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:registrations');
  });
});

describe('slots, latest and pass lookup', () => {
  it('shows each slot against its seats, with the 95% note and no room link', async () => {
    await openPage();
    const slots = within(await screen.findByRole('list', { name: 'Seats by slot' })).getAllByRole('listitem');
    expect(slots[0]).toHaveTextContent('46 of 48');
    expect(within(slots[0]).getByRole('note')).toHaveTextContent('Slot 1 is 46/48 full.');
    expect(slots[1]).toHaveTextContent('12 of 100');
    expect(within(slots[1]).queryByRole('note')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /bigger room/i })).not.toBeInTheDocument();
  });

  it('lists the newest registrations and check-ins', async () => {
    await openPage();
    const latest = (await screen.findByRole('heading', { name: 'Latest' })).closest('section');
    const items = await within(latest).findAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Checked in');
    expect(items[0]).toHaveTextContent('Arjun');
    expect(items[0]).toHaveTextContent('Guest');
    expect(items[1]).toHaveTextContent('Registered');
    expect(items[1]).toHaveTextContent('Meera CS26BTECH0042');
  });

  it('looks up a pass by first name and student ID, with a new QR as the only action', async () => {
    const { user } = await openPage({
      'GET /api/passes/lookup': () => ({
        pass: {
          id: 'p1',
          code: '3F9A2-7C41B',
          status: 'active',
          version: 1,
          holder: { id: 'u1', firstName: 'Meera', studentId: 'CS26BTECH0042', role: 'student' },
          event: { id: 'e1', title: 'Street Play Night' },
          slot: people[1].slot,
        },
        checkedInToday: null,
      }),
    });
    const form = await screen.findByRole('form', { name: 'Look up a pass' });
    await user.type(within(form).getByLabelText('Pass code'), '3F9A27C41B');
    await user.click(within(form).getByRole('button', { name: 'Look up' }));

    const details = (await screen.findByText('Not checked in today')).closest('.pass-details');
    expect(details).toHaveTextContent('Meera · CS26BTECH0042');
    expect(
      within(details)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Issue a new QR']);
  });
});

describe('who sees it', () => {
  it('is refused to attendees', async () => {
    fakeApi({ ...signedInAs(users.student) });
    renderApp('/registrations');
    expect(await screen.findByText('This page is not available for your account')).toBeInTheDocument();
  });
});
