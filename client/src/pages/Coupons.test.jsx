import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, fakeApi, renderApp, reply, signedInAs, users } from '../test/fake-api.jsx';

// jsdom has no camera. This stand-in hands the page whatever text the test
// puts in `scanned`, as if the camera had read it.
const scanned = { text: '' };
vi.mock('../components/CameraScanner.jsx', async () => {
  const { createElement: h } = await import('react');
  return {
    default: ({ onToken, paused, target }) =>
      h(
        'div',
        null,
        h('p', null, `Camera pointed at ${target}`),
        h('button', { type: 'button', disabled: paused, onClick: () => onToken(scanned.text) }, 'Pretend to scan'),
      ),
  };
});

beforeEach(() => {
  scanned.text = '';
});

const DESK_QR = 'KLC1.7d1a3f1e-0000-4000-8000-00000000d05a.1800000000.signature-signature-signature-signatur';

const foodOffer = {
  id: 'of-food',
  label: 'Food court coupon',
  valuePaise: 10_000,
  validUntil: '2027-01-17T20:30:00.000Z',
  isOpen: true,
  orderable: true,
};
const snackOffer = {
  id: 'of-snack',
  label: 'Snack coupon',
  valuePaise: 5_000,
  validUntil: '2027-01-17T20:30:00.000Z',
  isOpen: true,
  orderable: true,
};

const activeCoupon = {
  id: 'cp-1',
  code: 'CPN-7K2M-Q9XD',
  label: 'Food court coupon',
  valuePaise: 10_000,
  status: 'active',
  expiresAt: '2027-01-17T20:30:00.000Z',
  receivedAt: '2027-01-15T06:00:00.000Z',
  redeemedAt: null,
  redeemedBy: null,
};
const usedCoupon = {
  ...activeCoupon,
  id: 'cp-0',
  code: 'CPN-AAAA-BBBB',
  label: 'Snack coupon',
  valuePaise: 5_000,
  status: 'redeemed',
  redeemedAt: '2027-01-15T08:31:00.000Z',
  redeemedBy: { name: 'Chai Corner Stall' },
};
const waitingOrder = {
  id: 'ord-1',
  offerId: 'of-food',
  label: 'Food court coupon',
  valuePaise: 10_000,
  expiresAt: '2027-01-17T20:30:00.000Z',
  status: 'ordered',
  couponId: null,
  orderedAt: '2027-01-15T05:00:00.000Z',
  collectedAt: null,
};

const wallet = {
  balancePaise: 45_000,
  status: 'active',
  spentPaise: 0,
  receivedPaise: 0,
  topUps: 1,
  spending: { merch: 0, workshops: 0, coupons: 0 },
};

function routes(user = users.student, { mine = { orders: [], coupons: [] }, extra = {} } = {}) {
  return {
    ...signedInAs(user),
    'GET /api/coupons': () => (typeof mine === 'function' ? mine() : mine),
    'GET /api/coupons/offers': () => ({ offers: [snackOffer, foodOffer] }),
    'GET /api/wallet': () => wallet,
    ...extra,
  };
}

const statValue = (label) => screen.getByText(label, { selector: 'dt' }).nextElementSibling;
const headerOf = (call, name) =>
  Object.entries(call.headers ?? {}).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];

