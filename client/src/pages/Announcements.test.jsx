import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';

const at = (time, day = '2026-12-31') => new Date(`${day}T${time}:00+05:30`).toISOString();
const notice = (id, fields) => ({
  id,
  body: 'Details to follow.',
  audience: 'everyone',
  postedBy: { id: 'u-admin', name: 'Fest Admin' },
  createdAt: at('07:00'),
  ...fields,
});
const showing = notice('a1', {
  title: 'Gate 2 closed',
  body: 'Use Gate 1 tonight.',
  status: 'showing',
  startsAt: at('10:00'),
  endsAt: at('23:00'),
});
const scheduled = notice('a2', {
  title: 'Prize giving at 9',
  audience: 'guests',
  status: 'scheduled',
  startsAt: at('20:00'),
  endsAt: at('22:00'),
});
const ended = notice('a3', {
  title: 'Food court opens late',
  audience: 'students',
  status: 'ended',
  startsAt: at('08:00', '2026-12-30'),
  endsAt: at('12:00', '2026-12-30'),
});
const all = [showing, scheduled, ended];

async function openPage(routes = {}) {
  const calls = fakeApi({
    ...signedInAs(users.admin),
    'GET /api/announcements/all': () => ({ announcements: all }),
    ...routes,
  });
  const user = userEvent.setup();
  renderApp('/announcements');
  await screen.findByRole('heading', { name: 'Announcements', level: 1 });
  return { calls, user };
}

const statValue = (label) =>
  screen.getByText(label, { selector: '.stat-card-label' }).closest('.stat-card').querySelector('.stat-card-value');
const card = (name) => screen.getByRole('heading', { name }).closest('section');
const posts = (calls, method, path) => calls.filter((call) => call.method === method && call.path === path);

