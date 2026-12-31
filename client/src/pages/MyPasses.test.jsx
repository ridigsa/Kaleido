import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';
import { activePass, registration } from '../test/fixtures.js';

// 12:30Z is 18:00 IST on Friday 15 January.
const withPass = registration({ id: 'r1', pass: activePass });
const noPass = registration({
  id: 'r2',
  event: { ...registration().event, id: 'e2', title: 'Open Mic' },
  pass: null,
});
const usedPass = registration({
  id: 'r3',
  event: { ...registration().event, id: 'e3', title: 'Morning Run' },
  slot: {
    ...registration().slot,
    id: 's3',
    startsAt: '2027-01-15T01:00:00.000Z',
    endsAt: '2027-01-15T02:00:00.000Z',
  },
  pass: {
    ...activePass,
    id: 'p3',
    code: '11111-22222',
    lastCheckedInAt: '2027-01-15T01:05:00.000Z',
  },
});

function routes(user, { registrations = [usedPass, withPass, noPass] } = {}) {
  return {
    ...signedInAs(user),
    'GET /api/events/schedule': () => ({ registrations }),
  };
}

const statValue = (label) => screen.getByText(label, { selector: 'dt' }).nextElementSibling;

describe('my passes', () => {
  it('shows the next pass large with its backup code, and every pass below', async () => {
    fakeApi(routes(users.student));
    renderApp('/passes');

    expect(await screen.findByRole('heading', { name: 'My passes', level: 1 })).toBeInTheDocument();
    const next = (await screen.findByRole('heading', { name: 'Next pass' })).closest('section');
    // The card's heading shows while the passes are still loading.
    expect(await within(next).findByRole('link', { name: 'Street Play Night' })).toBeInTheDocument();
    expect(
      // Drawing the first QR can be slow while the test run warms up.
      await within(next).findByRole('img', { name: 'QR code for pass 3F9A2-7C41B' }, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(within(next).getByText('3F9A2-7C41B')).toBeInTheDocument();

    await waitFor(() => expect(statValue('Passes')).toHaveTextContent('2'));
    expect(statValue('Next event')).toHaveTextContent('18:00');

    const all = screen.getByRole('region', { name: 'All passes' });
    const rows = within(all).getAllByRole('row');
    // An event with no pass isn't listed; a used pass is.
    expect(rows).toHaveLength(3);
    expect(within(all).queryByText('Open Mic')).not.toBeInTheDocument();
    expect(within(all).getByText('Used')).toBeInTheDocument();
  });

  it('opens the next pass full screen from its QR', async () => {
    fakeApi(routes(users.student));
    const user = userEvent.setup();
    renderApp('/passes');

    await user.click(
      await screen.findByRole('button', {
        name: 'Open the pass for Street Play Night full screen',
      }),
    );
    expect(screen.getByRole('dialog', { name: 'Street Play Night' })).toBeInTheDocument();
  });

  it('has no payment QR: stalls are paid outside the app', async () => {
    const calls = fakeApi(routes(users.student));
    renderApp('/passes');

    expect(await screen.findByRole('heading', { name: 'Next pass' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Pay a stall' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Amount in rupees')).not.toBeInTheDocument();
    expect(calls.some((c) => c.path.startsWith('/api/wallet'))).toBe(false);
  });

  it.each([['visitor'], ['student']])('is "My passes" for a %s, from the side panel', async (role) => {
    fakeApi(routes(users[role]));
    const user = userEvent.setup();
    renderApp('/events');

    const nav = await screen.findByRole('navigation', { name: 'Main' });
    await user.click(within(nav).getByRole('link', { name: 'My passes' }));

    expect(await screen.findByRole('heading', { name: 'My passes', level: 1 })).toBeInTheDocument();
  });

  it('still opens from the old /qr address', async () => {
    fakeApi(routes(users.student));
    renderApp('/qr');

    expect(await screen.findByRole('heading', { name: 'My passes', level: 1 })).toBeInTheDocument();
  });

  it('says where to find passes when there are none', async () => {
    fakeApi(routes(users.student, { registrations: [noPass] }));
    renderApp('/passes');

    expect(await screen.findByText('No passes coming up')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'All passes' })).not.toBeInTheDocument();
  });

  it('is not offered to a club', async () => {
    fakeApi(signedInAs(users.club));
    renderApp('/passes');

    expect(await screen.findByText('This page is not available for your account')).toBeInTheDocument();
  });
});
