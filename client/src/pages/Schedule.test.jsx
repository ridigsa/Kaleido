import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';
import { activePass, registration } from '../test/fixtures.js';
import { assignLanes, festNightKey, placeOnDay } from '../schedule.js';

const event = (id, title) => ({ ...registration().event, id, title });
const at = (startsAt, endsAt, extra = {}) => ({ ...registration().slot, id: `s-${startsAt}`, startsAt, endsAt, ...extra });

// 12:30Z is 18:00 IST on Friday 15 January.
const friday = registration({ id: 'r1', pass: activePass });
// 19:00Z on the 15th is 00:30 IST on Saturday: part of Friday night.
const midnight = registration({
  id: 'r2',
  event: event('e2', 'Midnight Jam'),
  slot: at('2027-01-15T19:00:00.000Z', '2027-01-15T20:30:00.000Z'),
  pass: null,
});
// 06:30Z on the 17th is 12:00 IST on Sunday.
const sunday = registration({
  id: 'r3',
  event: event('e3', 'Hack the Fest'),
  slot: at('2027-01-17T06:30:00.000Z', '2027-01-17T16:30:00.000Z'),
  pass: { ...activePass, id: 'p3', code: '33333-44444' },
});

function scheduleOf(...registrations) {
  return { 'GET /api/events/schedule': () => ({ registrations }) };
}

