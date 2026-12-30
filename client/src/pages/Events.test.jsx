import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';
import { eventCard } from '../test/fixtures.js';

const listOf = (events, { page = 1, total = events.length } = {}) => ({ events, page, pageSize: 12, total });
const eventCalls = (calls) => calls.filter((call) => call.method === 'GET' && call.path === '/api/events');

describe('event list', () => {
  it('shows each event with its host, fest-time slot and fee', async () => {
    fakeApi({
      ...signedInAs(users.student),
      'GET /api/events': () =>
        listOf([
          eventCard(),
          eventCard({ id: 'e2', title: 'Coding Marathon', feePaise: 20000, host: { ...eventCard().host, orgName: 'Department of Computer Science' } }),
        ]),
    });
    renderApp('/events');

    const play = (await screen.findByRole('link', { name: 'Street Play Night' })).closest('li');
    expect(play).toHaveTextContent('Dramatics Club');
    expect(play).toHaveTextContent('Fri, 15 Jan, 18:00–20:00');
    expect(play).toHaveTextContent('Free');
    expect(play).toHaveTextContent('Open Air Theatre');

    const marathon = screen.getByRole('link', { name: 'Coding Marathon' }).closest('li');
    expect(marathon).toHaveTextContent('Department of Computer Science');
    expect(marathon).toHaveTextContent('₹200');
    expect(screen.getByRole('link', { name: 'Coding Marathon' })).toHaveAttribute('href', '/events/e2');
  });

  it('searches by text and by fest days, counted in IST', async () => {
    const calls = fakeApi({ ...signedInAs(users.visitor), 'GET /api/events': () => listOf([eventCard()]) });
    const user = userEvent.setup();
    renderApp('/events');
    await screen.findByRole('link', { name: 'Street Play Night' });

    const search = screen.getByRole('search', { name: 'Find events' });
    await user.type(within(search).getByLabelText('Search'), 'drama');
    await user.type(within(search).getByLabelText('From'), '2027-01-15');
    await user.type(within(search).getByLabelText('To'), '2027-01-16');
    await user.selectOptions(within(search).getByLabelText('Order'), 'Latest first');
    await user.click(within(search).getByRole('button', { name: 'Show events' }));

    await waitFor(() => expect(eventCalls(calls)).toHaveLength(2));
    expect(eventCalls(calls).at(-1).query).toEqual({
      q: 'drama',
      // Midnight IST on the 15th, up to midnight IST after the 16th.
      from: '2027-01-14T18:30:00.000Z',
      to: '2027-01-16T18:30:00.000Z',
      sort: 'desc',
      page: '1',
      pageSize: '12',
    });
  });

  it('refuses an end date before the start date without asking the server', async () => {
    const calls = fakeApi({ ...signedInAs(users.student), 'GET /api/events': () => listOf([eventCard()]) });
    const user = userEvent.setup();
    renderApp('/events');
    await screen.findByRole('link', { name: 'Street Play Night' });

    await user.type(screen.getByLabelText('From'), '2027-01-16');
    await user.type(screen.getByLabelText('To'), '2027-01-15');
    await user.click(screen.getByRole('button', { name: 'Show events' }));

    expect(await screen.findByText('Pick a date on or after the first one')).toBeInTheDocument();
    expect(eventCalls(calls)).toHaveLength(1);
  });

  it('pages through long lists', async () => {
    const calls = fakeApi({
      ...signedInAs(users.student),
      'GET /api/events': ({ query }) =>
        listOf([eventCard({ id: `e-${query.page}`, title: `Event on page ${query.page}` })], { page: Number(query.page), total: 30 }),
    });
    const user = userEvent.setup();
    renderApp('/events');

    expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByRole('link', { name: 'Event on page 2' })).toBeInTheDocument();
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument();
    expect(eventCalls(calls).at(-1).query.page).toBe('2');
  });

  it('offers to clear filters that match nothing', async () => {
    fakeApi({
      ...signedInAs(users.student),
      'GET /api/events': ({ query }) => (query.q ? listOf([]) : listOf([eventCard()])),
    });
    const user = userEvent.setup();
    renderApp('/events?q=nothing-like-this');

    expect(await screen.findByText('No events match these filters')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));

    expect(await screen.findByRole('link', { name: 'Street Play Night' })).toBeInTheDocument();
    expect(screen.getByLabelText('Search')).toHaveValue('');
  });
});
