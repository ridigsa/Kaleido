import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, fakeApi, renderApp, reply, signedInAs, users } from '../test/fake-api.jsx';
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

const wallet = {
  balancePaise: 45_000,
  status: 'active',
  spentPaise: 0,
  receivedPaise: 0,
  topUps: 1,
  spending: { merch: 0, workshops: 0, coupons: 0 },
};

const madeQr = (amountPaise, ttlSeconds = 120) => ({
  id: '7d1a3f1e-0000-4000-8000-000000000001',
  kind: 'wallet_payment',
  amountPaise,
  coupon: null,
  vendorId: null,
  createdAt: '2027-01-15T08:00:00.000Z',
  expiresAt: '2027-01-15T08:02:00.000Z',
  ttlSeconds,
  payload: 'KLD1.example-payment-payload',
});

function routes(user, { registrations = [usedPass, withPass, noPass], qr = {} } = {}) {
  return {
    ...signedInAs(user),
    'GET /api/events/schedule': () => ({ registrations }),
    'GET /api/wallet': () => wallet,
    ...qr,
  };
}

const statValue = (label) => screen.getByText(label, { selector: 'dt' }).nextElementSibling;

describe('my QR', () => {
  it('shows the next pass large with its backup code, and every pass below', async () => {
    fakeApi(routes(users.student));
    renderApp('/qr');

    expect(await screen.findByRole('heading', { name: 'My QR', level: 1 })).toBeInTheDocument();
    const next = (await screen.findByRole('heading', { name: 'Next pass' })).closest('section');
    // The card's heading shows while the passes are still loading.
    expect(await within(next).findByRole('link', { name: 'Street Play Night' })).toBeInTheDocument();
    expect(
      // Drawing the first QR can be slow while the test run warms up.
      await within(next).findByRole('img', { name: 'QR code for pass 3F9A2-7C41B' }, { timeout: 3000 }),
    ).toBeInTheDocument();
    expect(within(next).getByText('3F9A2-7C41B')).toBeInTheDocument();

    await waitFor(() => expect(statValue('Balance')).toHaveTextContent('₹450'));
    expect(statValue('Passes')).toHaveTextContent('2');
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
    renderApp('/qr');

    await user.click(
      await screen.findByRole('button', {
        name: 'Open the pass for Street Play Night full screen',
      }),
    );
    expect(screen.getByRole('dialog', { name: 'Street Play Night' })).toBeInTheDocument();
  });

  it('makes a payment QR for the amount, with a two-minute countdown', async () => {
    const calls = fakeApi(
      routes(users.student, {
        qr: {
          'POST /api/qr': ({ body }) => reply(201, madeQr(body.amountPaise)),
          'GET /api/qr/:id': () => ({
            id: madeQr().id,
            status: 'active',
            usedAt: null,
            usedBy: null,
          }),
        },
      }),
    );
    const user = userEvent.setup();
    renderApp('/qr');

    const pay = (await screen.findByRole('heading', { name: 'Pay a stall' })).closest('section');
    await user.click(within(pay).getByRole('button', { name: '₹100' }));
    await user.click(within(pay).getByRole('button', { name: 'Make QR' }));

    expect(await within(pay).findByRole('img', { name: 'Payment QR for ₹100' })).toBeInTheDocument();
    expect(within(pay).getByRole('status')).toHaveTextContent('Active');
    expect(within(pay).getByRole('timer')).toHaveTextContent(/Expires in (2:00|1:59)/);
    expect(calls.find((c) => c.method === 'POST').body).toEqual({
      kind: 'wallet_payment',
      amountPaise: 10_000,
    });
    expect(within(pay).getByRole('button', { name: 'Make a new QR' })).toBeInTheDocument();
  });

  it('says who was paid once the stall scans it, and asks for the balance again', async () => {
    let walletReads = 0;
    fakeApi({
      ...routes(users.student, {
        qr: {
          'POST /api/qr': ({ body }) => reply(201, madeQr(body.amountPaise)),
          'GET /api/qr/:id': () => ({
            id: madeQr().id,
            status: 'used',
            usedAt: '2027-01-15T08:31:00.000Z',
            usedBy: { name: 'Chai Corner Stall' },
          }),
        },
      }),
      'GET /api/wallet': () => {
        walletReads += 1;
        return wallet;
      },
    });
    const user = userEvent.setup();
    renderApp('/qr');

    const pay = (await screen.findByRole('heading', { name: 'Pay a stall' })).closest('section');
    await user.click(within(pay).getByRole('button', { name: 'Make QR' }));

    expect(await within(pay).findByText('Paid ₹50 to Chai Corner Stall at 14:01.')).toBeInTheDocument();
    expect(within(pay).getByRole('status')).toHaveTextContent('Used');
    expect(within(pay).queryByRole('img')).not.toBeInTheDocument();
    await waitFor(() => expect(walletReads).toBeGreaterThan(1));
  });

  it('hides the QR when its time runs out', async () => {
    fakeApi(
      routes(users.visitor, {
        qr: {
          'POST /api/qr': ({ body }) => reply(201, madeQr(body.amountPaise, 1)),
          'GET /api/qr/:id': () => ({
            id: madeQr().id,
            status: 'active',
            usedAt: null,
            usedBy: null,
          }),
        },
      }),
    );
    const user = userEvent.setup();
    renderApp('/qr');

    const pay = (await screen.findByRole('heading', { name: 'Pay a stall' })).closest('section');
    await user.click(within(pay).getByRole('button', { name: 'Make QR' }));
    expect(await within(pay).findByRole('img', { name: 'Payment QR for ₹50' })).toBeInTheDocument();

    expect(await within(pay).findByText(/Nothing was paid/, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(within(pay).getByRole('status')).toHaveTextContent('Expired');
    expect(within(pay).queryByRole('img')).not.toBeInTheDocument();
  });

  it('sends you to top up when the wallet is short', async () => {
    fakeApi(
      routes(users.student, {
        qr: {
          'POST /api/qr': () => apiError(409, 'insufficient_funds', 'Not enough balance in the wallet'),
        },
      }),
    );
    const user = userEvent.setup();
    renderApp('/qr');

    const pay = (await screen.findByRole('heading', { name: 'Pay a stall' })).closest('section');
    await user.click(within(pay).getByRole('button', { name: '₹200' }));
    await user.click(within(pay).getByRole('button', { name: 'Make QR' }));

    expect(await within(pay).findByRole('alert')).toHaveTextContent('Not enough balance in the wallet');
    expect(within(pay).getByRole('link', { name: 'Top up your wallet' })).toHaveAttribute('href', '/wallet');
  });

  it('refuses an amount outside ₹1 to ₹5,000 before asking the server', async () => {
    const calls = fakeApi(routes(users.student));
    const user = userEvent.setup();
    renderApp('/qr');

    const input = await screen.findByLabelText('Amount in rupees');
    await user.clear(input);
    await user.type(input, '0');
    await user.click(screen.getByRole('button', { name: 'Make QR' }));

    expect(screen.getByText('The smallest payment is ₹1')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('is "My passes" for a guest, from the side panel', async () => {
    fakeApi(routes(users.visitor));
    const user = userEvent.setup();
    renderApp('/events');

    const nav = await screen.findByRole('navigation', { name: 'Main' });
    await user.click(within(nav).getByRole('link', { name: 'My passes' }));

    expect(await screen.findByRole('heading', { name: 'My passes', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Pay a stall' })).toBeInTheDocument();
  });

  it('says where to find passes when there are none', async () => {
    fakeApi(routes(users.student, { registrations: [noPass] }));
    renderApp('/qr');

    expect(await screen.findByText('No passes coming up')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'All passes' })).not.toBeInTheDocument();
  });

  it('is not offered to a club', async () => {
    fakeApi(signedInAs(users.club));
    renderApp('/qr');

    expect(await screen.findByText('This page is not available for your account')).toBeInTheDocument();
  });
});
