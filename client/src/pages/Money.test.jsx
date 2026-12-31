import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';

const at = (time, day = '2026-12-31') => new Date(`${day}T${time}:00+05:30`).toISOString();

const summary = {
  totals: { topUpsPaise: 35_000_000, eventFeesPaise: 4_410_000, couponsPaise: 3_309_500 },
  byDay: [
    { day: '2026-12-30', topUpsPaise: 10_000_000, eventFeesPaise: 0, couponsPaise: 1_000_000 },
    { day: '2026-12-31', topUpsPaise: 25_000_000, eventFeesPaise: 4_410_000, couponsPaise: 2_309_500 },
  ],
  sits: {
    walletsPaise: 27_280_500,
    festFeesPaise: 4_410_000,
    couponFloatPaise: 3_309_500,
    toppedUpPaise: 35_000_000,
    addsUp: true,
  },
};

const firstPage = [
  { id: 503, at: at('14:05'), kind: 'topup', payer: 'Riya', for: null, amountPaise: 50_000 },
  { id: 502, at: at('13:50'), kind: 'event_fee', payer: 'Kabir', for: 'Quiz Finals', amountPaise: 15_000 },
  { id: 501, at: at('13:30'), kind: 'coupon_purchase', payer: 'Riya', for: 'Food court', amountPaise: 9_950 },
];
const secondPage = [
  { id: 400, at: at('21:00', '2026-12-30'), kind: 'topup', payer: 'Asha', for: null, amountPaise: 20_000 },
];

async function openMoney(extra = {}) {
  const calls = fakeApi({
    ...signedInAs(users.admin),
    'GET /api/admin/money': () => summary,
    'GET /api/admin/money/transactions': ({ query }) =>
      query.before === '501'
        ? { transactions: secondPage, nextCursor: null }
        : { transactions: firstPage, nextCursor: 501 },
    ...extra,
  });
  const user = userEvent.setup();
  renderApp('/money');
  await screen.findByText('Quiz Finals');
  return { calls, user };
}

const statCard = (label) => screen.getByText(label, { selector: '.stat-card-label' }).closest('.stat-card');
const card = (name) => screen.getByRole('heading', { name }).closest('section');
const listCalls = (calls) => calls.filter((call) => call.path === '/api/admin/money/transactions');
const tableRows = () =>
  within(card('Transactions'))
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    );