describe('my schedule', () => {
  it('is "My passes" for visitors, with the counts', async () => {
    fakeApi({ ...signedInAs(users.visitor), ...scheduleOf(friday, midnight, sunday) });
    renderApp('/schedule');

    expect(await screen.findByRole('heading', { name: 'My passes', level: 1 })).toBeInTheDocument();
    expect((await screen.findByText('Registered')).nextElementSibling).toHaveTextContent('3');
  });

  it('shows one day at a time, with a slot after midnight on the evening before', async () => {
    fakeApi({ ...signedInAs(users.student), ...scheduleOf(friday, midnight, sunday) });
    const user = userEvent.setup();
    renderApp('/schedule');

    const fridayList = await screen.findByRole('list', { name: 'Events on Fri, 15 Jan' });
    expect(within(fridayList).getByRole('link', { name: 'Street Play Night' })).toBeInTheDocument();
    expect(within(fridayList).getByRole('link', { name: 'Midnight Jam' })).toBeInTheDocument();
    expect(within(fridayList).getByText(/00:30–02:00/)).toBeInTheDocument();
    expect(within(fridayList).queryByRole('link', { name: 'Hack the Fest' })).not.toBeInTheDocument();

    const days = screen.getByRole('group', { name: 'Day' });
    expect(within(days).getAllByRole('button').map((b) => b.textContent)).toEqual(['Fri, 15 Jan', 'Sun, 17 Jan']);
    await user.click(within(days).getByRole('button', { name: 'Sun, 17 Jan' }));

    const sundayList = screen.getByRole('list', { name: 'Events on Sun, 17 Jan' });
    expect(within(sundayList).getByRole('link', { name: 'Hack the Fest' })).toBeInTheDocument();
    expect(within(days).getByRole('button', { name: 'Sun, 17 Jan' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('opens the next pass full screen, and Escape goes back to the button', async () => {
    fakeApi({ ...signedInAs(users.visitor), ...scheduleOf(friday, sunday) });
    const user = userEvent.setup();
    renderApp('/schedule');

    const upNext = (await screen.findByRole('heading', { name: 'Up next' })).closest('section');
    expect(within(upNext).getByRole('link', { name: 'Street Play Night' })).toBeInTheDocument();
    const open = within(upNext).getByRole('button', { name: 'Open pass' });
    // Passes show only when asked for.
    expect(screen.queryByRole('img')).not.toBeInTheDocument();

    await user.click(open);
    const dialog = screen.getByRole('dialog', { name: 'Street Play Night' });
    expect(await within(dialog).findByRole('img', { name: 'QR code for pass 3F9A2-7C41B' })).toHaveAttribute(
      'src',
      expect.stringMatching(/^data:image\/svg\+xml/),
    );
    expect(within(dialog).getByText('3F9A2-7C41B')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(open).toHaveFocus();
  });

  it('lists every registration with what its pass is now', async () => {
    fakeApi({
      ...signedInAs(users.student),
      ...scheduleOf(
        friday,
        registration({
          id: 'used',
          event: event('e4', 'Used One'),
          pass: { ...activePass, id: 'p4', lastCheckedInAt: '2027-01-15T12:35:00.000Z' },
        }),
        registration({
          id: 'cancelled',
          event: event('e5', 'Cancelled One'),
          pass: { ...activePass, id: 'p5', status: 'revoked', token: null },
        }),
        registration({
          id: 'ended',
          event: event('e6', 'Ended One'),
          slot: at('2027-01-14T12:30:00.000Z', '2027-01-14T14:30:00.000Z', { hasEnded: true }),
          pass: { ...activePass, id: 'p6' },
        }),
        midnight,
      ),
    });
    const user = userEvent.setup();
    renderApp('/schedule');

    const table = (await screen.findByRole('heading', { name: 'All registrations' })).closest('section');
    const row = (title) => within(table).getByRole('link', { name: title }).closest('tr');
    expect(row('Street Play Night')).toHaveTextContent('Ready');
    expect(row('Used One')).toHaveTextContent('Usedat 18:05');
    expect(row('Cancelled One')).toHaveTextContent('Cancelled');
    expect(row('Ended One')).toHaveTextContent('Ended');
    expect(row('Midnight Jam')).toHaveTextContent('Sat, 16 Jan00:30–02:00');
    expect(row('Midnight Jam')).toHaveTextContent('No pass needed');
    // Only a pass that can still be used has a button.
    expect(within(table).getAllByRole('button', { name: /Show pass/ })).toHaveLength(1);

    await user.click(within(row('Street Play Night')).getByRole('button', { name: /Show pass/ }));
    expect(screen.getByRole('dialog', { name: 'Street Play Night' })).toBeInTheDocument();
  });

  it('points to the events when there is nothing yet', async () => {
    fakeApi({ ...signedInAs(users.student), ...scheduleOf() });
    renderApp('/schedule');

    expect(await screen.findByText('Nothing here yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Find events' })).toHaveAttribute('href', '/events');
  });
});

describe('placing slots on the day', () => {
  it('counts a slot before 05:00 with the night before', () => {
    expect(festNightKey('2027-01-15T19:00:00.000Z')).toBe('2027-01-15'); // 00:30 IST on the 16th
    expect(festNightKey('2027-01-15T23:30:00.000Z')).toBe('2027-01-16'); // 05:00 IST on the 16th
  });

  it('measures hours from 09:00 and keeps them inside the day', () => {
    expect(placeOnDay('2027-01-15', '2027-01-15T12:30:00.000Z', '2027-01-15T14:30:00.000Z')).toEqual({ from: 9, to: 11 });
    // 07:00 to 10:00 IST starts before the day does; 01:00 to 04:00 runs past its end.
    expect(placeOnDay('2027-01-15', '2027-01-15T01:30:00.000Z', '2027-01-15T04:30:00.000Z')).toEqual({ from: 0, to: 1 });
    expect(placeOnDay('2027-01-15', '2027-01-15T19:30:00.000Z', '2027-01-15T22:30:00.000Z')).toEqual({ from: 16, to: 17 });
  });

  it('puts overlapping slots side by side and reuses a lane once it is free', () => {
    const { placed, lanes } = assignLanes([
      { id: 'a', from: 0, to: 2 },
      { id: 'b', from: 1, to: 3 },
      { id: 'c', from: 2, to: 4 },
    ]);
    expect(lanes).toBe(2);
    expect(placed.map((p) => p.lane)).toEqual([0, 1, 0]);
  });
});
