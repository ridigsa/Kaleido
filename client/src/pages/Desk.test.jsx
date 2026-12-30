import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, renderApp, reply, signedInAs, users } from '../test/fake-api.jsx';

const offers = [
  {
    id: 'of-food',
    label: 'Food court coupon',
    valuePaise: 10_000,
    validUntil: '2027-01-17T20:30:00.000Z',
    isOpen: true,
    orderable: true,
    waiting: 3,
    collected: 12,
  },
  {
    id: 'of-old',
    label: 'Day one snack',
    valuePaise: 5_000,
    validUntil: '2027-01-14T20:30:00.000Z',
    isOpen: false,
    orderable: false,
    waiting: 0,
    collected: 40,
  },
];

const collections = [
  {
    orderId: 'o-2',
    label: 'Food court coupon',
    valuePaise: 10_000,
    holder: { firstName: 'Meera' },
    collectedAt: '2027-01-15T08:31:00.000Z',
  },
];

function routes({ ttlSeconds = 30, onQr = () => {} } = {}) {
  let n = 0;
  return {
    ...signedInAs(users.dosm),
    'GET /api/coupons/desk/qr': () => {
      n += 1;
      onQr(n);
      return {
        payload: `KLC1.desk.${n}.signature`,
        expiresAt: '2027-01-15T08:31:30.000Z',
        ttlSeconds,
        code: `K7M2Q${n}`,
        codeChangesAt: '2027-01-15T08:32:00.000Z',
      };
    },
    'GET /api/coupons/desk/collections': () => ({ collections }),
    'GET /api/coupons/desk/offers': () => ({ offers }),
  };
}

const statValue = (label) => screen.getByText(label, { selector: 'dt' }).nextElementSibling;

describe('coupon desk', () => {
  it('shows the desk QR, who collected what, and the counts', async () => {
    fakeApi(routes());
    renderApp('/desk');

    expect(await screen.findByRole('heading', { name: 'Coupon desk', level: 1 })).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: 'DoSM desk QR for collecting coupons' })).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveTextContent(/New QR in 0:(20|19)/);
    // The typed code for a buyer whose camera won't work, split in two to read off the screen.
    expect(screen.getByText('K7M 2Q1')).toBeInTheDocument();

    const handed = screen.getByRole('region', { name: 'Handed over lately' });
    expect(await within(handed).findByText('Meera')).toBeInTheDocument();
    expect(within(handed).getByText(/₹100 · 14:01/)).toBeInTheDocument();

    await waitFor(() => expect(statValue('On offer')).toHaveTextContent('1'));
    expect(statValue('Handed over')).toHaveTextContent('1');
    expect(statValue('Worth')).toHaveTextContent('₹100');
  });

  it('fetches a new code when the old one runs out', async () => {
    let fetched = 0;
    fakeApi(routes({ ttlSeconds: 1, onQr: (n) => (fetched = n) }));
    renderApp('/desk');

    await screen.findByRole('img', { name: 'DoSM desk QR for collecting coupons' });
    await waitFor(() => expect(fetched).toBeGreaterThanOrEqual(2), { timeout: 3500 });
  });

  it('closes an offer for new orders', async () => {
    const calls = fakeApi({
      ...routes(),
      'PATCH /api/coupons/desk/offers/:id': ({ body, params }) => ({
        ...offers.find((o) => o.id === params.id),
        ...body,
      }),
    });
    const user = userEvent.setup();
    renderApp('/desk');

    const table = await screen.findByRole('table', { name: 'Open offers' });
    const row = within(table).getByText('Food court coupon').closest('tr');
    expect(within(row).getByText('Open')).toBeInTheDocument();
    // Closed offers are folded away, still within reach.
    expect(within(table).queryByText('Day one snack')).not.toBeInTheDocument();
    expect(screen.getByText('Closed and ended (1)')).toBeInTheDocument();
    const closed = screen.getByRole('table', { name: 'Closed and ended offers', hidden: true });
    expect(within(within(closed).getByText('Day one snack').closest('tr')).getByText('Closed')).toBeInTheDocument();

    await user.click(within(row).getByRole('button', { name: 'Close Food court coupon' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    const patch = calls.find((c) => c.method === 'PATCH');
    expect(patch.path).toBe('/api/coupons/desk/offers/of-food');
    expect(patch.body).toEqual({ isOpen: false });
  });

  it('adds an offer, checking it first', async () => {
    const calls = fakeApi({
      ...routes(),
      'POST /api/coupons/desk/offers': ({ body }) =>
        reply(201, { id: 'of-new', ...body, isOpen: true, orderable: true }),
    });
    const user = userEvent.setup();
    renderApp('/desk');

    const form = await screen.findByRole('form', { name: 'Add a coupon offer' });
    await user.click(within(form).getByRole('button', { name: 'Add offer' }));
    expect(within(form).getByText('Give the coupon a name')).toBeInTheDocument();
    expect(within(form).getByText('Enter a whole number of rupees')).toBeInTheDocument();

    await user.type(within(form).getByLabelText('Name'), 'Merch coupon');
    await user.type(within(form).getByLabelText('Value in rupees'), '5000');
    await user.click(within(form).getByRole('button', { name: 'Add offer' }));
    expect(within(form).getByText('A coupon is worth ₹10 to ₹2,000')).toBeInTheDocument();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);

    await user.clear(within(form).getByLabelText('Value in rupees'));
    await user.type(within(form).getByLabelText('Value in rupees'), '200');
    await user.clear(within(form).getByLabelText('Order by (date)'));
    await user.type(within(form).getByLabelText('Order by (date)'), '2099-01-17');
    await user.clear(within(form).getByLabelText('Time'));
    await user.type(within(form).getByLabelText('Time'), '20:00');
    await user.click(within(form).getByRole('button', { name: 'Add offer' }));

    expect(await within(form).findByText('Added Merch coupon.')).toBeInTheDocument();
    // 20:00 campus time is 14:30 UTC.
    expect(calls.find((c) => c.method === 'POST').body).toEqual({
      label: 'Merch coupon',
      valuePaise: 20_000,
      validUntil: '2099-01-17T14:30:00.000Z',
    });
  });

  it('is not offered to a student', async () => {
    const calls = fakeApi(signedInAs(users.student));
    renderApp('/desk');

    expect(await screen.findByText('This page is not available for your account')).toBeInTheDocument();
    expect(calls.some((c) => c.path.startsWith('/api/coupons/desk'))).toBe(false);
  });
});
