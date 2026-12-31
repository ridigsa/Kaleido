import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';

const stats = {
  totals: { registrations: 186, checkedIn: 74, showUpPercent: 72, busiestHour: 18 },
  byDay: {
    days: ['2030-01-12', '2030-01-13', '2030-01-14'],
    // The server lists them in no particular order; the page leads with the most registered.
    events: [
      { id: 'e2', counts: [30, 20, 16] },
      { id: 'e1', counts: [10, 40, 70] },
    ],
  },
  who: { students: 120, guests: 66, withPass: 150, withoutPass: 36 },
  byEvent: [
    {
      id: 'e2',
      title: 'Quiz Finals',
      slots: 1,
      seats: 70,
      registered: 66,
      filledPercent: 94,
      checkedIn: 0,
      firstSlotDay: '2030-01-17',
      showUp: null,
    },
    {
      id: 'e1',
      title: 'Street Play Night',
      slots: 2,
      seats: 200,
      registered: 120,
      filledPercent: 60,
      checkedIn: 74,
      firstSlotDay: '2030-01-13',
      showUp: { came: 74, due: 103, percent: 72 },
    },
  ],
  byHour: [
    { hour: 10, checkedIn: 4, registeredWithoutPass: 0 },
    { hour: 18, checkedIn: 60, registeredWithoutPass: 30 },
    { hour: 1, checkedIn: 10, registeredWithoutPass: 6 },
  ],
};

async function openPage(body = stats) {
  const calls = fakeApi({ ...signedInAs(users.club), 'GET /api/events/stats': () => body });
  const user = userEvent.setup();
  renderApp('/statistics');
  await screen.findByRole('heading', { name: 'Event statistics' });
  return { calls, user };
}

const statCard = (label) => screen.getByText(label, { selector: '.stat-card-label' }).closest('.stat-card');
const card = (name) => screen.getByRole('heading', { name }).closest('section');