describe('Announcements for admins', () => {
  it('counts what is showing, scheduled and ended', async () => {
    const more = (status, n) => Array.from({ length: n }, (_, i) => ({ ...scheduled, id: `${status}${i}`, status }));
    await openPage({
      'GET /api/announcements/all': () => ({
        announcements: [...more('showing', 1), ...more('scheduled', 2), ...more('ended', 3)],
      }),
    });
    await waitFor(() => expect(statValue('Showing now')).toHaveTextContent(/^1$/));
    expect(statValue('Scheduled')).toHaveTextContent(/^2$/);
    expect(statValue('Ended')).toHaveTextContent(/^3$/);
  });

  it('lists every announcement, and only a scheduled one can be edited', async () => {
    await openPage();
    await screen.findByText('Use Gate 1 tonight.', { selector: '.cell-sub' });

    const rows = within(card('All announcements')).getAllByRole('row').slice(1);
    expect(rows.map((row) => [...row.cells].map((cell) => cell.textContent))).toEqual([
      [
        'Gate 2 closedUse Gate 1 tonight.',
        'Everyone',
        'Thu, 31 Dec, 10:00',
        'Thu, 31 Dec, 23:00',
        'Fest Admin',
        'Showing',
        '',
      ],
      [
        'Prize giving at 9Details to follow.',
        'Guests',
        'Thu, 31 Dec, 20:00',
        'Thu, 31 Dec, 22:00',
        'Fest Admin',
        'Scheduled',
        'Edit',
      ],
      [
        'Food court opens lateDetails to follow.',
        'Students',
        'Wed, 30 Dec, 08:00',
        'Wed, 30 Dec, 12:00',
        'Fest Admin',
        'Ended',
        '',
      ],
    ]);
    // Only a scheduled one can be edited; an ended one fades.
    expect(within(card('All announcements')).getAllByRole('button')).toHaveLength(1);
    expect(rows[2]).toHaveClass('is-past');
  });

  it('ends one that is showing', async () => {
    const { calls, user } = await openPage({
      'POST /api/announcements/:id/end': ({ params }) => ({ ...showing, id: params.id, status: 'ended' }),
    });
    const now = card('Showing now');
    expect(await within(now).findByText('Gate 2 closed')).toBeInTheDocument();
    expect(now).toHaveTextContent('Everyone · until Thu, 31 Dec, 23:00');
    expect(now).not.toHaveTextContent('Prize giving');

    const listed = posts(calls, 'GET', '/api/announcements/all').length;
    await user.click(within(now).getByRole('button', { name: 'End “Gate 2 closed” now' }));
    await waitFor(() => expect(posts(calls, 'POST', '/api/announcements/a1/end')).toHaveLength(1));
    await waitFor(() => expect(posts(calls, 'GET', '/api/announcements/all').length).toBeGreaterThan(listed));
  });

  it('posts a new one for the group picked, with a preview as it will look', async () => {
    const { calls, user } = await openPage({
      'POST /api/announcements': ({ body }) => notice('a9', { ...body, status: 'scheduled' }),
    });
    const form = screen.getByRole('form', { name: 'New announcement' });
    expect(within(form).getByText('0/60')).toBeInTheDocument();

    await user.type(within(form).getByLabelText('Title'), 'Rain plan');
    expect(within(form).getByText('9/60')).toBeInTheDocument();
    await user.type(within(form).getByLabelText('Text'), 'Open-air events move indoors.');
    await user.click(within(form).getByRole('radio', { name: 'Students' }));
    fireEvent.change(within(form).getByLabelText('Starts'), { target: { value: '2030-01-15' } });
    fireEvent.change(within(form).getByLabelText('Start Time'), { target: { value: '18:00' } });
    fireEvent.change(within(form).getByLabelText('Ends'), { target: { value: '2030-01-15' } });
    fireEvent.change(within(form).getByLabelText('End Time'), { target: { value: '22:30' } });

    const preview = form.querySelector('.announcement-preview');
    expect(preview).toHaveTextContent('Preview, as students will see it');
    expect(preview).toHaveTextContent('Rain planOpen-air events move indoors.');

    await user.click(within(form).getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(posts(calls, 'POST', '/api/announcements')).toHaveLength(1));
    expect(posts(calls, 'POST', '/api/announcements')[0].body).toEqual({
      title: 'Rain plan',
      body: 'Open-air events move indoors.',
      audience: 'students',
      startsAt: '2030-01-15T12:30:00.000Z',
      endsAt: '2030-01-15T17:00:00.000Z',
    });
    expect(await within(form).findByRole('status')).toHaveTextContent('Scheduled “Rain plan” from Tue, 15 Jan, 18:00.');
    expect(within(form).getByLabelText('Title')).toHaveValue('');
  });

  it('says what is missing before posting', async () => {
    const { calls, user } = await openPage();
    const form = screen.getByRole('form', { name: 'New announcement' });
    await user.click(within(form).getByRole('button', { name: 'Post' }));
    expect(within(form).getByText('Give a title')).toBeInTheDocument();
    expect(within(form).getByText('Give the text people will read')).toBeInTheDocument();

    await user.type(within(form).getByLabelText('Title'), 'Rain plan');
    await user.type(within(form).getByLabelText('Text'), 'Indoors.');
    fireEvent.change(within(form).getByLabelText('Starts'), { target: { value: '2030-01-15' } });
    fireEvent.change(within(form).getByLabelText('Ends'), { target: { value: '2030-01-14' } });
    await user.click(within(form).getByRole('button', { name: 'Post' }));
    expect(within(form).getByText('End it after it starts')).toBeInTheDocument();
    expect(posts(calls, 'POST', '/api/announcements')).toHaveLength(0);
  });

  it('edits a scheduled one in the same form', async () => {
    const { calls, user } = await openPage({
      'PATCH /api/announcements/:id': ({ params, body }) => notice(params.id, { ...body, status: 'scheduled' }),
    });
    await user.click(await screen.findByRole('button', { name: 'Edit “Prize giving at 9”' }));
    const form = screen.getByRole('form', { name: 'Edit announcement' });
    expect(within(form).getByLabelText('Title')).toHaveValue('Prize giving at 9');
    expect(within(form).getByRole('radio', { name: 'Guests' })).toBeChecked();
    expect(within(form).getByLabelText('Starts')).toHaveValue('2026-12-31');
    expect(within(form).getByLabelText('Start Time')).toHaveValue('20:00');

    await user.clear(within(form).getByLabelText('Title'));
    await user.type(within(form).getByLabelText('Title'), 'Prize giving at 9:30');
    fireEvent.change(within(form).getByLabelText('Ends'), { target: { value: '2030-01-15' } });
    await user.click(within(form).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(posts(calls, 'PATCH', '/api/announcements/a2')).toHaveLength(1));
    expect(posts(calls, 'PATCH', '/api/announcements/a2')[0].body).toMatchObject({
      title: 'Prize giving at 9:30',
      audience: 'guests',
      startsAt: scheduled.startsAt,
    });
    expect(await screen.findByRole('form', { name: 'New announcement' })).toBeInTheDocument();
  });

  it('leaves an edit without saving, and shows a refusal', async () => {
    const { calls, user } = await openPage({
      'PATCH /api/announcements/:id': () =>
        apiError(409, 'not_scheduled', 'Only an announcement that hasn’t started can be changed'),
    });
    await user.click(await screen.findByRole('button', { name: 'Edit “Prize giving at 9”' }));
    await user.click(screen.getByRole('button', { name: 'Keep it as it was' }));
    expect(screen.getByRole('form', { name: 'New announcement' })).toBeInTheDocument();
    expect(posts(calls, 'PATCH', '/api/announcements/a2')).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Edit “Prize giving at 9”' }));
    fireEvent.change(screen.getByLabelText('Ends'), { target: { value: '2030-01-15' } });
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Only an announcement that hasn’t started can be changed')).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Edit announcement' })).toBeInTheDocument();
  });

  it('says so when there are none yet', async () => {
    await openPage({ 'GET /api/announcements/all': () => ({ announcements: [] }) });
    expect(await screen.findByText('No announcements yet.')).toBeInTheDocument();
    expect(
      screen.getByText('Post one and it shows at the top of the landing page for the people you pick.'),
    ).toBeInTheDocument();
    expect(card('Showing now')).toHaveTextContent('Nothing is showing now.');
    expect(screen.getByRole('form', { name: 'New announcement' })).toBeInTheDocument();
  });

  it('is for admins only', async () => {
    fakeApi({ ...signedInAs(users.club) });
    renderApp('/announcements');
    expect(await screen.findByText('This page is not available for your account')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Announcements' })).toBeNull();
  });
});

