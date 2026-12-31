import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';

const chai = {
  id: 's-chai',
  name: 'Chai Corner Stall',
  kind: 'drinks',
  area: 'Food court',
  stallNumber: '4',
  description: 'Tea all day.',
  logoUrl: null,
  todayHours: { closed: false, opensAt: '08:00', closesAt: '23:00' },
  hours: [
    { day: '2030-01-14', closed: false, opensAt: '08:00', closesAt: '23:00' },
    { day: '2030-01-15', closed: true, opensAt: null, closesAt: null },
  ],
  items: [
    { id: 'i1', name: 'Masala chai', pricePaise: 2_000 },
    { id: 'i2', name: 'Bun maska', pricePaise: 3_500 },
  ],
};
const momos = {
  id: 's-momo',
  name: 'Momo Point',
  kind: 'food',
  area: null,
  stallNumber: '7',
  description: null,
  logoUrl: null,
  todayHours: { closed: true, opensAt: null, closesAt: null },
  hours: [{ day: '2030-01-14', closed: true, opensAt: null, closesAt: null }],
  items: [{ id: 'i3', name: 'Veg momos (6)', pricePaise: 6_000 }],
};
const merch = {
  id: 's-merch',
  name: 'Kaleido Merch',
  kind: 'merch',
  area: 'Main lawn',
  stallNumber: null,
  description: null,
  logoUrl: null,
  todayHours: null,
  hours: [],
  items: [],
};

async function openPage({ user = users.student, stalls = [chai, merch, momos] } = {}) {
  const calls = fakeApi({
    ...signedInAs(user),
    'GET /api/stalls': () => ({ today: '2030-01-14', stalls }),
  });
  const person = userEvent.setup();
  renderApp('/stalls');
  await screen.findByRole('heading', { level: 1, name: 'Stalls' });
  return { calls, user: person };
}

const stallCard = (name) => screen.getByRole('heading', { name }).closest('li');

describe('stalls', () => {
  it('shows each stall’s place, today’s hours and prices', async () => {
    await openPage();
    await screen.findByRole('heading', { name: 'Chai Corner Stall' });
    expect(screen.getByText('Stalls', { selector: '.stat-card-label' }).closest('.stat-card')).toHaveTextContent('3');
    expect(screen.getByText('Open today', { selector: '.stat-card-label' }).closest('.stat-card')).toHaveTextContent(
      '1',
    );

    const tea = stallCard('Chai Corner Stall');
    expect(tea).toHaveTextContent('Drinks');
    expect(tea).toHaveTextContent('Food court, stall 4');
    expect(tea).toHaveTextContent('Open today 08:00–23:00');
    expect(tea).toHaveTextContent('Tea all day.');
    const prices = within(tea).getByRole('list', { name: 'Chai Corner Stall prices' });
    expect(
      within(prices)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Masala chai₹20', 'Bun maska₹35']);
    expect(within(tea).getByText('Hours on other days')).toBeInTheDocument();
    expect(tea).toHaveTextContent(/15 Jan\s*Closed/);

    expect(stallCard('Momo Point')).toHaveTextContent('Stall 7');
    expect(stallCard('Momo Point')).toHaveTextContent('Closed today');
    expect(within(stallCard('Momo Point')).queryByText('Hours on other days')).not.toBeInTheDocument();
    expect(stallCard('Kaleido Merch')).toHaveTextContent('No hours for today yet');
    expect(stallCard('Kaleido Merch')).toHaveTextContent('No prices listed yet.');
  });

  it('narrows the list to one kind of stall', async () => {
    const { user } = await openPage();
    const kinds = await screen.findByRole('group', { name: 'Kind of stall' });
    expect(
      within(kinds)
        .getAllByRole('button')
        .map((chip) => chip.textContent),
    ).toEqual(['All', 'Food', 'Drinks', 'Merch']);
    await user.click(within(kinds).getByRole('button', { name: 'Food' }));
    const list = screen.getByRole('list', { name: 'Stalls' });
    expect(
      within(list)
        .getAllByRole('heading')
        .map((heading) => heading.textContent),
    ).toEqual(['Momo Point']);
    await user.click(within(kinds).getByRole('button', { name: 'All' }));
    expect(within(list).getAllByRole('heading')).toHaveLength(3);
  });

  it('says when there are no stalls yet', async () => {
    await openPage({ stalls: [] });
    expect(await screen.findByText('Stalls show here once they list what they sell.')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Kind of stall' })).not.toBeInTheDocument();
  });

  it('is open to guests too, with the same list', async () => {
    const { calls } = await openPage({ user: users.visitor });
    expect(await screen.findByRole('heading', { name: 'Momo Point' })).toBeInTheDocument();
    expect(calls.some((call) => call.path === '/api/stalls')).toBe(true);
    expect(screen.getByRole('link', { name: 'Stalls' })).toHaveAttribute('aria-current', 'page');
  });
});