describe('coupons', () => {
  it('shows active coupons, the counts, and where used ones went', async () => {
    fakeApi(routes(users.student, { mine: { orders: [], coupons: [activeCoupon, usedCoupon] } }));
    renderApp('/coupons');

    const active = (await screen.findByRole('heading', { name: 'Active coupons' })).closest('section');
    const tile = (await within(active).findByText('CPN-7K2M-Q9XD')).closest('li');
    expect(tile).toHaveTextContent('₹100');
    expect(tile).toHaveTextContent('Food court coupon');
    expect(statValue('Active')).toHaveTextContent('1');
    expect(statValue('Used')).toHaveTextContent('1');
    expect(statValue('Worth')).toHaveTextContent('₹100');

    const past = screen.getByRole('region', { name: 'Used and expired' });
    expect(within(past).getByText('Used')).toBeInTheDocument();
    expect(within(past).getByText(/at Chai Corner Stall/)).toBeInTheDocument();
    // Nothing is waiting, so the desk card stays away.
    expect(screen.queryByRole('heading', { name: 'Waiting at the DoSM desk' })).not.toBeInTheDocument();
  });

  it('orders from the wallet after a second press, with a retry-safe key', async () => {
    let orders = [];
    const calls = fakeApi(
      routes(users.student, {
        mine: () => ({ orders, coupons: [] }),
        extra: {
          'POST /api/coupons/orders': ({ body }) => {
            orders = [{ ...waitingOrder, offerId: body.offerId }];
            return reply(201, { replayed: false, order: orders[0], balancePaise: 35_000 });
          },
        },
      }),
    );
    const user = userEvent.setup();
    renderApp('/coupons');

    await user.click(await screen.findByRole('button', { name: 'Order Food court coupon, ₹100' }));
    // Nothing is paid until the amount is confirmed.
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Pay ₹100' }));

    expect(await screen.findByText('Ordered Food court coupon. Collect it at the DoSM desk.')).toBeInTheDocument();
    const post = calls.find((c) => c.method === 'POST');
    expect(post.body).toEqual({ offerId: 'of-food' });
    expect(headerOf(post, 'Idempotency-Key')).toMatch(/^[A-Za-z0-9_.:-]{8,100}$/);
    expect(await screen.findByRole('heading', { name: 'Waiting at the DoSM desk' })).toBeInTheDocument();
  });

  it('resends the same key when an order is retried after a failure', async () => {
    let attempts = 0;
    const calls = fakeApi(
      routes(users.visitor, {
        extra: {
          'POST /api/coupons/orders': () => {
            attempts += 1;
            if (attempts === 1) return apiError(503, 'try_again', 'The server was busy. Try again');
            return reply(201, { replayed: false, order: waitingOrder, balancePaise: 35_000 });
          },
        },
      }),
    );
    const user = userEvent.setup();
    renderApp('/coupons');

    await user.click(await screen.findByRole('button', { name: 'Order Food court coupon, ₹100' }));
    await user.click(screen.getByRole('button', { name: 'Pay ₹100' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The server was busy');
    await user.click(screen.getByRole('button', { name: 'Pay ₹100' }));
    await screen.findByText(/^Ordered Food court coupon/);

    const [first, second] = calls.filter((c) => c.method === 'POST');
    expect(headerOf(second, 'Idempotency-Key')).toBe(headerOf(first, 'Idempotency-Key'));
  });

  it('sends you to top up when the wallet is short', async () => {
    fakeApi(
      routes(users.student, {
        extra: {
          'POST /api/coupons/orders': () => apiError(409, 'insufficient_funds', 'Not enough balance in the wallet'),
        },
      }),
    );
    const user = userEvent.setup();
    renderApp('/coupons');

    await user.click(await screen.findByRole('button', { name: 'Order Snack coupon, ₹50' }));
    await user.click(screen.getByRole('button', { name: 'Pay ₹50' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Not enough balance');
    expect(screen.getByRole('link', { name: 'Top up your wallet' })).toHaveAttribute('href', '/wallet');
  });

  it('collects an order by scanning the desk QR, and ignores other QRs', async () => {
    let collected = false;
    const calls = fakeApi(
      routes(users.student, {
        mine: () => (collected ? { orders: [], coupons: [activeCoupon] } : { orders: [waitingOrder], coupons: [] }),
        extra: {
          'POST /api/coupons/orders/:id/collect': () => {
            collected = true;
            return reply(201, { replayed: false, order: { ...waitingOrder, status: 'collected', couponId: 'cp-1' } });
          },
        },
      }),
    );
    const user = userEvent.setup();
    renderApp('/coupons');

    await user.click(await screen.findByRole('button', { name: 'Collect Food court coupon, ₹100' }));
    const dialog = screen.getByRole('dialog', { name: 'Collect Food court coupon' });
    expect(await within(dialog).findByText('Camera pointed at the QR on the DoSM desk screen')).toBeInTheDocument();

    // A pass or a payment QR in view is not sent anywhere.
    scanned.text = 'KLD1.some-payment-qr';
    await user.click(within(dialog).getByRole('button', { name: 'Pretend to scan' }));
    expect(within(dialog).getByText(/That is not the DoSM desk QR/)).toBeInTheDocument();
    expect(calls.some((c) => c.path.endsWith('/collect'))).toBe(false);

    scanned.text = DESK_QR;
    await user.click(within(dialog).getByRole('button', { name: 'Pretend to scan' }));
    expect(
      await within(dialog).findByText('Collected. Your ₹100 Food court coupon is ready to use.'),
    ).toBeInTheDocument();
    const post = calls.find((c) => c.path === '/api/coupons/orders/ord-1/collect');
    expect(post.body).toEqual({ payload: DESK_QR });

    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const active = screen.getByRole('region', { name: 'Active coupons' });
    expect(await within(active).findByText('CPN-7K2M-Q9XD')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Waiting at the DoSM desk' })).not.toBeInTheDocument();
  });

  it('says when the desk QR has changed, and scans again on request', async () => {
    fakeApi(
      routes(users.student, {
        mine: { orders: [waitingOrder], coupons: [] },
        extra: {
          'POST /api/coupons/orders/:id/collect': () =>
            apiError(409, 'desk_qr_expired', 'That desk QR has expired. Scan the one on the desk screen now'),
        },
      }),
    );
    const user = userEvent.setup();
    renderApp('/coupons');

    await user.click(await screen.findByRole('button', { name: 'Collect Food court coupon, ₹100' }));
    const dialog = screen.getByRole('dialog', { name: 'Collect Food court coupon' });
    scanned.text = DESK_QR;
    await user.click(await within(dialog).findByRole('button', { name: 'Pretend to scan' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('That desk QR has expired');
    expect(within(dialog).getByRole('button', { name: 'Pretend to scan' })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(within(dialog).getByRole('button', { name: 'Pretend to scan' })).toBeEnabled();
  });

  it('collects with the code typed off the desk screen when the camera fails', async () => {
    let tries = 0;
    const calls = fakeApi(
      routes(users.student, {
        mine: { orders: [waitingOrder], coupons: [] },
        extra: {
          'POST /api/coupons/orders/:id/collect': () => {
            tries += 1;
            return tries === 1
              ? apiError(
                  400,
                  'desk_code_wrong',
                  "That code doesn't match the DoSM desk screen. Check it and type it again",
                )
              : reply(201, { replayed: false, order: { ...waitingOrder, status: 'collected', couponId: 'cp-1' } });
          },
        },
      }),
    );
    const user = userEvent.setup();
    renderApp('/coupons');

    await user.click(await screen.findByRole('button', { name: 'Collect Food court coupon, ₹100' }));
    const dialog = screen.getByRole('dialog', { name: 'Collect Food court coupon' });
    const form = within(dialog).getByRole('form', { name: 'Collect with the desk code' });
    const box = within(form).getByLabelText('Camera not working? Type the code under the desk QR');

    // Too short is caught here, without asking the server.
    await user.type(box, 'k7m');
    await user.click(within(form).getByRole('button', { name: 'Collect' }));
    expect(within(form).getByText(/The desk code is 6 letters and numbers/)).toBeInTheDocument();
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(calls.some((c) => c.path.endsWith('/collect'))).toBe(false);

    // A mistyped code: the server's answer shows, and the box can be fixed and sent again.
    await user.type(box, ' 2qz');
    await user.click(within(form).getByRole('button', { name: 'Collect' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("That code doesn't match the DoSM desk screen");
    expect(calls.find((c) => c.path.endsWith('/collect')).body).toEqual({ code: 'k7m2qz' });

    await user.clear(box);
    await user.type(box, 'K7M-2QX');
    await user.click(within(form).getByRole('button', { name: 'Collect' }));
    expect(
      await within(dialog).findByText('Collected. Your ₹100 Food court coupon is ready to use.'),
    ).toBeInTheDocument();
    expect(calls.filter((c) => c.path.endsWith('/collect')).map((c) => c.body)).toEqual([
      { code: 'k7m2qz' },
      { code: 'K7M2QX' },
    ]);
  });

  it('shows a coupon QR for the stall to scan', async () => {
    const calls = fakeApi(
      routes(users.student, {
        mine: { orders: [], coupons: [activeCoupon] },
        extra: {
          'POST /api/qr': ({ body }) =>
            reply(201, {
              id: 'qr-c1',
              kind: 'coupon',
              amountPaise: 10_000,
              couponId: body.couponId,
              ttlSeconds: 120,
              payload: 'KLD1.example-coupon-payload',
            }),
          'GET /api/qr/:id': () => ({ id: 'qr-c1', status: 'active', usedAt: null, usedBy: null }),
        },
      }),
    );
    const user = userEvent.setup();
    renderApp('/coupons');

    await user.click(await screen.findByRole('button', { name: 'Show QR for Food court coupon, ₹100' }));

    const card = screen.getByRole('region', { name: 'Coupon QR' });
    expect(await within(card).findByRole('img', { name: 'Coupon QR for Food court coupon, ₹100' })).toBeInTheDocument();
    expect(within(card).getByRole('status')).toHaveTextContent('Active');
    expect(calls.find((c) => c.path === '/api/qr').body).toEqual({ kind: 'coupon', couponId: 'cp-1' });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Show QR for Food court coupon, ₹100' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    );
  });

  it('is not offered to a club', async () => {
    fakeApi(signedInAs(users.club));
    renderApp('/coupons');

    expect(await screen.findByText('This page is not available for your account')).toBeInTheDocument();
  });
});