describe('event statistics', () => {
  it('leads with registrations, the show-up rate and the busiest hour', async () => {
    await openPage();
    await screen.findByRole('heading', { name: 'Registrations by day' });
    expect(statCard('Registrations')).toHaveTextContent('186');
    expect(statCard('Show-up rate')).toHaveTextContent('72%');
    expect(statCard('Show-up rate')).toHaveTextContent('Pass holders who came');
    expect(statCard('Busiest hour')).toHaveTextContent('18:00');
  });

  it('picks out the event with the most registrations, and another on request', async () => {
    const { user } = await openPage();
    const picker = await screen.findByLabelText('Highlight');
    expect(picker).toHaveValue('e1');
    expect(
      within(picker)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Street Play Night', 'Quiz Finals']);

    const chart = card('Registrations by day');
    expect(within(chart).getByRole('img')).toHaveAccessibleName(
      /^New registrations per day for Street Play Night: 120 over 3 days/,
    );
    expect(within(chart).getByText('70', { selector: '.chart-end' })).toBeInTheDocument(); // its latest count at the line's end
    expect(within(chart).getAllByText('First slot').length).toBeGreaterThan(0);
    expect(within(card('By event')).getByRole('rowheader', { name: 'Street Play Night' }).closest('tr')).toHaveClass(
      'is-highlighted',
    );

    await user.selectOptions(picker, 'e2');

    expect(within(chart).getByRole('img')).toHaveAccessibleName(/for Quiz Finals: 66 over 3 days/);
    expect(within(card('By event')).getByRole('rowheader', { name: 'Quiz Finals' }).closest('tr')).toHaveClass(
      'is-highlighted',
    );
  });

  it('has every day in a table, with the first slot and all events', async () => {
    const { user } = await openPage();
    const chart = await screen
      .findByRole('heading', { name: 'Registrations by day' })
      .then((h) => h.closest('section'));

    await user.click(within(chart).getByText('Show as a table'));

    const rows = within(chart).getAllByRole('row').slice(1);
    expect(rows.map((row) => [...row.cells].map((cell) => cell.textContent))).toEqual([
      ['Sat, 12 Jan', '10', '40'],
      ['Sun, 13 Jan' + 'First slot', '40', '60'],
      ['Mon, 14 Jan', '70', '86'],
    ]);
  });

  it('reads out a day from the keyboard', async () => {
    const { user } = await openPage();
    await screen.findByRole('heading', { name: 'Registrations by day' });

    await user.tab();
    while (document.activeElement?.getAttribute('role') !== 'img') await user.tab();
    expect(screen.getByRole('status')).toHaveTextContent('Mon, 14 JanStreet Play Night: 70All events: 86');
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('status')).toHaveTextContent('Sun, 13 JanStreet Play Night: 40All events: 60');
  });

  it('labels the counts axis in whole numbers', async () => {
    await openPage({ ...stats, byDay: { days: ['2030-01-13', '2030-01-14'], events: [{ id: 'e1', counts: [1, 5] }] } });
    await screen.findByRole('heading', { name: 'Registrations by day' });
    const ticks = [...document.querySelectorAll('.chart-tick')].map((tick) => tick.textContent);
    expect(ticks.slice(0, 2)).toEqual(['0', '5']);
    expect(ticks).not.toContain('2.5');
  });

  it('splits everyone registered into students and guests, and pass or not', async () => {
    await openPage();
    const who = await screen.findByRole('heading', { name: 'Who came' }).then((h) => h.closest('section'));
    expect(who).toHaveTextContent('Students 120 (65%)');
    expect(who).toHaveTextContent('Guests 66 (35%)');
    expect(who).toHaveTextContent('With a pass 150 (81%)');
    expect(who).toHaveTextContent('No pass needed 36 (19%)');
  });

  it('lists each event by seats filled, with no show-up before a slot starts', async () => {
    await openPage();
    await screen.findByRole('heading', { name: 'By event' });
    const rows = within(card('By event')).getAllByRole('row').slice(1);
    expect(rows.map((row) => [...row.cells].map((cell) => cell.textContent))).toEqual([
      ['Quiz Finals', '1', '70', '66', '94%', '0', '–'],
      ['Street Play Night', '2', '200', '120', '60%', '74', '72%'],
    ]);
    expect(card('By event')).not.toHaveTextContent('₹');
  });

  it('shows footfall by hour in the fest day’s order, with both parts', async () => {
    await openPage();
    await screen.findByRole('heading', { name: 'Busiest hours' });
    const rows = within(card('Busiest hours')).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.cells[0].textContent)).toEqual(['10:00–11:00', '18:00–19:00', '01:00–02:00']);
    expect(rows[1].cells[2]).toHaveTextContent('9060 in · 30 no pass');
  });

  it('waits for registrations before showing anything', async () => {
    await openPage({
      ...stats,
      totals: { registrations: 0, checkedIn: 0, showUpPercent: null, busiestHour: null },
      byEvent: [],
      byDay: { days: [], events: [] },
      byHour: [],
    });
    expect(await screen.findByText('Statistics show once your events have registrations.')).toBeInTheDocument();
    expect(screen.queryByText('Show-up rate')).not.toBeInTheDocument();
  });

  it('is refused to attendees', async () => {
    fakeApi({ ...signedInAs(users.visitor) });
    renderApp('/statistics');
    expect(await screen.findByText('This page is not available for your account')).toBeInTheDocument();
  });
});

