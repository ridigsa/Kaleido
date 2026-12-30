import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';
import { eventCard, eventPage, host, slot } from '../test/fixtures.js';

const listOf = (events, { page = 1, total = events.length } = {}) => ({ events, page, pageSize: 24, total });
const eventCalls = (calls) => calls.filter((call) => call.method === 'GET' && call.path === '/api/events');

const headliner = eventCard({ id: 'h1', title: 'Main Stage Night', headliner: true, venues: ['Auditorium'] });
const clubEvent = eventCard();
const deptEvent = eventCard({
  id: 'd1',
  title: 'Coding Marathon',
  feePaise: 20000,
  host: { ...host, id: 'u-dept', orgName: 'Department of Computer Science', orgType: 'department' },
});
const days = { days: [{ day: '2027-01-15', events: 3 }, { day: '2027-01-16', events: 1 }] };

// The real API: show=headliners gives only those; otherwise everything.
function browseRoutes(extra = {}) {
  return {
    'GET /api/events/days': () => days,
    'GET /api/events': ({ query }) => {
      if (query.show === 'headliners') return listOf([headliner]);
      if (query.show === 'departments') return listOf([deptEvent]);
      if (query.q === 'nothing-like-this') return listOf([]);
      return listOf([headliner, clubEvent, deptEvent]);
    },
    ...extra,
  };
}

const section = (name) => screen.getByRole('heading', { name, level: 2 }).closest('section');