describe('the announcement strip', () => {
  const live = {
    announcements: [
      { id: 'a1', title: 'Gate 2 closed', body: 'Use Gate 1 tonight.', endsAt: at('23:00') },
      { id: 'a2', title: 'Prize giving at 9', body: 'On the main stage.', endsAt: at('22:00') },
    ],
  };
  const eventsRoutes = {
    'GET /api/events/days': () => ({ days: [] }),
    'GET /api/events': () => ({ events: [], page: 1, pageSize: 24, total: 0 }),
    'GET /api/events/schedule': () => ({ registrations: [] }),
    'GET /api/announcements': () => live,
  };
  const quietHome = {
    liveNow: 0,
    checkedInToday: 0,
    slots: [],
    checkInsByHour: [],
    waiting: { eventRequests: { count: 0, oldestAt: null }, bookings: { count: 0, oldestAt: null } },
    moneyToday: { topUpsPaise: 0, eventFeesPaise: 0, couponsPaise: 0 },
  };
  const stripCalls = (calls) => calls.filter((call) => call.path === '/api/announcements');

  it('shows at the top of Events for a student, until its × hides it on this device', async () => {
    const calls = fakeApi({ ...signedInAs(users.student), ...eventsRoutes });
    const user = userEvent.setup();
    renderApp('/events');
    const strip = await screen.findByRole('note', { name: 'Gate 2 closed' });
    expect(strip).toHaveTextContent('Gate 2 closedUse Gate 1 tonight.');
    expect(stripCalls(calls)).not.toHaveLength(0);

    await user.click(within(strip).getByRole('button', { name: 'Hide “Gate 2 closed”' }));
    expect(screen.queryByRole('note', { name: 'Gate 2 closed' })).toBeNull();
    expect(screen.getByRole('note', { name: 'Prize giving at 9' })).toBeInTheDocument();

    // Still hidden on the next visit from this device; the other one isn't.
    cleanup();
    fakeApi({ ...signedInAs(users.student), ...eventsRoutes });
    renderApp('/events');
    expect(await screen.findByRole('note', { name: 'Prize giving at 9' })).toBeInTheDocument();
    expect(screen.queryByRole('note', { name: 'Gate 2 closed' })).toBeNull();
  });

  it('shows on Home for an admin, and nowhere else', async () => {
    const calls = fakeApi({
      ...signedInAs(users.admin),
      'GET /api/admin/home': () => quietHome,
      ...eventsRoutes,
    });
    renderApp('/home');
    expect(await screen.findByRole('note', { name: 'Gate 2 closed' })).toBeInTheDocument();

    cleanup();
    calls.length = 0;
    renderApp('/events');
    await screen.findByRole('heading', { name: 'Events', level: 1 });
    await waitFor(() => expect(calls.some((call) => call.path === '/api/events')).toBe(true));
    expect(screen.queryByRole('note', { name: 'Gate 2 closed' })).toBeNull();
    expect(stripCalls(calls)).toHaveLength(0);
  });

  it('leaves the page as it is when it cannot load', async () => {
    const calls = fakeApi({
      ...signedInAs(users.visitor),
      ...eventsRoutes,
      'GET /api/announcements': () => apiError(500, 'internal', 'Something went wrong'),
    });
    renderApp('/events');
    await screen.findByRole('heading', { name: 'Events', level: 1 });
    await waitFor(() => expect(stripCalls(calls)).not.toHaveLength(0));
    expect(screen.queryByRole('region', { name: 'Announcements' })).toBeNull();
    expect(screen.queryByText('Something went wrong')).toBeNull();
  });
});