describe('event statistics for admins', () => {
  const hosts = [
    { id: 'h-drama', name: 'Dramatics Club', orgType: 'club' },
    { id: 'h-phy', name: 'Physics Department', orgType: 'department' },
  ];
  const withHosts = (body) => ({
    ...body,
    byEvent: body.byEvent.map((event) => ({
      ...event,
      host: event.id === 'e1' ? { id: 'h-drama', name: 'Dramatics Club' } : { id: 'h-phy', name: 'Physics Department' },
    })),
    hosts,
  });
  const everyClub = withHosts({ ...stats, byDay: { ...stats.byDay, total: [40, 60, 86] } });
  // Dramatics Club alone: Street Play Night and a second event.
  const drama = withHosts({
    ...stats,
    totals: { registrations: 150, checkedIn: 74, showUpPercent: 72, busiestHour: 18 },
    byDay: {
      days: stats.byDay.days,
      events: [
        { id: 'e1', counts: [10, 40, 70] },
        { id: 'e3', counts: [0, 10, 20] },
      ],
      total: [10, 50, 90],
    },
    byEvent: [
      stats.byEvent[1],
      {
        ...stats.byEvent[1],
        id: 'e3',
        title: 'Mime Hour',
        registered: 30,
        filledPercent: 30,
        firstSlotDay: '2030-01-14',
      },
    ],
  });

  async function openAsAdmin(routes = {}) {
    const calls = fakeApi({
      ...signedInAs(users.admin),
      'GET /api/events/stats': ({ query }) => (query.host === 'h-drama' ? drama : everyClub),
      ...routes,
    });
    const user = userEvent.setup();
    renderApp('/statistics');
    await screen.findByRole('heading', { name: 'Registrations by day' });
    return { calls, user };
  }
  const statsCalls = (calls) => calls.filter((call) => call.path === '/api/events/stats');

  it("shows every club's events with one line for the whole fest", async () => {
    await openAsAdmin();
    expect(screen.getByText('How every club’s events filled, and who turned up.')).toBeInTheDocument();
    const clubs = screen.getByLabelText('Club');
    expect(clubs).toHaveValue('');
    expect(
      within(clubs)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['All clubs', 'Dramatics Club', 'Physics Department']);
    expect(screen.queryByLabelText('Highlight')).toBeNull();

    const chart = card('Registrations by day');
    expect(within(chart).getByRole('img')).toHaveAccessibleName(
      /^New registrations per day for Whole fest: 186 over 3 days/,
    );
    expect(within(chart).getByText('86', { selector: '.chart-end' })).toBeInTheDocument();
    expect(chart).toHaveTextContent('every event together');

    const rows = within(card('By event')).getAllByRole('row');
    expect([...rows[0].cells].map((cell) => cell.textContent).slice(0, 2)).toEqual(['Event', 'Club']);
    expect(rows.slice(1).map((row) => [row.cells[0].textContent, row.cells[1].textContent])).toEqual([
      ['Quiz Finals', 'Physics Department'],
      ['Street Play Night', 'Dramatics Club'],
    ]);
    expect(card('By event').querySelector('.is-highlighted')).toBeNull();
  });

  it('narrows to one club, with a line per event', async () => {
    const { calls, user } = await openAsAdmin();
    await user.selectOptions(screen.getByLabelText('Club'), 'h-drama');
    expect(statsCalls(calls).at(-1).query).toEqual({ host: 'h-drama' });

    const chart = card('Registrations by day');
    expect(
      await within(chart).findByRole('img', { name: /for Street Play Night: 120 over 3 days/ }),
    ).toBeInTheDocument();
    expect(statCard('Registrations')).toHaveTextContent('150');
    expect(screen.getByLabelText('Highlight')).toHaveValue('e1');
    // The club is plain from the picker, so the table drops its Club column.
    expect(within(card('By event')).queryByRole('columnheader', { name: 'Club' })).toBeNull();
    expect(within(card('By event')).getByRole('rowheader', { name: 'Street Play Night' }).closest('tr')).toHaveClass(
      'is-highlighted',
    );

    await user.selectOptions(screen.getByLabelText('Club'), '');
    expect(await within(chart).findByRole('img', { name: /for Whole fest/ })).toBeInTheDocument();
  });

  it('keeps the picker when a club has no registrations yet', async () => {
    const { user } = await openAsAdmin({
      'GET /api/events/stats': ({ query }) =>
        query.host === 'h-phy'
          ? {
              ...everyClub,
              totals: { registrations: 0, checkedIn: 0, showUpPercent: null, busiestHour: null },
              byEvent: [],
              byDay: { days: [], events: [], total: [] },
              byHour: [],
              who: { students: 0, guests: 0, withPass: 0, withoutPass: 0 },
            }
          : everyClub,
    });
    await user.selectOptions(screen.getByLabelText('Club'), 'h-phy');
    expect(await screen.findByText('Statistics show once events have registrations.')).toBeInTheDocument();
    expect(screen.getByLabelText('Club')).toHaveValue('h-phy');
  });

  it('sits after Money in the admin panel', async () => {
    await openAsAdmin();
    const links = within(screen.getByRole('navigation', { name: 'Main' }))
      .getAllByRole('link')
      .map((link) => link.querySelector('.nav-label').textContent);
    expect(links.indexOf('Event statistics')).toBe(links.indexOf('Money') + 1);
    expect(links.indexOf('Audit log')).toBe(links.indexOf('Event statistics') + 1);
  });
});