describe('events', () => {
  it('shows headliners first, then clubs and departments, each with host, time, fee and seats', async () => {
    fakeApi({ ...signedInAs(users.student), 'GET /api/events/schedule': () => ({ registrations: [] }), ...browseRoutes() });
    renderApp('/events');

    await screen.findByRole('link', { name: 'Street Play Night' });
    const headliners = section('Headliners');
    const rest = section('Clubs and departments');
    expect(within(headliners).getByRole('link', { name: 'Main Stage Night' })).toBeInTheDocument();
    expect(within(rest).queryByRole('link', { name: 'Main Stage Night' })).not.toBeInTheDocument();

    const play = within(rest).getByRole('link', { name: 'Street Play Night' }).closest('li');
    expect(play).toHaveTextContent('Dramatics Club');
    expect(play).toHaveTextContent('Fri, 15 Jan, 18:00–20:00');
    expect(play).toHaveTextContent('Free');
    expect(play).toHaveTextContent('Open Air Theatre');
    expect(play).toHaveTextContent('40 seats left');
    const marathon = within(rest).getByRole('link', { name: 'Coding Marathon' });
    expect(marathon.closest('li')).toHaveTextContent('₹200');
    expect(marathon).toHaveAttribute('href', '/events/d1');
  });

  it('says when an event is full or filling fast', async () => {
    fakeApi({
      ...signedInAs(users.visitor),
      'GET /api/events/days': () => days,
      'GET /api/events': ({ query }) =>
        query.show
          ? listOf([])
          : listOf([
              eventCard({ id: 'f1', title: 'Packed Show', seatsLeft: 0 }),
              eventCard({ id: 'f2', title: 'Busy Show', seatsLeft: 3, fillingFast: true }),
            ]),
    });
    renderApp('/events');

    expect((await screen.findByRole('link', { name: 'Packed Show' })).closest('li')).toHaveTextContent('Full');
    expect(screen.getByRole('link', { name: 'Busy Show' }).closest('li')).toHaveTextContent('Filling fast');
  });

  it('filters by search, fest day (in IST) and kind, keeping them in the address', async () => {
    const calls = fakeApi({ ...signedInAs(users.visitor), ...browseRoutes() });
    const user = userEvent.setup();
    renderApp('/events');
    await screen.findByRole('link', { name: 'Street Play Night' });

    const search = screen.getByRole('search', { name: 'Find events' });
    await user.type(within(search).getByLabelText('Search'), 'drama');
    await user.click(within(search).getByRole('button', { name: 'Search' }));
    await user.click(within(screen.getByRole('group', { name: 'Day' })).getByRole('button', { name: 'Fri, 15 Jan' }));

    await waitFor(() =>
      expect(eventCalls(calls).at(-1).query).toEqual({
        q: 'drama',
        // Midnight IST on the 15th to midnight IST after it.
        from: '2027-01-14T18:30:00.000Z',
        to: '2027-01-15T18:30:00.000Z',
        page: '1',
        pageSize: '24',
      }),
    );

    await user.click(within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name: 'Departments' }));
    await waitFor(() => expect(eventCalls(calls).at(-1).query.show).toBe('departments'));
    expect(await screen.findByRole('heading', { name: 'Departments', level: 2 })).toBeInTheDocument();
    // One kind chosen: no separate headliner row.
    expect(screen.queryByRole('heading', { name: 'Headliners', level: 2 })).not.toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name: 'Departments' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('groups by club or department on request', async () => {
    fakeApi({ ...signedInAs(users.student), ...browseRoutes() });
    const user = userEvent.setup();
    renderApp('/events');
    await screen.findByRole('link', { name: 'Street Play Night' });

    await user.click(within(screen.getByRole('group', { name: 'Group' })).getByRole('button', { name: 'By club' }));

    const rest = section('Clubs and departments');
    const drama = within(rest).getByRole('region', { name: 'Dramatics Club' });
    const dept = within(rest).getByRole('region', { name: 'Department of Computer Science' });
    expect(within(drama).getByRole('link', { name: 'Street Play Night' })).toBeInTheDocument();
    expect(within(dept).getByRole('link', { name: 'Coding Marathon' })).toBeInTheDocument();
  });

  it('loads more events on request', async () => {
    const calls = fakeApi({
      ...signedInAs(users.student),
      'GET /api/events/days': () => days,
      'GET /api/events': ({ query }) =>
        query.show
          ? listOf([])
          : listOf([eventCard({ id: `e-${query.page}`, title: `Event on page ${query.page}` })], {
              page: Number(query.page),
              total: 30,
            }),
    });
    const user = userEvent.setup();
    renderApp('/events');

    await screen.findByRole('link', { name: 'Event on page 1' });
    await user.click(screen.getByRole('button', { name: 'Show more events' }));

    expect(await screen.findByRole('link', { name: 'Event on page 2' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Event on page 1' })).toBeInTheDocument();
    expect(eventCalls(calls).at(-1).query.page).toBe('2');
  });

  it('offers to clear filters that match nothing', async () => {
    fakeApi({ ...signedInAs(users.student), ...browseRoutes() });
    const user = userEvent.setup();
    renderApp('/events?q=nothing-like-this');

    expect(await screen.findByText('No events match these filters')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));

    expect(await screen.findByRole('link', { name: 'Street Play Night' })).toBeInTheDocument();
    expect(screen.getByLabelText('Search')).toHaveValue('');
  });
});

describe('event drawer', () => {
  it('opens an event beside the list, registers, and closes back to the link', async () => {
    const calls = fakeApi({
      ...signedInAs(users.student),
      ...browseRoutes(),
      'GET /api/events/e1': () => eventPage(),
      'POST /api/events/e1/slots/s1/register': () => ({ id: 'reg1', pass: null }),
    });
    const user = userEvent.setup();
    renderApp('/events');

    const link = await screen.findByRole('link', { name: 'Street Play Night' });
    await user.click(link);

    const drawer = await screen.findByRole('dialog', { name: 'Street Play Night' });
    expect(within(drawer).getByText('Three short plays on the lawn.')).toBeInTheDocument();
    expect(within(drawer).getByRole('link', { name: 'Open full page' })).toHaveAttribute('href', '/events/e1');

    await user.click(within(drawer).getByRole('button', { name: 'Register for Slot 1' }));
    expect(await within(drawer).findByText(/You are registered/)).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST' && call.path === '/api/events/e1/slots/s1/register')).toBe(true);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('link', { name: 'Street Play Night' })).toHaveFocus();
  });

  it('opens from a shared link, and keeps Tab inside', async () => {
    fakeApi({
      ...signedInAs(users.visitor),
      ...browseRoutes(),
      'GET /api/events/e1': () => eventPage({ slots: [slot({ isRegistered: true })] }),
    });
    const user = userEvent.setup();
    renderApp('/events?event=e1');

    const drawer = await screen.findByRole('dialog', { name: 'Street Play Night' });
    expect(within(drawer).getByText('Registered')).toBeInTheDocument();

    const close = within(drawer).getByRole('button', { name: 'Close' });
    close.focus();
    await user.tab();
    await user.tab({ shift: true });
    await user.tab({ shift: true });
    expect(drawer.contains(document.activeElement)).toBe(true);
  });
});