describe('Money for admins', () => {
  it('shows the all-time totals', async () => {
    await openMoney();
    expect(statCard('Topped up')).toHaveTextContent('₹3,50,000');
    expect(statCard('Event fees')).toHaveTextContent('₹44,100');
    expect(statCard('Coupons sold')).toHaveTextContent('₹33,095');
  });

  it('draws three bars a day on one scale', async () => {
    await openMoney();
    const byDay = card('By fest day');
    const groups = within(byDay).getAllByRole('rowgroup').slice(1);
    expect(groups.map((group) => within(group).getAllByRole('rowheader')[0].textContent)).toEqual([
      'Wed, 30 Dec',
      'Thu, 31 Dec',
    ]);

    const row = (group, kind) => within(group).getByRole('rowheader', { name: kind }).closest('tr');
    const [wednesday, thursday] = groups;
    // The biggest figure of any day fills its bar; every other bar is in proportion to it.
    expect(row(thursday, 'Topped up').querySelector('.segment').style.width).toBe('100%');
    expect(row(thursday, 'Topped up')).toHaveTextContent('₹2,50,000');
    expect(parseFloat(row(wednesday, 'Topped up').querySelector('.segment').style.width)).toBeCloseTo(40, 3);
    expect(parseFloat(row(thursday, 'Event fees').querySelector('.segment').style.width)).toBeCloseTo(17.64, 3);
    expect(row(thursday, 'Coupons sold')).toHaveTextContent('₹23,095');
    // A day with none of a kind shows ₹0 and no bar.
    expect(row(wednesday, 'Event fees')).toHaveTextContent('₹0');
    expect(row(wednesday, 'Event fees').querySelector('.segment')).toBeNull();
  });

  it('shows where the money sits and that it adds up', async () => {
    await openMoney();
    const sits = card('Where it sits');
    const figure = (label) => within(sits).getByText(label, { selector: 'dt' }).closest('.stat');
    expect(figure('Left in wallets')).toHaveTextContent('₹2,72,805');
    expect(figure('Event fees')).toHaveTextContent('₹44,100');
    expect(figure('Coupons sold')).toHaveTextContent('₹33,095');
    expect(sits).toHaveTextContent('Adds up. Together they make the ₹3,50,000 ever topped up.');
    expect(within(sits).queryByRole('alert')).toBeNull();
  });

  it("warns when it doesn't add up", async () => {
    await openMoney({
      'GET /api/admin/money': () => ({
        ...summary,
        sits: { ...summary.sits, walletsPaise: 27_000_000, addsUp: false },
      }),
    });
    const warning = within(card('Where it sits')).getByRole('alert');
    expect(warning).toHaveTextContent('Doesn’t add up. Together they make ₹3,47,195, but ₹3,50,000 was topped up.');
    expect(card('Where it sits')).not.toHaveTextContent('Adds up.');
  });

  it('lists transactions newest first with the first name and what for', async () => {
    await openMoney();
    expect(tableRows()).toEqual([
      ['14:05Thu, 31 Dec', 'Top-up', 'Riya', 'Into their wallet', '₹500'],
      ['13:50Thu, 31 Dec', 'Event fee', 'Kabir', 'Quiz Finals', '₹150'],
      ['13:30Thu, 31 Dec', 'Coupon order', 'Riya', 'Food court', '₹99.50'],
    ]);
  });

  it('shows 50 more after the last row', async () => {
    const { calls, user } = await openMoney();
    await user.click(screen.getByRole('button', { name: 'Show 50 more' }));
    expect(await screen.findByText('Asha')).toBeInTheDocument();
    expect(listCalls(calls).at(-1).query).toEqual({ before: '501' });
    expect(tableRows()).toHaveLength(4);
    expect(tableRows()[3]).toEqual(['21:00Wed, 30 Dec', 'Top-up', 'Asha', 'Into their wallet', '₹200']);
    expect(screen.queryByRole('button', { name: 'Show 50 more' })).toBeNull();
  });

  it('narrows by kind and day, and shows everything again', async () => {
    const { calls, user } = await openMoney({
      'GET /api/admin/money/transactions': ({ query }) =>
        query.day === '2026-12-01'
          ? { transactions: [], nextCursor: null }
          : { transactions: firstPage, nextCursor: null },
    });
    const chips = screen.getByRole('group', { name: 'Kind of transaction' });
    expect(
      within(chips)
        .getAllByRole('button')
        .map((chip) => chip.textContent),
    ).toEqual(['All', 'Top-ups', 'Event fees', 'Coupons']);
    await user.click(within(chips).getByRole('button', { name: 'Event fees' }));
    expect(listCalls(calls).at(-1).query).toEqual({ kind: 'events' });
    expect(within(chips).getByRole('button', { name: 'Event fees' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-12-01' } });
    expect(await screen.findByText('Nothing matches')).toBeInTheDocument();
    expect(listCalls(calls).at(-1).query).toEqual({ kind: 'events', day: '2026-12-01' });

    await user.click(screen.getByRole('button', { name: 'Show everything' }));
    expect(await screen.findByText('Quiz Finals')).toBeInTheDocument();
    expect(screen.getByLabelText('Day')).toHaveValue('');
    expect(within(chips).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('says so when no money has moved yet', async () => {
    fakeApi({
      ...signedInAs(users.admin),
      'GET /api/admin/money': () => ({
        totals: { topUpsPaise: 0, eventFeesPaise: 0, couponsPaise: 0 },
        byDay: [],
        sits: { walletsPaise: 0, festFeesPaise: 0, couponFloatPaise: 0, toppedUpPaise: 0, addsUp: true },
      }),
    });
    renderApp('/money');
    expect(await screen.findByText('No money has moved yet.')).toBeInTheDocument();
    expect(screen.getByText('Top-ups show here as soon as someone adds money.')).toBeInTheDocument();
    expect(statCard('Topped up')).toHaveTextContent('₹0');
    expect(screen.queryByRole('heading', { name: 'Transactions' })).toBeNull();
  });

  it('sits after Users in the admin panel', async () => {
    await openMoney();
    const links = within(screen.getByRole('navigation', { name: 'Main' }))
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(links.indexOf('Money')).toBe(links.indexOf('Users') + 1);
  });

  it('is for admins only', async () => {
    fakeApi({ ...signedInAs(users.club) });
    renderApp('/money');
    expect(await screen.findByText('This page is not available for your account')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Money' })).toBeNull();
  });
});
