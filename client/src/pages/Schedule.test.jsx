import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';
import { activePass, registration } from '../test/fixtures.js';

const at = (startsAt, endsAt) => ({ ...registration().slot, startsAt, endsAt });

describe('my schedule', () => {
  it('groups registrations by fest day in IST, each with its pass', async () => {
    fakeApi({
      ...signedInAs(users.visitor),
      'GET /api/events/schedule': () => ({
        registrations: [
          registration({ id: 'r1', pass: activePass }),
          // 19:00 UTC on the 15th is 00:30 IST on the 16th: the next fest day.
          registration({
            id: 'r2',
            event: { ...registration().event, id: 'e2', title: 'Midnight Jam' },
            slot: at('2027-01-15T19:00:00.000Z', '2027-01-15T20:30:00.000Z'),
            pass: null,
          }),
        ],
      }),
    });
    renderApp('/schedule');

    const friday = (await screen.findByRole('heading', { name: 'Friday, 15 January' })).closest('section');
    const saturday = screen.getByRole('heading', { name: 'Saturday, 16 January' }).closest('section');

    expect(within(friday).getByRole('link', { name: 'Street Play Night' })).toBeInTheDocument();
    expect(within(friday).getByText('18:00–20:00')).toBeInTheDocument();
    expect(await within(friday).findByRole('img', { name: 'QR code for pass 3F9A2-7C41B' })).toHaveAttribute(
      'src',
      expect.stringMatching(/^data:image\/svg\+xml/),
    );
    expect(within(friday).getByText('3F9A2-7C41B')).toBeInTheDocument();

    expect(within(saturday).getByRole('link', { name: 'Midnight Jam' })).toBeInTheDocument();
    expect(within(saturday).getByText('00:30–02:00')).toBeInTheDocument();
    expect(within(saturday).getByText('No pass needed for this event.')).toBeInTheDocument();
  });

  it('shows no QR for a cancelled pass or an ended slot', async () => {
    fakeApi({
      ...signedInAs(users.visitor),
      'GET /api/events/schedule': () => ({
        registrations: [
          registration({ id: 'r1', pass: { ...activePass, status: 'revoked', token: null } }),
          registration({
            id: 'r2',
            slot: { ...registration().slot, startsAt: '2027-01-16T12:30:00.000Z', endsAt: '2027-01-16T14:30:00.000Z', hasEnded: true },
            pass: { ...activePass, id: 'p2', code: '11111-22222' },
          }),
        ],
      }),
    });
    renderApp('/schedule');

    expect(await screen.findByText(/Pass 3F9A2-7C41B was cancelled by the organiser/)).toBeInTheDocument();
    expect(screen.getByText('Pass 11111-22222 was for this slot, which has ended.')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('points to the events when there is nothing yet', async () => {
    fakeApi({ ...signedInAs(users.student), 'GET /api/events/schedule': () => ({ registrations: [] }) });
    renderApp('/schedule');

    expect(await screen.findByText('Nothing here yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Find events' })).toHaveAttribute('href', '/events');
  });
});
